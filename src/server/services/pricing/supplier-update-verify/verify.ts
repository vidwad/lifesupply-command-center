/**
 * The verification check on a supplier price update (docs/46 §5.6): a
 * random sample of the lines the update acted on or left alone, each read
 * from the store and held to the owner's rules, with the result stored for
 * the progress page.
 *
 * Reads the store and writes only its own table. It imports the store
 * readers and no writer; a test fails if a write client, a mutating request
 * or a write to any other table appears here. It changes no price, listing
 * or line, and needs no write switch: a check can be run after the kill
 * switch has stopped everything else.
 */
import { Prisma } from "@prisma/client";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { readListingForAudit } from "@/server/integrations/bigcommerce/listing-audit-read";
import { readLiveVariant } from "@/server/integrations/bigcommerce/listing-read";
import { resolveStoreCredentials } from "@/server/integrations/bigcommerce/store-credentials";
import { requireFeature } from "@/server/services/feature-flags";

import { inNightlySyncWindow, runIsLive } from "../supplier-price-send/run-state";
import { parseRoundingMode } from "../supplier-price-update/cost-plus";
import { PricingValidationError } from "../validation";

import { verifyLines, type SampledLine, type StoreReader } from "./check-lines";
import {
  allocateSample,
  totalsOf,
  VERIFY_KINDS,
  VERIFY_SAMPLE_SIZE,
  VERIFY_STALE_MS,
  VERIFY_TIME_BUDGET_MS,
  type VerifyKind,
} from "./rules";

export const VERIFY_PERMISSION = "pricing.run_checks";

/** Which lines of an update each kind of check samples from. */
const KIND_SQL: Record<VerifyKind, Prisma.Sql> = {
  price_sent: Prisma.sql`"kind" = 'price_update' AND "status" = 'ready' AND "sendStatus" = 'sent'`,
  price_left: Prisma.sql`"kind" = 'price_update' AND "productId" IS NOT NULL AND ("status" = 'unchanged' OR ("status" = 'ready' AND "sendStatus" = 'skipped'))`,
  created: Prisma.sql`"kind" = 'new_product' AND "status" = 'ready' AND "sendStatus" = 'sent'`,
  archived: Prisma.sql`"kind" = 'not_on_list' AND "status" = 'ready' AND "sendStatus" = 'sent'`,
};

const amount = (value: Prisma.Decimal | null | undefined): number | null =>
  value == null ? null : Number(value);

/** The description a logged create request carried, when it carried one. */
function requestedDescription(payload: unknown): string | null {
  const body =
    payload && typeof payload === "object" ? (payload as Record<string, unknown>).body : null;
  const description =
    body && typeof body === "object" ? (body as Record<string, unknown>).description : null;
  return typeof description === "string" ? description : null;
}

async function countAvailable(updateId: string): Promise<Record<VerifyKind, number>> {
  const available = { price_sent: 0, price_left: 0, created: 0, archived: 0 };
  // One after another: the database is small (docs/44).
  for (const kind of VERIFY_KINDS) {
    const rows = await prisma.$queryRaw<{ n: bigint }[]>(
      Prisma.sql`SELECT count(*) AS n FROM "supplier_price_update_items" WHERE "supplierPriceUpdateId" = ${updateId} AND ${KIND_SQL[kind]}`,
    );
    available[kind] = Number(rows[0]?.n ?? 0);
  }
  return available;
}

async function sampleIds(updateId: string, kind: VerifyKind, take: number): Promise<string[]> {
  if (take <= 0) return [];
  const rows = await prisma.$queryRaw<{ id: string }[]>(
    Prisma.sql`SELECT "id" FROM "supplier_price_update_items" WHERE "supplierPriceUpdateId" = ${updateId} AND ${KIND_SQL[kind]} ORDER BY random() LIMIT ${take}`,
  );
  return rows.map((row) => row.id);
}

async function loadLines(kind: VerifyKind, ids: string[]): Promise<SampledLine[]> {
  if (ids.length === 0) return [];
  const items = await prisma.supplierPriceUpdateItem.findMany({
    where: { id: { in: ids } },
    select: {
      id: true,
      sku: true,
      status: true,
      matchedSku: true,
      productName: true,
      costPrice: true,
      heavyFee: true,
      currentRegularPrice: true,
      proposedPrice: true,
      product: {
        select: { name: true, description: true, updatedAt: true, sourceId: true },
      },
      productVariant: { select: { sourceId: true } },
      sendLogs: {
        where: { status: "sent", rolledBackAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          scope: true,
          bigcommerceProductId: true,
          bigcommerceVariantId: true,
          newPrice: true,
          oldSalePrice: true,
        },
      },
      createLogs: {
        where: { status: "sent" },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: {
          bigcommerceProductId: true,
          name: true,
          price: true,
          binPickingNumber: true,
          requestPayload: true,
        },
      },
      archiveLogs: {
        where: { status: "sent", restoredAt: null },
        orderBy: { createdAt: "desc" },
        take: 1,
        select: { bigcommerceProductId: true },
      },
    },
  });
  return items.map((item) => {
    const sent = item.sendLogs[0];
    const created = item.createLogs[0];
    return {
      itemId: item.id,
      kind,
      sku: item.sku,
      name: item.productName ?? item.product?.name ?? item.sku,
      price: {
        matchedSku: item.matchedSku,
        costPrice: amount(item.costPrice),
        heavyFee: amount(item.heavyFee),
        currentRegularPrice: amount(item.currentRegularPrice),
        proposedPrice: amount(item.proposedPrice),
      },
      neededNoChange: item.status === "unchanged",
      copy: item.product
        ? {
            name: item.product.name,
            description: item.product.description,
            syncedAt: item.product.updatedAt,
          }
        : null,
      productSourceId: item.product?.sourceId ?? null,
      variantSourceId: item.productVariant?.sourceId ?? null,
      sent: sent
        ? {
            scope: sent.scope,
            productId: sent.bigcommerceProductId,
            variantId: sent.bigcommerceVariantId,
            newPrice: amount(sent.newPrice),
            oldSalePrice: amount(sent.oldSalePrice),
          }
        : null,
      created: created
        ? {
            productId: created.bigcommerceProductId,
            name: created.name,
            price: amount(created.price),
            binPickingNumber: created.binPickingNumber,
            description: requestedDescription(created.requestPayload),
          }
        : null,
      archivedProductId: item.archiveLogs[0]?.bigcommerceProductId ?? null,
    };
  });
}

export type VerificationOutcome = {
  id: string;
  sampleSize: number;
  checked: number;
  passed: number;
  failed: number;
  unreadable: number;
  message: string | null;
};

/**
 * Runs one check, start to finish, in the request that asked for it. Reads
 * at most two records per sampled line from the store and nothing more.
 */
export async function runSupplierUpdateVerification(args: {
  updateId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
}): Promise<VerificationOutcome> {
  if (!args.actorPermissions.includes(VERIFY_PERMISSION)) {
    throw new PricingValidationError("You do not have permission to run pricing checks.");
  }
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: {
      id: true,
      storeId: true,
      status: true,
      multiplier: true,
      rounding: true,
      sendLeaseUntil: true,
    },
  });
  if (!update) throw new PricingValidationError("That supplier price update does not exist.");
  if (update.status === "draft") {
    throw new PricingValidationError(
      "This update has not been approved, so nothing has been sent to check.",
    );
  }

  // The check shares the store's request limit with anything writing to it.
  // It waits for a price send to finish, and keeps out of the nightly syncs.
  const now = new Date();
  if (inNightlySyncWindow(now)) {
    throw new PricingValidationError(
      "The nightly syncs run between 06:30 and 09:30 UTC and use the store's request limit. Run the check after that.",
    );
  }
  const runs = await prisma.supplierPriceSendRun.findMany({
    where: { supplierPriceUpdateId: update.id, status: { in: ["queued", "running"] } },
    select: { status: true, startedAt: true, heartbeatAt: true },
  });
  if (
    runs.some((run) => runIsLive(run, now)) ||
    (update.sendLeaseUntil != null && update.sendLeaseUntil > now)
  ) {
    throw new PricingValidationError(
      "Prices are being sent for this update right now. Run the check when the send has finished or been stopped.",
    );
  }

  const available = await countAvailable(update.id);
  const allocation = allocateSample(available, VERIFY_SAMPLE_SIZE);
  const sampleSize = VERIFY_KINDS.reduce((sum, kind) => sum + allocation[kind], 0);
  if (sampleSize === 0) {
    throw new PricingValidationError(
      "Nothing from this update has reached the store yet, so there is nothing to check.",
    );
  }

  const credentials = await resolveStoreCredentials(update.storeId);
  if (!credentials.ok) throw new PricingValidationError(credentials.reason);

  // One check of an update at a time. One that died with its request is
  // closed here, so it is never shown as still running.
  await prisma.supplierUpdateVerification.updateMany({
    where: {
      supplierPriceUpdateId: update.id,
      status: "running",
      startedAt: { lte: new Date(Date.now() - VERIFY_STALE_MS) },
    },
    data: { status: "failed", message: "The check did not finish.", finishedAt: new Date() },
  });
  const running = await prisma.supplierUpdateVerification.findFirst({
    where: {
      supplierPriceUpdateId: update.id,
      status: "running",
      startedAt: { gt: new Date(Date.now() - VERIFY_STALE_MS) },
    },
    select: { id: true },
  });
  if (running) {
    throw new PricingValidationError("A check of this update is already running.");
  }

  const row = await prisma.supplierUpdateVerification.create({
    data: {
      supplierPriceUpdateId: update.id,
      storeId: update.storeId,
      status: "running",
      sampleSize,
      startedById: args.actorUserId,
    },
    select: { id: true },
  });

  try {
    const lines: SampledLine[] = [];
    for (const kind of VERIFY_KINDS) {
      lines.push(...(await loadLines(kind, await sampleIds(update.id, kind, allocation[kind]))));
    }
    const reader: StoreReader = {
      product: async (productId) => {
        const read = await readListingForAudit({ credentials: credentials.credentials, productId });
        return read.ok ? { ok: true, product: read.listing } : read;
      },
      variant: (productId, variantId) =>
        readLiveVariant({ credentials: credentials.credentials, productId, variantId }),
    };
    const { results, rateLimited } = await verifyLines({
      lines,
      settings: {
        multiplier: Number(update.multiplier),
        rounding: parseRoundingMode(update.rounding),
      },
      reader,
      deadline: Date.now() + VERIFY_TIME_BUDGET_MS,
    });
    const totals = totalsOf(results);
    const message =
      totals.checked >= lines.length
        ? null
        : rateLimited
          ? `The store asked for fewer requests, so the check stopped after ${totals.checked} of ${lines.length} sampled lines; the rest were not checked.`
          : `Stopped at the time limit after ${totals.checked} of ${lines.length} sampled lines; the rest were not checked.`;
    await prisma.supplierUpdateVerification.update({
      where: { id: row.id },
      data: {
        status: "finished",
        ...totals,
        results: JSON.parse(JSON.stringify(results)) as Prisma.InputJsonValue,
        message,
        finishedAt: new Date(),
      },
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_update_verified",
      entityType: "SupplierPriceUpdate",
      entityId: update.id,
      afterData: { verificationId: row.id, sampleSize, ...totals },
    });
    return { id: row.id, sampleSize, ...totals, message };
  } catch (error) {
    await prisma.supplierUpdateVerification.update({
      where: { id: row.id },
      data: {
        status: "failed",
        message: (error instanceof Error ? error.message : "The check failed.").slice(0, 500),
        finishedAt: new Date(),
      },
    });
    throw error;
  }
}
