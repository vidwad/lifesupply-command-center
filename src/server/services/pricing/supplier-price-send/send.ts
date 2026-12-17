/**
 * Sends an approved supplier price update's prices to a store, and puts sent
 * prices back.
 *
 * THE ONLY MODULE THAT CHANGES A LISTING'S REGULAR PRICE IN A STORE.
 *
 * Stage 2 of docs/46. Everything before it in that feature writes only its
 * own draft tables. This file does not, so its controls are stacked:
 *
 *   1. pricing.intelligence, pricing.supplier_price_writes and
 *      external.writebacks must ALL be on. The last two are in the
 *      kill-switch set, so tripping it stops this path.
 *   2. The caller must hold pricing.writeback_bigcommerce. Approving an
 *      update is not enough.
 *   3. Only an approved update, only its ready price lines for listings the
 *      store already has, and only the regular price: the client module can
 *      send no other field (regular-price-write.ts).
 *   4. Each line is read from the store just before it is written. The write
 *      is refused when the live SKU is not the SKU reviewed, and skipped when
 *      the listing is on sale or its price is no longer the one reviewed
 *      (rules.ts).
 *   5. A log row holding the old price exists BEFORE the request goes out,
 *      so a crash mid-write still leaves what is needed to put it back.
 *   6. A batch is started by a person, is bounded in size and time, holds a
 *      lease so two cannot run on one update, and stops at the first response
 *      it does not expect.
 *
 * There is no scheduler, no background function and no AI in this file. The
 * local catalogue is not edited here: the product sync reads the new price
 * from the store like any other change.
 *
 * Read-only helpers live in send-read.ts, so a page render never loads this
 * module. Only the send actions may import it, and a test enforces that.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import {
  readLiveProduct,
  readLiveVariant,
  type ListingReadFailure,
} from "@/server/integrations/bigcommerce/listing-read";
import {
  buildRegularPriceRequestPayload,
  writeBigCommerceRegularPrice,
  type RegularPriceTarget,
} from "@/server/integrations/bigcommerce/regular-price-write";
import {
  resolveStoreCredentials,
  type StoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";
import { logger } from "@/server/logger";

import { PricingValidationError } from "../validation";
import {
  BATCH_TIME_BUDGET_MS,
  decideRollback,
  decideSend,
  MAX_BATCH,
  resolveSendTarget,
  SEND_LEASE_MS,
  SEND_PERMISSION,
  type LiveListing,
} from "./rules";
import { flagsBlockingSupplierPriceSend } from "./send-read";

const num = (value: unknown): number | null => {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const sameCents = (a: number | null, b: number | null): boolean =>
  a != null && b != null && Math.round(a * 100) === Math.round(b * 100);

export type BatchArgs = {
  updateId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  batchSize: number;
};

export type BatchResult = {
  attempted: number;
  /** Prices written to the store and confirmed by its answer. */
  written: number;
  /** Lines the store already showed at the target price. */
  alreadyThere: number;
  skipped: number;
  refused: number;
  failed: number;
  /** Why the batch ended before its size, when it did. */
  stopped: string | null;
};

const emptyResult = (): BatchResult => ({
  attempted: 0,
  written: 0,
  alreadyThere: 0,
  skipped: 0,
  refused: 0,
  failed: 0,
  stopped: null,
});

type Opened = { storeId: string; credentials: StoreCredentials };

/**
 * The gates every batch passes, in order, and the lease that keeps a second
 * batch off the same update. A refusal is audited before it is thrown.
 */
async function openBatch(args: BatchArgs, kind: "send" | "rollback"): Promise<Opened> {
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_price_send_refused",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: { kind, reason },
    });
    throw new PricingValidationError(message);
  };

  if (!args.actorPermissions.includes(SEND_PERMISSION)) {
    return refuse(
      "missing_permission",
      "You do not have permission to write prices to BigCommerce. Approving an update does not grant it.",
    );
  }
  const off = await flagsBlockingSupplierPriceSend();
  if (off.length > 0) {
    return refuse(
      "flags_off",
      `Sending prices to a store is switched off (${off.join(", ")}). The switch is the owner's.`,
    );
  }
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, storeId: true, status: true },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  if (update.status !== "approved") {
    return refuse(
      "not_approved",
      `This price update is ${update.status}. Only an approved update can be sent to a store.`,
    );
  }
  const resolved = await resolveStoreCredentials(update.storeId);
  if (!resolved.ok) return refuse("no_store_connection", resolved.reason);

  const now = new Date();
  const leased = await prisma.supplierPriceUpdate.updateMany({
    where: {
      id: update.id,
      status: "approved",
      OR: [{ sendLeaseUntil: null }, { sendLeaseUntil: { lt: now } }],
    },
    data: { sendLeaseUntil: new Date(now.getTime() + SEND_LEASE_MS) },
  });
  if (leased.count !== 1) {
    return refuse(
      "batch_running",
      "Another batch for this update is still running. Wait for it to finish, then look at the counts again.",
    );
  }
  return { storeId: update.storeId, credentials: resolved.credentials };
}

async function closeBatch(updateId: string): Promise<void> {
  await prisma.supplierPriceUpdate.updateMany({
    where: { id: updateId },
    data: { sendLeaseUntil: null },
  });
}

type LiveRead =
  | { ok: true; target: RegularPriceTarget; live: LiveListing }
  | { ok: false; gone: boolean; unplaced: boolean; message: string };

const readFailure = (failure: ListingReadFailure): LiveRead => ({
  ok: false,
  gone: failure.status === 404,
  unplaced: false,
  message: failure.message,
});

/**
 * What the store shows for one line, and which record holds its price. A
 * variant that carries no price of its own is charged its product's, and a
 * sale on either counts as a sale on the line.
 */
async function readLine(args: {
  credentials: StoreCredentials;
  productSourceId: string | null | undefined;
  variantSourceId: string | null | undefined;
  /** For a rollback: the record the price was written to. */
  knownScope?: "product" | "variant";
}): Promise<LiveRead> {
  const productId = args.productSourceId?.trim();
  if (!productId || !/^\d+$/.test(productId)) {
    return { ok: false, gone: false, unplaced: true, message: "No store id on record." };
  }
  const product = await readLiveProduct({ credentials: args.credentials, productId });
  if (!product.ok) return readFailure(product);

  const knownVariantId = args.variantSourceId?.trim() ?? "";
  const target: RegularPriceTarget | null =
    args.knownScope === "product"
      ? { scope: "product", productId }
      : args.knownScope === "variant"
        ? /^\d+$/.test(knownVariantId)
          ? { scope: "variant", productId, variantId: knownVariantId }
          : null
        : resolveSendTarget({
            productSourceId: productId,
            variantSourceId: args.variantSourceId,
            liveBaseVariantId: product.product.baseVariantId,
          });
  if (!target) {
    return {
      ok: false,
      gone: false,
      unplaced: true,
      message: "The ids on record do not say which listing holds this price.",
    };
  }
  if (target.scope === "product") {
    return {
      ok: true,
      target,
      live: {
        sku: product.product.sku,
        price: product.product.price,
        salePrice: product.product.salePrice,
      },
    };
  }
  const variant = await readLiveVariant({
    credentials: args.credentials,
    productId,
    variantId: target.variantId,
  });
  if (!variant.ok) return readFailure(variant);
  const own = (value: number | null) => (value != null && value > 0 ? value : null);
  return {
    ok: true,
    target,
    live: {
      sku: variant.variant.sku,
      price: own(variant.variant.price) ?? product.product.price,
      salePrice: own(variant.variant.salePrice) ?? own(product.product.salePrice),
    },
  };
}

/**
 * Sends the next lines of an approved update to its store: at most
 * `batchSize`, and for at most the time budget.
 */
export async function sendSupplierPriceBatch(args: BatchArgs): Promise<BatchResult> {
  const { storeId, credentials } = await openBatch(args, "send");
  const result = emptyResult();
  const started = Date.now();
  try {
    const take = Math.max(1, Math.min(MAX_BATCH, Math.trunc(args.batchSize) || 1));
    const lines = await prisma.supplierPriceUpdateItem.findMany({
      where: {
        supplierPriceUpdateId: args.updateId,
        kind: "price_update",
        status: "ready",
        OR: [{ sendStatus: null }, { sendStatus: { in: ["queued", "failed"] } }],
      },
      // Lines never tried go first, so one that keeps failing cannot hold
      // the rest of the list behind it.
      orderBy: [
        { sendStatus: { sort: "asc", nulls: "first" } },
        { uploadRow: "asc" },
        { id: "asc" },
      ],
      take,
      select: {
        id: true,
        sku: true,
        matchedSku: true,
        costPrice: true,
        heavyFee: true,
        currentRegularPrice: true,
        proposedPrice: true,
        product: {
          select: { storeId: true, sourceSystem: true, sourceId: true, deletedAt: true },
        },
        productVariant: { select: { sourceSystem: true, sourceId: true } },
      },
    });

    for (const line of lines) {
      if (Date.now() - started > BATCH_TIME_BUDGET_MS) {
        result.stopped = "The batch reached its time limit. Start another to continue.";
        break;
      }
      result.attempted += 1;
      const mark = (
        sendStatus: "sent" | "skipped" | "refused" | "failed" | "queued",
        sendNote: string | null,
      ) =>
        prisma.supplierPriceUpdateItem.update({
          where: { id: line.id },
          data: { sendStatus, sendNote, sentAt: sendStatus === "sent" ? new Date() : null },
        });

      const mapped =
        line.product != null &&
        line.product.deletedAt == null &&
        // A listing in another store must never receive this store's price.
        line.product.storeId === storeId &&
        line.product.sourceSystem === "bigcommerce" &&
        line.productVariant?.sourceSystem === "bigcommerce";
      if (!mapped) {
        await mark("refused", "no_store_listing");
        result.refused += 1;
        continue;
      }

      const read = await readLine({
        credentials,
        productSourceId: line.product?.sourceId,
        variantSourceId: line.productVariant?.sourceId,
      });
      if (!read.ok) {
        if (read.gone) {
          await mark("refused", "listing_not_found_in_store");
          result.refused += 1;
          continue;
        }
        if (read.unplaced) {
          await mark("refused", "no_store_listing");
          result.refused += 1;
          continue;
        }
        await mark("failed", "read_failed");
        result.failed += 1;
        result.stopped = `The store did not answer as expected (${read.message}). Nothing further was sent.`;
        break;
      }

      const proposed = num(line.proposedPrice);
      const verdict = decideSend(
        {
          matchedSku: line.matchedSku,
          seenPrice: num(line.currentRegularPrice),
          proposedPrice: proposed,
          cost: num(line.costPrice),
          heavyFee: num(line.heavyFee),
        },
        read.live,
      );
      if (verdict.action === "refuse") {
        await mark("refused", verdict.reason);
        result.refused += 1;
        continue;
      }
      if (verdict.action === "skip") {
        await mark("skipped", verdict.reason);
        result.skipped += 1;
        continue;
      }
      if (verdict.action === "already_at_price") {
        // A write that went out but was never recorded as answered has
        // landed: its row holds the old price, so it can still be put back.
        await prisma.supplierPriceSendLog.updateMany({
          where: { supplierPriceUpdateItemId: line.id, status: "queued" },
          data: { status: "sent", reason: "confirmed_on_retry", completedAt: new Date() },
        });
        await mark("sent", "already_at_price");
        result.alreadyThere += 1;
        continue;
      }
      if (proposed == null) continue; // decideSend has refused this already.

      // An earlier attempt that never landed is closed, so one line never
      // has two open rows.
      await prisma.supplierPriceSendLog.updateMany({
        where: { supplierPriceUpdateItemId: line.id, status: "queued" },
        data: { status: "failed", reason: "not_confirmed", completedAt: new Date() },
      });
      // The old price is on record before anything leaves the process.
      const log = await prisma.supplierPriceSendLog.create({
        data: {
          supplierPriceUpdateId: args.updateId,
          supplierPriceUpdateItemId: line.id,
          storeId,
          scope: read.target.scope,
          bigcommerceProductId: read.target.productId,
          bigcommerceVariantId: read.target.scope === "variant" ? read.target.variantId : null,
          sku: line.matchedSku ?? line.sku,
          oldPrice: read.live.price,
          oldSalePrice: read.live.salePrice,
          newPrice: proposed,
          status: "queued",
          requestPayload: buildRegularPriceRequestPayload({ target: read.target, price: proposed }),
          actorUserId: args.actorUserId,
        },
        select: { id: true },
      });
      await mark("queued", null);

      const wrote = await writeBigCommerceRegularPrice({
        credentials,
        target: read.target,
        price: proposed,
      });
      const confirmed = wrote.ok && sameCents(wrote.priceAfter, proposed);
      await prisma.supplierPriceSendLog.update({
        where: { id: log.id },
        data: {
          status: confirmed ? "sent" : "failed",
          reason: confirmed ? null : wrote.ok ? "store_did_not_confirm_price" : "write_failed",
          responseStatus: wrote.ok ? "200" : String(wrote.status),
          responseBody: wrote.ok ? { price: wrote.priceAfter } : { message: wrote.message },
          completedAt: new Date(),
        },
      });
      if (confirmed) {
        await mark("sent", null);
        result.written += 1;
        continue;
      }
      await mark("failed", wrote.ok ? "store_did_not_confirm_price" : "write_failed");
      result.failed += 1;
      result.stopped = wrote.ok
        ? "The store accepted a price but did not confirm it. Nothing further was sent; check that listing."
        : `The store refused a price (${wrote.message}). Nothing further was sent.`;
      break;
    }
  } finally {
    await closeBatch(args.updateId);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_batch_sent",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { storeId, ...result },
  });
  logger.info({ updateId: args.updateId, ...result }, "supplier price batch sent");
  return result;
}

/**
 * Puts back the earlier price on lines this update sent: at most
 * `batchSize`, and only where the store still shows the price that was sent.
 */
export async function rollbackSupplierPriceBatch(args: BatchArgs): Promise<BatchResult> {
  const { storeId, credentials } = await openBatch(args, "rollback");
  const result = emptyResult();
  const started = Date.now();
  try {
    const take = Math.max(1, Math.min(MAX_BATCH, Math.trunc(args.batchSize) || 1));
    const logs = await prisma.supplierPriceSendLog.findMany({
      where: {
        supplierPriceUpdateId: args.updateId,
        storeId,
        status: "sent",
        rolledBackAt: null,
        rollbackNote: null,
      },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take,
    });

    for (const log of logs) {
      if (Date.now() - started > BATCH_TIME_BUDGET_MS) {
        result.stopped = "The batch reached its time limit. Start another to continue.";
        break;
      }
      result.attempted += 1;
      const restored = async () => {
        const at = new Date();
        await prisma.supplierPriceSendLog.update({
          where: { id: log.id },
          data: { status: "rolled_back", rolledBackAt: at, rolledBackById: args.actorUserId },
        });
        if (log.supplierPriceUpdateItemId) {
          await prisma.supplierPriceUpdateItem.updateMany({
            where: { id: log.supplierPriceUpdateItemId },
            data: { sendStatus: "rolled_back", sendNote: null },
          });
        }
      };
      const setAside = (rollbackNote: string) =>
        prisma.supplierPriceSendLog.update({ where: { id: log.id }, data: { rollbackNote } });

      const read = await readLine({
        credentials,
        productSourceId: log.bigcommerceProductId,
        variantSourceId: log.bigcommerceVariantId,
        knownScope: log.scope === "variant" ? "variant" : "product",
      });
      if (!read.ok) {
        if (read.gone || read.unplaced) {
          await setAside("listing_not_found_in_store");
          result.refused += 1;
          continue;
        }
        result.failed += 1;
        result.stopped = `The store did not answer as expected (${read.message}). Nothing further was put back.`;
        break;
      }

      const verdict = decideRollback(
        { sku: log.sku, oldPrice: num(log.oldPrice), newPrice: num(log.newPrice) },
        read.live,
      );
      if (verdict.action === "refuse") {
        await setAside(verdict.reason);
        result.refused += 1;
        continue;
      }
      if (verdict.action === "already_restored") {
        await restored();
        result.alreadyThere += 1;
        continue;
      }
      const wrote = await writeBigCommerceRegularPrice({
        credentials,
        target: read.target,
        price: verdict.price,
      });
      if (wrote.ok && sameCents(wrote.priceAfter, verdict.price)) {
        await restored();
        result.written += 1;
        continue;
      }
      result.failed += 1;
      result.stopped = wrote.ok
        ? "The store accepted a price but did not confirm it. Nothing further was put back; check that listing."
        : `The store refused a price (${wrote.message}). Nothing further was put back.`;
      break;
    }
  } finally {
    await closeBatch(args.updateId);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_batch_rolled_back",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { storeId, ...result },
  });
  logger.info({ updateId: args.updateId, ...result }, "supplier price batch rolled back");
  return result;
}
