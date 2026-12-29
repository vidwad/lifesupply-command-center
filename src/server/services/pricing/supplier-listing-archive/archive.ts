/**
 * Hides the listings a supplier no longer lists, in a store, from an
 * approved supplier price update; and puts them back as they were.
 *
 * The only module that calls the listing-state writer
 * (integrations/bigcommerce/listing-visibility-write.ts), which can send
 * `is_visible` and `availability` and nothing else. Nothing is deleted, in
 * the store or here (docs/46 §5.4).
 *
 * What holds a batch back, in order: the permission to write to the store;
 * three flags (the feature's own, off by default and in the kill-switch
 * set); an approved update; no background price run on the update; an
 * approved Approval row of type `supplier_listing_archive` (hiding only);
 * the store's credentials; and a lease, shared with the price send, so two
 * batches never work one update at once.
 *
 * For each listing: it is read from the store first; its SKU must be the one
 * reviewed; a listing that is one option of a product with several is left
 * for a person; a row holding how the store showed the listing is written
 * before the request; and the flags, the update's status and the lease are
 * read again before every write, so the kill switch stops a running batch.
 *
 * A batch is started by a person, from the page. There is no background
 * function for it.
 */
import { ARCHIVED_STATE, type ListingState } from "@/lib/listing-state";
import { looseSkuKey, storeSkuForms } from "@/lib/sku-match";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { readLiveProduct } from "@/server/integrations/bigcommerce/listing-read";
import {
  buildListingStateRequestPayload,
  writeBigCommerceListingState,
  type ListingStateWriteOutcome,
} from "@/server/integrations/bigcommerce/listing-visibility-write";
import {
  resolveStoreCredentials,
  type StoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";

import type { Prisma } from "@prisma/client";

import { resolveSendTarget, SEND_LEASE_MS } from "../supplier-price-send/rules";
import { ACTIVE_RUN_STATUSES, runIsLive } from "../supplier-price-send/run-state";
import { PricingValidationError } from "../validation";
import { approvedArchiveApprovalId } from "./approval";
import {
  archiveLinesWhere,
  flagsBlockingSupplierListingArchive,
  hiddenByUpdateWhere,
} from "./archive-read";
import {
  ARCHIVE_LATE_CLAIM_MS,
  ARCHIVE_NOT_LANDED_REASON,
  ARCHIVE_PERMISSION,
  ARCHIVE_REJECTION_STATUSES,
  ARCHIVE_TIME_BUDGET_MS,
  ARCHIVE_UNKNOWN_REASON,
  decideArchive,
  decideRestore,
  isArchived,
  MAX_ARCHIVE_BATCH,
  MAX_CONSECUTIVE_ARCHIVE_FAILURES,
  RESTORE_RETRY_NOTE,
} from "./rules";

export type ArchiveBatchArgs = {
  updateId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  batchSize: number;
  /** For tests: the clock. */
  now?: () => number;
};

export type ArchiveStopKind = "time_limit" | "rate_limited" | "rejections" | "unclear" | "store";

export type ArchiveBatchResult = {
  attempted: number;
  /** Hidden, or put back, by a request in this batch. */
  written: number;
  /** Found already as wanted: an earlier attempt had landed after all. */
  alreadyThere: number;
  skipped: number;
  refused: number;
  failed: number;
  stopped: string | null;
  stopKind: ArchiveStopKind | null;
};

const emptyResult = (): ArchiveBatchResult => ({
  attempted: 0,
  written: 0,
  alreadyThere: 0,
  skipped: 0,
  refused: 0,
  failed: 0,
  stopped: null,
  stopKind: null,
});

type Kind = "archive" | "restore";
type Lease = { until: Date };
type Opened = { storeId: string; credentials: StoreCredentials; lease: Lease };

/** Putting back is allowed after a cancellation: cancelling must not strand a hidden listing. */
const ALLOWED_STATUS = {
  archive: ["approved"],
  restore: ["approved", "cancelled"],
} as const;

async function openBatch(args: ArchiveBatchArgs, kind: Kind): Promise<Opened> {
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_listing_archive_refused",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: { kind, reason },
    });
    throw new PricingValidationError(message);
  };

  if (!args.actorPermissions.includes(ARCHIVE_PERMISSION)) {
    return refuse(
      "missing_permission",
      "You do not have permission to write to BigCommerce. Approving an update does not grant it.",
    );
  }
  const off = await flagsBlockingSupplierListingArchive();
  if (off.length > 0) {
    return refuse(
      "flags_off",
      `Hiding listings in a store is switched off (${off.join(", ")}). The switch is the owner's.`,
    );
  }
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, storeId: true, status: true, approvedAt: true },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  const allowed: readonly string[] = ALLOWED_STATUS[kind];
  if (!allowed.includes(update.status) || update.approvedAt == null) {
    return refuse(
      "not_approved",
      kind === "archive"
        ? `This price update is ${update.status}. Listings can be hidden only for an approved update.`
        : `This price update is ${update.status}. Listings can be put back only for an update that was approved.`,
    );
  }
  const runs = await prisma.supplierPriceSendRun.findMany({
    where: { supplierPriceUpdateId: update.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
    select: { status: true, startedAt: true, heartbeatAt: true },
  });
  if (runs.some((run) => runIsLive(run))) {
    return refuse(
      "run_going",
      "A background price run is working on this update. Stop it, or wait for it to finish, first.",
    );
  }
  // Hiding needs its own Approval row. The approval to send prices does not
  // cover it. Putting back needs none, and must never wait on one.
  if (kind === "archive" && (await approvedArchiveApprovalId(update.id)) == null) {
    return refuse(
      "no_archive_approval",
      "Hiding this update's listings has not been approved. Ask for approval on this page; it is decided on the Approvals page.",
    );
  }
  const resolved = await resolveStoreCredentials(update.storeId);
  if (!resolved.ok) return refuse("no_store_connection", resolved.reason);

  const now = new Date();
  const until = new Date(now.getTime() + SEND_LEASE_MS);
  const leased = await prisma.supplierPriceUpdate.updateMany({
    where: {
      id: update.id,
      status: { in: [...ALLOWED_STATUS[kind]] },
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
  return { storeId: update.storeId, credentials: resolved.credentials, lease: { until } };
}

/** Read before every write: the flags, the update's status, and the lease. */
async function stillAllowed(
  args: ArchiveBatchArgs,
  kind: Kind,
  lease: Lease,
): Promise<string | null> {
  const done = kind === "archive" ? "hidden" : "put back";
  const off = await flagsBlockingSupplierListingArchive();
  if (off.length > 0) {
    return `Hiding listings was switched off while this batch ran (${off.join(", ")}). Nothing further was ${done}.`;
  }
  const until = new Date(Date.now() + SEND_LEASE_MS);
  const held = await prisma.supplierPriceUpdate.updateMany({
    where: {
      id: args.updateId,
      status: { in: [...ALLOWED_STATUS[kind]] },
      sendLeaseUntil: lease.until,
    },
    data: { sendLeaseUntil: until },
  });
  if (held.count !== 1) {
    return `This update was ${kind === "archive" ? "cancelled" : "changed"}, or another batch took it over, while this batch ran. Nothing further was ${done}.`;
  }
  lease.until = until;
  return null;
}

async function closeBatch(updateId: string, lease: Lease): Promise<void> {
  await prisma.supplierPriceUpdate.updateMany({
    where: { id: updateId, sendLeaseUntil: lease.until },
    data: { sendLeaseUntil: null },
  });
}

const clampBatch = (size: number): number =>
  Number.isInteger(size) && size > 0 ? Math.min(size, MAX_ARCHIVE_BATCH) : 0;

const rejected = (status: number | "network" | "shape"): boolean =>
  typeof status === "number" && ARCHIVE_REJECTION_STATUSES.includes(status);

const stateMatches = (
  after: { isVisible: boolean | null; availability: string | null },
  wanted: ListingState,
): boolean => after.isVisible === wanted.isVisible && after.availability === wanted.availability;

const responseStatus = (outcome: ListingStateWriteOutcome): string =>
  outcome.ok ? "200" : String(outcome.status);

const asJson = (value: unknown): Prisma.InputJsonValue | undefined =>
  value == null ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);

const LINE_SELECT = {
  id: true,
  sku: true,
  matchedSku: true,
  sendStatus: true,
  product: { select: { sourceId: true, deletedAt: true } },
  productVariant: { select: { sourceId: true } },
} as const;

/**
 * Hides the next listings of an approved update: at most `batchSize`, and
 * for at most the time budget.
 */
export async function archiveSupplierListingsBatch(
  args: ArchiveBatchArgs,
): Promise<ArchiveBatchResult> {
  const size = clampBatch(args.batchSize);
  if (size === 0) throw new PricingValidationError("Choose how many listings to hide.");
  const opened = await openBatch(args, "archive");
  const now = args.now ?? Date.now;
  const began = now();
  const result = emptyResult();
  const stop = (kind: ArchiveStopKind, message: string) => {
    result.stopKind = kind;
    result.stopped = message;
  };

  try {
    const base = archiveLinesWhere(args.updateId);
    // Listings whose last attempt is unsettled come first: each is read
    // again before anything new is hidden. Then those never tried, then
    // those that failed, least recently tried first.
    const unsettled = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: "queued" },
      orderBy: [{ sku: "asc" }, { id: "asc" }],
      take: size,
      select: LINE_SELECT,
    });
    const fresh = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: null },
      orderBy: [{ sku: "asc" }, { id: "asc" }],
      take: Math.max(0, size - unsettled.length),
      select: LINE_SELECT,
    });
    const again = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: "failed" },
      orderBy: [{ sendTriedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: Math.max(0, size - unsettled.length - fresh.length),
      select: LINE_SELECT,
    });

    // Every SKU of the sheet this update was built from, in each form a
    // store might hold it under. A listing raised as off the list whose SKU
    // is one of these is on the list after all (the store writes "A3M 1527-0"
    // where the sheet writes "3M 1527-0"), and is never hidden.
    const sheetLines = await prisma.supplierPriceUpdateItem.findMany({
      where: {
        supplierPriceUpdateId: args.updateId,
        kind: { in: ["price_update", "new_product"] },
      },
      select: { sku: true },
    });
    const onSheet = new Set(sheetLines.flatMap((sheetLine) => storeSkuForms(sheetLine.sku)));

    let rejections = 0;
    let readFailures = 0;
    for (const line of [...unsettled, ...fresh, ...again]) {
      if (now() - began > ARCHIVE_TIME_BUDGET_MS) {
        stop("time_limit", "This batch ran out of time. Press again to carry on.");
        break;
      }
      // Held on every line, not only before a write: a batch may now run for
      // minutes, and a long stretch of lines that end without a write would
      // otherwise let the lease lapse and a second batch start beside it.
      const lost = await stillAllowed(args, "archive", opened.lease);
      if (lost) {
        stop("store", lost);
        break;
      }
      result.attempted += 1;
      const mark = (
        sendStatus: "refused" | "failed" | "skipped" | "queued" | "sent",
        sendNote: string | null,
      ) =>
        prisma.supplierPriceUpdateItem.update({
          where: { id: line.id },
          data: {
            sendStatus,
            sendNote,
            sendTriedAt: new Date(),
            ...(sendStatus === "sent" ? { sentAt: new Date() } : {}),
          },
        });

      // An attempt left unsettled is settled before anything else can
      // refuse the line: it may have hidden the listing, and then its row
      // is the only way back. It is read by the store id that attempt
      // wrote to, whatever has happened to the local record since.
      const open = await prisma.supplierListingArchiveLog.findFirst({
        where: { supplierPriceUpdateItemId: line.id, status: "queued" },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, bigcommerceProductId: true },
      });
      const closeOpen = () =>
        prisma.supplierListingArchiveLog.updateMany({
          where: { supplierPriceUpdateItemId: line.id, status: "queued" },
          data: { status: "failed", reason: ARCHIVE_NOT_LANDED_REASON, completedAt: new Date() },
        });

      if (!open && onSheet.has(looseSkuKey(line.matchedSku ?? line.sku))) {
        await mark("refused", "on_sheet_under_similar_sku");
        result.refused += 1;
        continue;
      }

      const onRecord =
        line.product != null && line.product.deletedAt == null
          ? (line.product.sourceId?.trim() ?? "")
          : "";
      const productId = open?.bigcommerceProductId ?? onRecord;
      if (!/^\d+$/.test(productId)) {
        await mark("refused", "listing_not_on_record");
        result.refused += 1;
        continue;
      }
      const read = await readLiveProduct({ credentials: opened.credentials, productId });
      if (!read.ok) {
        if (read.status === 429) {
          // The store said nothing about this listing: it keeps its place.
          result.attempted -= 1;
          stop(
            "rate_limited",
            "The store asked for fewer requests. Wait a minute, then press again.",
          );
          break;
        }
        if (read.status === 404) {
          // Gone from the store: there is nothing hidden to put back.
          await closeOpen();
          await mark("refused", "listing_not_found_in_store");
          result.refused += 1;
          continue;
        }
        // An unsettled listing that cannot be read stays unsettled.
        if (line.sendStatus !== "queued") await mark("failed", "read_failed");
        result.failed += 1;
        readFailures += 1;
        if (readFailures >= MAX_CONSECUTIVE_ARCHIVE_FAILURES) {
          stop(
            "store",
            "The store could not be read several times running. Nothing further was tried.",
          );
          break;
        }
        continue;
      }
      readFailures = 0;
      const live = read.product;

      if (open) {
        if (isArchived(live)) {
          // The attempt landed. It is marked so whatever else is now true
          // of the listing, which is what lets it be put back.
          await prisma.supplierListingArchiveLog.update({
            where: { id: open.id },
            data: { status: "sent", reason: "found_to_have_landed", completedAt: new Date() },
          });
          await mark("sent", null);
          result.alreadyThere += 1;
          continue;
        }
        // Not hidden: the attempt did not land, and the line is judged afresh.
        await closeOpen();
        if (onSheet.has(looseSkuKey(line.matchedSku ?? line.sku))) {
          await mark("refused", "on_sheet_under_similar_sku");
          result.refused += 1;
          continue;
        }
      }
      if (!onRecord) {
        await mark("refused", "listing_not_on_record");
        result.refused += 1;
        continue;
      }

      // A listing that is one option of a product with several is not
      // hidden: hiding works on the whole product, and the other options
      // may still be the supplier's. Where the answer does not say, no guess.
      // This holds for every line, with or without a variant on record: a
      // line that has lost its variant row (the product gained options
      // after review, say) is not taken for a whole product on that account.
      if (!live.baseVariantStated) {
        await mark("refused", "state_not_stated");
        result.refused += 1;
        continue;
      }
      if (live.baseVariantId == null) {
        await mark("refused", "one_option_of_a_product");
        result.refused += 1;
        continue;
      }
      const target = resolveSendTarget({
        productSourceId: productId,
        variantSourceId: line.productVariant?.sourceId,
        liveBaseVariantId: live.baseVariantId,
      });
      if (target?.scope !== "product") {
        await mark("refused", "listing_not_on_record");
        result.refused += 1;
        continue;
      }

      const decision = decideArchive({ reviewedSku: line.matchedSku ?? line.sku, live });
      if (decision.action === "refuse") {
        await mark("refused", decision.reason);
        result.refused += 1;
        continue;
      }
      if (decision.action === "already_hidden") {
        // Hidden already (an unsettled attempt was dealt with above). If
        // the latest attempt on this line was judged not to have landed,
        // and that was a short while ago, it landed late and is marked so,
        // which is what lets it be put back. Otherwise someone else hid the
        // listing: it is left alone, and stays theirs. An older attempt, or
        // one followed by an attempt the store plainly rejected, claims
        // nothing.
        const latest = await prisma.supplierListingArchiveLog.findFirst({
          where: { supplierPriceUpdateItemId: line.id },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true, status: true, reason: true, completedAt: true },
        });
        const ours =
          latest != null &&
          latest.status === "failed" &&
          latest.reason === ARCHIVE_NOT_LANDED_REASON &&
          latest.completedAt != null &&
          Date.now() - latest.completedAt.getTime() < ARCHIVE_LATE_CLAIM_MS
            ? latest
            : null;
        if (ours) {
          await prisma.supplierListingArchiveLog.update({
            where: { id: ours.id },
            data: { status: "sent", reason: "found_to_have_landed", completedAt: new Date() },
          });
          await mark("sent", null);
          result.alreadyThere += 1;
        } else {
          await mark("skipped", "already_hidden");
          result.skipped += 1;
        }
        continue;
      }

      const blocked = await stillAllowed(args, "archive", opened.lease);
      if (blocked) {
        result.attempted -= 1;
        stop("store", blocked);
        break;
      }
      // The row goes in before the request: how the store showed the
      // listing is on record whatever happens to the answer.
      const log = await prisma.supplierListingArchiveLog.create({
        data: {
          supplierPriceUpdateId: args.updateId,
          supplierPriceUpdateItemId: line.id,
          storeId: opened.storeId,
          bigcommerceProductId: productId,
          sku: live.sku ?? line.sku,
          oldIsVisible: decision.old.isVisible,
          oldAvailability: decision.old.availability,
          status: "queued",
          requestPayload: buildListingStateRequestPayload({ productId, state: ARCHIVED_STATE }),
          actorUserId: args.actorUserId,
        },
        select: { id: true },
      });
      await mark("queued", null);
      const wrote = await writeBigCommerceListingState({
        credentials: opened.credentials,
        productId,
        state: ARCHIVED_STATE,
      });
      const answered = {
        responseStatus: responseStatus(wrote),
        responseBody: asJson(wrote.response),
      };

      if (wrote.ok && stateMatches(wrote.stateAfter, ARCHIVED_STATE)) {
        await prisma.supplierListingArchiveLog.update({
          where: { id: log.id },
          data: { status: "sent", completedAt: new Date(), ...answered },
        });
        await mark("sent", null);
        result.written += 1;
        rejections = 0;
        continue;
      }
      if (!wrote.ok && (rejected(wrote.status) || wrote.status === 429)) {
        // The store said no and changed nothing.
        const busy = wrote.status === 429;
        await prisma.supplierListingArchiveLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            reason: busy ? "store_busy" : "store_rejected",
            completedAt: new Date(),
            ...answered,
          },
        });
        await mark("failed", busy ? "store_busy" : "store_rejected");
        result.failed += 1;
        if (busy) {
          stop(
            "rate_limited",
            "The store asked for fewer requests. Wait a minute, then press again.",
          );
          break;
        }
        rejections += 1;
        if (rejections >= MAX_CONSECUTIVE_ARCHIVE_FAILURES) {
          stop(
            "rejections",
            "The store rejected several listings running. Nothing further was tried; look at the listings left for a person.",
          );
          break;
        }
        continue;
      }
      // No clear answer: the listing may or may not be hidden. The row
      // stays open and the listing is read again before anything else.
      await prisma.supplierListingArchiveLog.update({
        where: { id: log.id },
        data: { reason: ARCHIVE_UNKNOWN_REASON, ...answered },
      });
      await mark("queued", ARCHIVE_UNKNOWN_REASON);
      result.failed += 1;
      stop(
        "unclear",
        "The store did not answer clearly for one listing, so it is not known whether it was hidden. Wait a few minutes and look at it in BigCommerce; the next press reads it again first.",
      );
      break;
    }
  } finally {
    await closeBatch(args.updateId, opened.lease);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_listing_archive_batch",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { ...result },
  });
  return result;
}

/**
 * Puts the next hidden listings of an update back as the store showed them
 * before: at most `batchSize`, and for at most the time budget.
 */
export async function restoreSupplierListingsBatch(
  args: ArchiveBatchArgs,
): Promise<ArchiveBatchResult> {
  const size = clampBatch(args.batchSize);
  if (size === 0) throw new PricingValidationError("Choose how many listings to put back.");
  const opened = await openBatch(args, "restore");
  const now = args.now ?? Date.now;
  const began = now();
  const result = emptyResult();
  const stop = (kind: ArchiveStopKind, message: string) => {
    result.stopKind = kind;
    result.stopped = message;
  };
  const ROW_SELECT = {
    id: true,
    sku: true,
    bigcommerceProductId: true,
    oldIsVisible: true,
    oldAvailability: true,
    supplierPriceUpdateItemId: true,
  } as const;

  try {
    const hidden = hiddenByUpdateWhere(args.updateId);
    const untried = await prisma.supplierListingArchiveLog.findMany({
      where: { ...hidden, restoreNote: null },
      orderBy: [{ createdAt: "asc" }, { id: "asc" }],
      take: size,
      select: ROW_SELECT,
    });
    // Rows the store rejected before wait behind the rest, least recently
    // tried first, so a few it will not take back cannot hold up the others.
    const again = await prisma.supplierListingArchiveLog.findMany({
      where: { ...hidden, restoreNote: RESTORE_RETRY_NOTE },
      orderBy: [{ restoreTriedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: Math.max(0, size - untried.length),
      select: ROW_SELECT,
    });

    let rejections = 0;
    for (const row of [...untried, ...again]) {
      if (now() - began > ARCHIVE_TIME_BUDGET_MS) {
        stop("time_limit", "This batch ran out of time. Press again to carry on.");
        break;
      }
      // Held on every line, not only before a write: a batch may now run for
      // minutes, and a long stretch of lines that end without a write would
      // otherwise let the lease lapse and a second batch start beside it.
      const lost = await stillAllowed(args, "restore", opened.lease);
      if (lost) {
        stop("store", lost);
        break;
      }
      result.attempted += 1;
      const setAside = (restoreNote: string) =>
        prisma.supplierListingArchiveLog.update({
          where: { id: row.id },
          data: { restoreNote, restoreTriedAt: new Date() },
        });
      const restored = async () => {
        await prisma.supplierListingArchiveLog.update({
          where: { id: row.id },
          data: { restoredAt: new Date(), restoredById: args.actorUserId, restoreNote: null },
        });
        if (row.supplierPriceUpdateItemId) {
          await prisma.supplierPriceUpdateItem.updateMany({
            where: { id: row.supplierPriceUpdateItemId },
            data: { sendStatus: "rolled_back", sendNote: null },
          });
        }
      };

      const read = await readLiveProduct({
        credentials: opened.credentials,
        productId: row.bigcommerceProductId,
      });
      if (!read.ok) {
        if (read.status === 404) {
          await setAside("listing_gone");
          result.refused += 1;
          continue;
        }
        result.attempted -= 1;
        if (read.status === 429) {
          stop(
            "rate_limited",
            "The store asked for fewer requests. Wait a minute, then press again.",
          );
        } else {
          stop(
            "store",
            "The store could not be read for one listing. Nothing further was tried; press again in a few minutes.",
          );
        }
        break;
      }
      const decision = decideRestore({
        sku: row.sku,
        old: { isVisible: row.oldIsVisible, availability: row.oldAvailability },
        live: read.product,
      });
      if (decision.action === "refuse") {
        await setAside(decision.reason);
        result.refused += 1;
        continue;
      }
      if (decision.action === "already_back") {
        await restored();
        result.alreadyThere += 1;
        continue;
      }
      const blocked = await stillAllowed(args, "restore", opened.lease);
      if (blocked) {
        result.attempted -= 1;
        stop("store", blocked);
        break;
      }
      const wrote = await writeBigCommerceListingState({
        credentials: opened.credentials,
        productId: row.bigcommerceProductId,
        state: decision.state,
      });
      if (wrote.ok && stateMatches(wrote.stateAfter, decision.state)) {
        await restored();
        result.written += 1;
        rejections = 0;
        continue;
      }
      if (!wrote.ok && rejected(wrote.status)) {
        await setAside(RESTORE_RETRY_NOTE);
        result.failed += 1;
        rejections += 1;
        if (rejections >= MAX_CONSECUTIVE_ARCHIVE_FAILURES) {
          stop(
            "rejections",
            "The store rejected putting several listings back, running. Nothing further was tried.",
          );
          break;
        }
        continue;
      }
      // A busy store, or no clear answer: the row keeps its place and the
      // next press reads the listing again, marking it put back if it is.
      result.failed += 1;
      if (!wrote.ok && wrote.status === 429) {
        stop(
          "rate_limited",
          "The store asked for fewer requests. Wait a minute, then press again.",
        );
      } else {
        stop(
          "unclear",
          "The store did not answer clearly for one listing, so it is not known whether it was put back. Wait a few minutes; the next press reads it again first.",
        );
      }
      break;
    }
  } finally {
    await closeBatch(args.updateId, opened.lease);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_listing_restore_batch",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { ...result },
  });
  return result;
}
