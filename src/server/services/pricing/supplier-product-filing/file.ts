/**
 * Files products this feature created in a store under a store category
 * (owner instruction, December 28, 2026; docs/46 §5.5.1).
 *
 * The first products created from a supplier's sheet were sent with no
 * category. This gives each the category it would be created with today:
 * the store category that best matches the supplier's, else the store's
 * "Unassigned" (`chooseCategory`).
 *
 * The only module that sets a listing's categories, through
 * `integrations/bigcommerce/product-category-write.ts`, which can send one
 * category id and nothing else. It takes only products an approved update
 * created, by the store's own id on the record of their creation. Each is
 * read from the store first and left alone unless it is still the hidden,
 * not purchasable draft that was created, under the same SKU and supplier
 * marker, and in no category at all: a product a person has since filed,
 * shown or changed is theirs. Setting a category twice gives the same
 * result, so an answer that was not heard is settled by reading again.
 *
 * It needs what creating needs: the three flags, read before every request,
 * the permission to write to the store, the approved request to create this
 * update's products, and the update's lease, renewed on every product.
 * Batches a person presses; no background function, and a test fails if a
 * worker or a script names this module.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { readFiledListing } from "@/server/integrations/bigcommerce/new-listing-read";
import {
  buildProductCategoryRequestPayload,
  writeBigCommerceProductCategory,
} from "@/server/integrations/bigcommerce/product-category-write";
import {
  resolveStoreCredentials,
  type StoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";

import { approvedCreateApprovalId } from "../supplier-product-create/approval";
import { flagsBlockingSupplierProductCreate } from "../supplier-product-create/create-read";
import {
  chooseCategory,
  CREATE_PERMISSION,
  mayBeOurDraft,
  storeMessage,
  supplierCategoryOf,
  type StoreCategory,
} from "../supplier-product-create/rules";
import { SEND_LEASE_MS } from "../supplier-price-send/rules";
import { ACTIVE_RUN_STATUSES, runIsLive } from "../supplier-price-send/run-state";
import { loadTwinIndex, twinsOf, type TwinIndex } from "../sku-twins";
import { PricingValidationError } from "../validation";
import {
  FILING_ALREADY,
  FILING_FAILED,
  FILING_FILED,
  FILING_QUEUED,
  FILING_SKIPPED,
  FILING_TIME_BUDGET_MS,
  createdProductsWhere,
  MAX_CONSECUTIVE_FILING_FAILURES,
  MAX_FILING_BATCH,
} from "./file-read";

export type FilingBatchArgs = {
  updateId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  batchSize: number;
  /** For tests: the clock. */
  now?: () => number;
};

export type FilingStopKind = "time_limit" | "rate_limited" | "rejections" | "store";

export type FilingBatchResult = {
  attempted: number;
  /** Given a category by a request in this batch. */
  filed: number;
  /** Found already in a category: left as it was. */
  alreadyFiled: number;
  /** No longer the draft that was created, gone, or with no category to give. */
  skipped: number;
  failed: number;
  stopped: string | null;
  stopKind: FilingStopKind | null;
};

type Lease = { until: Date };
type Opened = {
  storeId: string;
  credentials: StoreCredentials;
  lease: Lease;
  categories: StoreCategory[];
  twins: TwinIndex;
};

async function openBatch(args: FilingBatchArgs): Promise<Opened> {
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_product_filing_refused",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: { reason },
    });
    throw new PricingValidationError(message);
  };

  if (!args.actorPermissions.includes(CREATE_PERMISSION)) {
    return refuse("no_permission", "You do not have permission to write to the store.");
  }
  const off = await flagsBlockingSupplierProductCreate();
  if (off.length > 0) {
    return refuse(
      "flags_off",
      `Creating products in a store is switched off (${off.join(", ")}), and filing them needs the same switch. Nothing was changed.`,
    );
  }
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, storeId: true, status: true, approvedAt: true },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  if (update.status !== "approved" || update.approvedAt == null) {
    return refuse(
      "not_approved",
      `This price update is ${update.status}. Its created products can be filed only while it is approved.`,
    );
  }
  const run = await prisma.supplierPriceSendRun.findFirst({
    where: { supplierPriceUpdateId: update.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
    orderBy: [{ id: "desc" }],
    select: { status: true, startedAt: true, heartbeatAt: true },
  });
  if (run && runIsLive(run, new Date())) {
    return refuse(
      "run_live",
      "A background price run is working on this update. Wait for it to finish, or stop it, before filing products.",
    );
  }
  if (!(await approvedCreateApprovalId(update.id))) {
    return refuse(
      "no_create_approval",
      "Creating this update's new products has not been approved, and filing them needs that approval.",
    );
  }
  const resolved = await resolveStoreCredentials(update.storeId);
  if (!resolved.ok) return refuse("no_store_connection", resolved.reason);

  // Read before the lease is taken, so a failure here leaves none held.
  const twins = await loadTwinIndex(update.storeId);
  const categories = await prisma.category.findMany({
    where: { storeId: update.storeId, sourceSystem: "bigcommerce" },
    select: {
      sourceSystem: true,
      sourceId: true,
      name: true,
      isActive: true,
      parentCategoryId: true,
    },
  });

  const now = new Date();
  const until = new Date(now.getTime() + SEND_LEASE_MS);
  const leased = await prisma.supplierPriceUpdate.updateMany({
    where: {
      id: update.id,
      status: "approved",
      OR: [{ sendLeaseUntil: null }, { sendLeaseUntil: { lt: now } }],
    },
    data: { sendLeaseUntil: until },
  });
  if (leased.count !== 1) {
    return refuse(
      "batch_running",
      "Another batch for this update is still running. Wait for it to finish, then look at the counts again.",
    );
  }
  return {
    storeId: update.storeId,
    credentials: resolved.credentials,
    lease: { until },
    categories,
    twins,
  };
}

/** Read before every product: the flags, the update's status, and the lease. */
async function stillAllowed(args: FilingBatchArgs, lease: Lease): Promise<string | null> {
  const off = await flagsBlockingSupplierProductCreate();
  if (off.length > 0) {
    return `Creating products was switched off while this batch ran (${off.join(", ")}). Nothing further was changed.`;
  }
  const until = new Date(Date.now() + SEND_LEASE_MS);
  const held = await prisma.supplierPriceUpdate.updateMany({
    where: { id: args.updateId, status: "approved", sendLeaseUntil: lease.until },
    data: { sendLeaseUntil: until },
  });
  if (held.count !== 1) {
    return "This update was cancelled, or another batch took it over, while this batch ran. Nothing further was changed.";
  }
  lease.until = until;
  return null;
}

const clampBatch = (size: number): number =>
  Number.isInteger(size) && size > 0 ? Math.min(size, MAX_FILING_BATCH) : 0;

/**
 * Files the next created products of an approved update: at most
 * `batchSize`, those never looked at first, then those to be tried again,
 * least recently tried first.
 */
export async function fileSupplierProductsBatch(args: FilingBatchArgs): Promise<FilingBatchResult> {
  const size = clampBatch(args.batchSize);
  if (size === 0) throw new PricingValidationError("Choose how many products to file.");
  const now = args.now ?? Date.now;
  const began = now();
  const opened = await openBatch(args);
  const result: FilingBatchResult = {
    attempted: 0,
    filed: 0,
    alreadyFiled: 0,
    skipped: 0,
    failed: 0,
    stopped: null,
    stopKind: null,
  };
  const stop = (kind: FilingStopKind, message: string) => {
    result.stopKind = kind;
    result.stopped = message;
  };

  try {
    const select = {
      id: true,
      sku: true,
      binPickingNumber: true,
      bigcommerceProductId: true,
      item: { select: { sheetDetails: true } },
    } as const;
    // A product whose answer was not heard comes first: it is read again
    // before anything new is asked for. Then those never looked at, then
    // those that failed, least recently tried first.
    const unsettled = await prisma.supplierProductCreateLog.findMany({
      where: { ...createdProductsWhere(args.updateId), categoryState: FILING_QUEUED },
      orderBy: [{ categoryTriedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: size,
      select,
    });
    const rest = await prisma.supplierProductCreateLog.findMany({
      where: {
        ...createdProductsWhere(args.updateId),
        OR: [{ categoryState: null }, { categoryState: FILING_FAILED }],
      },
      orderBy: [{ categoryTriedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: Math.max(0, size - unsettled.length),
      select,
    });
    const logs = [...unsettled, ...rest];

    let failures = 0;
    const seen = new Set<string>();
    for (const log of logs) {
      if (now() - began > FILING_TIME_BUDGET_MS) {
        stop("time_limit", "This batch ran out of time. Press again to carry on.");
        break;
      }
      // On every product, so the lease cannot lapse over a stretch of
      // products that need no request, and the kill switch is read each time.
      const blocked = await stillAllowed(args, opened.lease);
      if (blocked) {
        stop("store", blocked);
        break;
      }
      result.attempted += 1;
      const productId = log.bigcommerceProductId ?? "";
      const settle = (categoryState: string, categoryNote: string | null, extra: object = {}) =>
        prisma.supplierProductCreateLog.update({
          where: { id: log.id },
          data: { categoryState, categoryNote, categoryTriedAt: new Date(), ...extra },
        });
      const failed = async (note: string): Promise<boolean> => {
        await settle(FILING_FAILED, note);
        result.failed += 1;
        failures += 1;
        if (failures >= MAX_CONSECUTIVE_FILING_FAILURES) {
          stop(
            "rejections",
            "Several products running could not be read or were refused. Nothing further was tried; look at the lines left for a person.",
          );
          return true;
        }
        return false;
      };

      // Two records of one product (an attempt found later to have landed):
      // the product is dealt with once, and the second record follows it.
      if (seen.has(productId)) {
        await settle(FILING_SKIPPED, "duplicate_record");
        result.skipped += 1;
        continue;
      }
      seen.add(productId);

      // A product created beside a listing the store already had, under
      // another way of writing the SKU, is a duplicate to be removed: it is
      // not given a category.
      if (twinsOf(opened.twins, log.sku, productId).length > 0) {
        await settle(FILING_SKIPPED, "duplicate_of_listing");
        result.skipped += 1;
        continue;
      }

      const read = await readFiledListing({ credentials: opened.credentials, productId });
      if (!read.ok) {
        if (read.status === 404) {
          await settle(FILING_SKIPPED, "gone");
          result.skipped += 1;
          failures = 0;
          continue;
        }
        if (read.status === 429) {
          // The product keeps its place: nothing is known against it.
          result.attempted -= 1;
          stop(
            "rate_limited",
            "The store asked for fewer requests. Wait a minute, then press again.",
          );
          break;
        }
        if (read.status === 401 || read.status === 403) {
          result.attempted -= 1;
          stop("store", "The store refused access. Nothing was changed.");
          break;
        }
        if (await failed("read_failed")) break;
        continue;
      }
      const listing = read.listing;
      if (!mayBeOurDraft(listing, { sku: log.sku, binPickingNumber: log.binPickingNumber })) {
        await settle(FILING_SKIPPED, "changed_since_created");
        result.skipped += 1;
        failures = 0;
        continue;
      }
      if (listing.categoryIds.length > 0) {
        await settle(FILING_ALREADY, null, { categoryId: String(listing.categoryIds[0]) });
        result.alreadyFiled += 1;
        failures = 0;
        continue;
      }
      if (!log.item) {
        await settle(FILING_SKIPPED, "no_line");
        result.skipped += 1;
        failures = 0;
        continue;
      }
      const choice = chooseCategory(supplierCategoryOf(log.item.sheetDetails), opened.categories);
      if (!choice) {
        await settle(FILING_SKIPPED, "no_category");
        result.skipped += 1;
        failures = 0;
        continue;
      }

      // What is asked for goes on record before the request.
      await settle(FILING_QUEUED, null, { categoryId: String(choice.id) });
      const request = buildProductCategoryRequestPayload({ productId, categoryId: choice.id });
      const wrote = await writeBigCommerceProductCategory({
        credentials: opened.credentials,
        productId: request.path.split("/").pop() ?? "",
        categoryId: request.body.categories[0],
      });
      if (wrote.ok) {
        if (wrote.categoryIdsAfter?.length === 1 && wrote.categoryIdsAfter[0] === choice.id) {
          await settle(FILING_FILED, null, { categoryFiledAt: new Date() });
          result.filed += 1;
          failures = 0;
          continue;
        }
        // Answered, without saying the product is in that category and no
        // other: left to be read again, which settles it either way.
        await settle(FILING_QUEUED, "not_confirmed");
        result.failed += 1;
        stop(
          "store",
          "The store answered without confirming the category for one product. Nothing further was tried; the next press reads that product again first.",
        );
        break;
      }
      if (wrote.status === 429) {
        await settle(FILING_FAILED, "store_busy");
        result.failed += 1;
        stop(
          "rate_limited",
          "The store asked for fewer requests. Wait a minute, then press again.",
        );
        break;
      }
      if (wrote.status === 401 || wrote.status === 403) {
        await settle(FILING_FAILED, "store_rejected");
        result.failed += 1;
        stop("store", "The store refused access. Nothing further was changed.");
        break;
      }
      if (wrote.status === 404) {
        await settle(FILING_SKIPPED, "gone");
        result.skipped += 1;
        continue;
      }
      if (typeof wrote.status === "number" && wrote.status >= 400 && wrote.status < 500) {
        // The store refused the category: every other product of that
        // category would be refused the same way.
        await settle(FILING_FAILED, "store_rejected");
        result.failed += 1;
        const said = storeMessage(wrote.response);
        stop(
          "store",
          `The store refused the category for one product${said ? ` (${said})` : ""}. Nothing further was tried. Run a catalogue sync so the store's categories are up to date, then press again.`,
        );
        break;
      }
      // No clear answer: the request may or may not have landed. Setting a
      // category twice changes nothing, so the product is simply read again.
      await settle(FILING_QUEUED, "not_confirmed");
      result.failed += 1;
      stop(
        "store",
        "The store did not answer clearly for one product. Nothing further was tried; the next press reads that product again first.",
      );
      break;
    }
  } finally {
    await prisma.supplierPriceUpdate.updateMany({
      where: { id: args.updateId, sendLeaseUntil: opened.lease.until },
      data: { sendLeaseUntil: null },
    });
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_product_filing_batch",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { ...result, storeId: opened.storeId },
  });
  return result;
}
