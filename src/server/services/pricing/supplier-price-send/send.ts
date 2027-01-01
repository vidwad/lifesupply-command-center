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
 *      update is not enough, and neither is that permission: a send also
 *      needs an approved Approval row of its own (approval.ts).
 *   3. Only an approved update (a rollback also runs on one cancelled after
 *      it was approved), only its ready price lines for listings the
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
 *      it does not expect. Before every request that changes a price it reads
 *      the switches and the update's status again, so the kill switch and a
 *      cancellation stop a batch that is already running.
 *
 * There is no scheduler and no AI in this file, and no timer: a background
 * run (run.ts) calls these same two functions and supplies its own pacing. The
 * local catalogue is not edited here: the product sync reads the new price
 * from the store like any other change.
 *
 * Read-only helpers live in send-read.ts, so a page render never loads this
 * module. Only the send actions may import it, and a test enforces that.
 */
import { mayChangeWorkOf } from "@/server/services/super-admin";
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
import { approvedSendApprovalId } from "./approval";
import {
  BATCH_TIME_BUDGET_MS,
  decideRollback,
  decideSend,
  JUDGED_NOT_LANDED_REASONS,
  LISTING_REJECTION_STATUSES,
  MAX_BATCH,
  MAX_CONSECUTIVE_REJECTIONS,
  MAX_CONSECUTIVE_RETRY_REJECTIONS,
  READ_FAILED_NOTE,
  REJECTED_NOTE,
  resolveSendTarget,
  ROLLBACK_RETRY_NOTE,
  SEND_LEASE_MS,
  SEND_PERMISSION,
  UNKNOWN_OUTCOME_REASONS,
  type LiveListing,
} from "./rules";
import { ACTIVE_RUN_STATUSES, runIsLive } from "./run-state";
import { flagsBlockingSupplierPriceSend, rollbackEligibleWhere } from "./send-read";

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
  /**
   * Awaited before each line is read from the store. A background run passes
   * a wait here so that it stays inside the store's request limits; a batch
   * pressed by hand passes nothing.
   */
  pause?: () => Promise<void>;
  /**
   * The background run this batch belongs to, if any. While a run is going
   * for an update, only that run's batches may work on it: a batch pressed
   * by hand from a page left open is refused.
   */
  runId?: string;
  /**
   * When given, a line or row that is being tried again (the store rejected
   * it, or could not be read for it) is taken only if its last try was
   * before this moment. A run passes the time it began, so it tries each
   * such line once and then ends, instead of sending the same refused price
   * over and over.
   */
  retryBefore?: Date;
};

/**
 * Why a batch ended before its lines ran out, for a caller that has to
 * decide what to do next. Null when it simply finished.
 *   time_limit: the batch's own time budget; nothing is wrong.
 *   rate_limited: the store asked us to slow down (429).
 *   lockout: a switch went off, the update was cancelled, or another batch
 *     took it over.
 *   rejections: the store rejected several prices in a row.
 *   unclear: a write's outcome is not known.
 *   store: the store could not be read or would not take a price.
 */
export type BatchStopKind =
  | "time_limit"
  | "rate_limited"
  | "lockout"
  | "rejections"
  | "unclear"
  | "store";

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
  stopKind: BatchStopKind | null;
};

const emptyResult = (): BatchResult => ({
  attempted: 0,
  written: 0,
  alreadyThere: 0,
  skipped: 0,
  refused: 0,
  failed: 0,
  stopped: null,
  stopKind: null,
});

/** The time this batch holds its update until; only the holder may release it. */
type Lease = { until: Date };

type Opened = {
  storeId: string;
  credentials: StoreCredentials;
  approvedById: string | null;
  /** The Approval row that authorises this send; null for a rollback. */
  approvalId: string | null;
  lease: Lease;
};

type BatchKind = "send" | "rollback";

/**
 * The statuses a batch may run on. A price can be put back after its update
 * was cancelled: cancelling is what a person does on seeing a batch was
 * wrong, and it must not strand the prices already sent.
 */
const ALLOWED_STATUS = {
  send: ["approved"],
  rollback: ["approved", "cancelled"],
} as const;

/**
 * The gates every batch passes, in order, and the lease that keeps a second
 * batch off the same update. A refusal is audited before it is thrown.
 */
async function openBatch(args: BatchArgs, kind: BatchKind): Promise<Opened> {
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
    select: {
      id: true,
      storeId: true,
      status: true,
      createdById: true,
      approvedById: true,
      approvedAt: true,
    },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  // A Super Admin's update is sent or put back only by a Super Admin
  // (owner decision, 2026-12-31).
  if (!(await mayChangeWorkOf(args.actorPermissions, [update.createdById, update.approvedById]))) {
    return refuse(
      "super_admin_update",
      "A Super Admin created or approved this price update, so only a Super Admin can send it or put prices back.",
    );
  }
  const allowed: readonly string[] = ALLOWED_STATUS[kind];
  // A draft cancelled before anyone approved it has sent nothing.
  if (!allowed.includes(update.status) || update.approvedAt == null) {
    return refuse(
      "not_approved",
      kind === "send"
        ? `This price update is ${update.status}. Only an approved update can be sent to a store.`
        : `This price update is ${update.status}. Prices can be put back only for an update that was approved.`,
    );
  }
  // While a background run is going for this update, the update is that
  // run's: a batch that is not one of its own is refused.
  const runs = await prisma.supplierPriceSendRun.findMany({
    where: { supplierPriceUpdateId: update.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
    select: { id: true, status: true, startedAt: true, heartbeatAt: true },
  });
  if (runs.some((run) => run.id !== args.runId && runIsLive(run))) {
    return refuse(
      "run_going",
      "A background run is working on this update. Stop it, or wait for it to finish, before sending or putting back by hand.",
    );
  }
  // A send needs its own Approval row, approved: approving the update
  // recorded a review of its lines, not a decision to change live prices.
  // Putting prices back needs none, and must never wait on one.
  const approvalId = kind === "send" ? await approvedSendApprovalId(update.id) : null;
  if (kind === "send" && approvalId == null) {
    return refuse(
      "no_send_approval",
      "Sending this update to the store has not been approved. Ask for approval on this page; it is decided on the Approvals page.",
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
  return {
    storeId: update.storeId,
    credentials: resolved.credentials,
    approvedById: update.approvedById,
    approvalId,
    lease: { until },
  };
}

/**
 * Asked before every request that changes a price: is this batch still
 * allowed to write? The flags are read again, so the kill switch stops a
 * batch that is already running, and the lease is renewed only while this
 * batch still holds it and the update is still in a status that allows the
 * write, so a cancellation or a second batch stops it too. Returns why not.
 */
async function stillAllowed(
  args: BatchArgs,
  kind: BatchKind,
  lease: Lease,
): Promise<string | null> {
  const done = kind === "send" ? "sent" : "put back";
  const off = await flagsBlockingSupplierPriceSend();
  if (off.length > 0) {
    return `Sending prices was switched off while this batch ran (${off.join(", ")}). Nothing further was ${done}.`;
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
    return `This update was ${kind === "send" ? "cancelled" : "changed"}, or another batch took it over, while this batch ran. Nothing further was ${done}.`;
  }
  lease.until = until;
  return null;
}

/** Releases the update, if this batch still holds it. */
async function closeBatch(updateId: string, lease: Lease): Promise<void> {
  await prisma.supplierPriceUpdate.updateMany({
    where: { id: updateId, sendLeaseUntil: lease.until },
    data: { sendLeaseUntil: null },
  });
}

/**
 * Closes what earlier attempts on a line left undecided, once the line has
 * been read again and the price was found not to be there: an attempt still
 * open, and one whose outcome was unknown. Called only after the caller has
 * dealt with the case where the price IS there.
 */
async function closeOpenLogs(lineId: string): Promise<void> {
  const at = new Date();
  await prisma.supplierPriceSendLog.updateMany({
    where: { supplierPriceUpdateItemId: lineId, status: "queued" },
    data: { status: "failed", reason: "not_confirmed", completedAt: at },
  });
  await prisma.supplierPriceSendLog.updateMany({
    where: {
      supplierPriceUpdateItemId: lineId,
      status: "failed",
      reason: { in: [...UNKNOWN_OUTCOME_REASONS] },
    },
    data: { reason: "did_not_land" },
  });
}

/** The store said no to this price for this listing, and nothing changed. */
function rejectedByStore(status: number | "network" | "shape"): boolean {
  return typeof status === "number" && LISTING_REJECTION_STATUSES.includes(status);
}

/** Why a write that was not confirmed ended as it did, for the record. */
function failureReason(
  outcome: { ok: true } | { ok: false; status: number | "network" | "shape" },
): string {
  if (outcome.ok) return "store_did_not_confirm_price";
  if (rejectedByStore(outcome.status)) return "store_rejected_price";
  if (outcome.status === "network") return "no_answer_from_store";
  // The store's own failure, or a request it gave up waiting on: it may or
  // may not have taken the price.
  if (typeof outcome.status === "number" && (outcome.status >= 500 || outcome.status === 408)) {
    return "store_error";
  }
  // Access, pace, or a request the store will not accept from anyone: the
  // price was not taken.
  return "write_failed";
}

/** The kind of stop a write that was not confirmed, and was not a plain rejection, amounts to. */
function writeStopKind(
  outcome: { ok: true } | { ok: false; status: number | "network" | "shape" },
  reason: string,
): BatchStopKind {
  if (!outcome.ok && outcome.status === 429) return "rate_limited";
  return (UNKNOWN_OUTCOME_REASONS as readonly string[]).includes(reason) ? "unclear" : "store";
}

const unknownOutcome = (reason: string): boolean =>
  (UNKNOWN_OUTCOME_REASONS as readonly string[]).includes(reason);

type LiveRead =
  | { ok: true; target: RegularPriceTarget; live: LiveListing }
  | { ok: false; gone: boolean; unplaced: boolean; rateLimited: boolean; message: string };

const readFailure = (failure: ListingReadFailure): LiveRead => ({
  ok: false,
  gone: failure.status === 404,
  unplaced: false,
  rateLimited: failure.status === 429,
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
    return {
      ok: false,
      gone: false,
      unplaced: true,
      rateLimited: false,
      message: "No store id on record.",
    };
  }
  const product = await readLiveProduct({ credentials: args.credentials, productId });
  if (!product.ok) return readFailure(product);

  // Where a price belongs is decided by the product's base variant. An
  // answer that leaves the field out decides nothing, so a line is not
  // placed on a guess. A rollback already knows where it wrote.
  if (!args.knownScope && !product.product.baseVariantStated) {
    return {
      ok: false,
      gone: false,
      unplaced: false,
      rateLimited: false,
      message: "BigCommerce did not say whether the product has a base variant.",
    };
  }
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
      rateLimited: false,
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
  const { storeId, credentials, approvedById, approvalId, lease } = await openBatch(args, "send");
  const result = emptyResult();
  const started = Date.now();
  try {
    const take = Math.max(1, Math.min(MAX_BATCH, Math.trunc(args.batchSize) || 1));
    const select = {
      id: true,
      sku: true,
      sendStatus: true,
      sendNote: true,
      matchedSku: true,
      costPrice: true,
      heavyFee: true,
      currentRegularPrice: true,
      proposedPrice: true,
      product: {
        select: { storeId: true, sourceSystem: true, sourceId: true, deletedAt: true },
      },
      productVariant: { select: { sourceSystem: true, sourceId: true } },
    } as const;
    const ready = {
      supplierPriceUpdateId: args.updateId,
      kind: "price_update",
      status: "ready",
    } as const;
    // First, every line whose last attempt may have reached the store: an
    // attempt left open, or one whose answer was lost. Each is read again
    // before anything new is sent, so a price that did land gets its record
    // however many other lines are waiting.
    const unsettled = await prisma.supplierPriceUpdateItem.findMany({
      where: {
        ...ready,
        OR: [
          { sendStatus: "queued" },
          { sendStatus: "failed", sendNote: { in: [...UNKNOWN_OUTCOME_REASONS] } },
        ],
      },
      orderBy: [{ uploadRow: "asc" }, { id: "asc" }],
      take,
      select,
    });
    // Then lines never tried, then those known not to have landed.
    const fresh =
      unsettled.length < take
        ? await prisma.supplierPriceUpdateItem.findMany({
            where: {
              ...ready,
              id: { notIn: unsettled.map((line) => line.id) },
              OR: [
                { sendStatus: null },
                {
                  sendStatus: "failed",
                  OR: [
                    { sendNote: null },
                    {
                      sendNote: {
                        notIn: [...UNKNOWN_OUTCOME_REASONS, REJECTED_NOTE, READ_FAILED_NOTE],
                      },
                    },
                  ],
                },
              ],
            },
            orderBy: [
              { sendStatus: { sort: "asc", nulls: "first" } },
              { uploadRow: "asc" },
              { id: "asc" },
            ],
            take: take - unsettled.length,
            select,
          })
        : [];
    // Last, and only when there is room, lines that have had a turn and got
    // nowhere for a reason of their own: the store rejected the price, or
    // could not be read for the listing. They are tried again, but never
    // ahead of a line that has not had its turn, and in rotation among
    // themselves.
    const triedBefore =
      unsettled.length + fresh.length < take
        ? await prisma.supplierPriceUpdateItem.findMany({
            where: {
              ...ready,
              sendStatus: "failed",
              sendNote: { in: [REJECTED_NOTE, READ_FAILED_NOTE] },
              ...(args.retryBefore
                ? { OR: [{ sendTriedAt: null }, { sendTriedAt: { lt: args.retryBefore } }] }
                : {}),
            },
            // Least recently tried first, so each has its turn in rotation:
            // the same few can never lead every press.
            orderBy: [
              { sendTriedAt: { sort: "asc", nulls: "first" } },
              { uploadRow: "asc" },
              { id: "asc" },
            ],
            take: take - unsettled.length - fresh.length,
            select,
          })
        : [];
    const retrying = new Set(triedBefore.map((line) => line.id));
    const lines = [...unsettled, ...fresh, ...triedBefore];
    /** Prices the store rejected one after another in this batch. */
    let rejections = 0;
    let retryRejections = 0;

    for (const line of lines) {
      if (Date.now() - started > BATCH_TIME_BUDGET_MS) {
        result.stopped = "The batch reached its time limit. Start another to continue.";
        result.stopKind = "time_limit";
        break;
      }
      await args.pause?.();
      result.attempted += 1;
      const mark = (
        sendStatus: "sent" | "skipped" | "refused" | "failed" | "queued",
        sendNote: string | null,
      ) =>
        prisma.supplierPriceUpdateItem.update({
          where: { id: line.id },
          data: {
            sendStatus,
            sendNote,
            sentAt: sendStatus === "sent" ? new Date() : null,
            // Every outcome counts as a try, for the order of later retries.
            sendTriedAt: new Date(),
          },
        });
      /**
       * The line is left for a person and nothing is written. Earlier
       * attempts on it are closed only when the store was read and the price
       * found not to be there: a line set aside without that reading (no
       * usable link to the store, or the listing gone) says nothing about
       * whether an earlier attempt landed, and its rows are left for a
       * rollback to settle from the ids they hold.
       */
      const setAside = async (
        sendStatus: "skipped" | "refused",
        sendNote: string,
        priceWasRead: boolean,
      ) => {
        if (priceWasRead) await closeOpenLogs(line.id);
        await mark(sendStatus, sendNote);
        if (sendStatus === "skipped") result.skipped += 1;
        else result.refused += 1;
      };

      const mapped =
        line.product != null &&
        line.product.deletedAt == null &&
        // A listing in another store must never receive this store's price.
        line.product.storeId === storeId &&
        line.product.sourceSystem === "bigcommerce" &&
        line.productVariant?.sourceSystem === "bigcommerce";
      if (!mapped) {
        await setAside("refused", "no_store_listing", false);
        continue;
      }

      const read = await readLine({
        credentials,
        productSourceId: line.product?.sourceId,
        variantSourceId: line.productVariant?.sourceId,
      });
      if (!read.ok) {
        if (read.gone) {
          await setAside("refused", "listing_not_found_in_store", false);
          continue;
        }
        if (read.unplaced) {
          await setAside("refused", "no_store_listing", false);
          continue;
        }
        // A line whose last attempt may have landed keeps that standing when
        // it cannot be read: it must stay first in line to be read again.
        const unsettledLine =
          line.sendStatus === "queued" ||
          (line.sendStatus === "failed" && unknownOutcome(line.sendNote ?? ""));
        // A store asking for fewer requests has said nothing about this
        // listing: the line is left as it was, not marked as tried.
        if (!unsettledLine && !read.rateLimited) await mark("failed", READ_FAILED_NOTE);
        result.failed += 1;
        result.stopped = `The store did not answer as expected (${read.message}). Nothing further was sent.`;
        result.stopKind = read.rateLimited ? "rate_limited" : "store";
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
        // An identity that could not be confirmed is not a reading of the price.
        const read_ =
          verdict.reason !== "sku_mismatch" && verdict.reason !== "listing_identity_unverifiable";
        await setAside("refused", verdict.reason, read_);
        continue;
      }
      if (verdict.action === "skip") {
        await setAside("skipped", verdict.reason, true);
        continue;
      }
      if (proposed == null) continue; // decideSend has refused this already.
      if (verdict.action === "already_at_price") {
        // An earlier attempt of ours whose outcome was unknown (left open,
        // no answer, an error on the store's side, an answer that did not
        // repeat the price) has landed: its row holds the price the store
        // had, so the line can still be put back. An attempt the store
        // rejected or refused outright did not put this price there: someone
        // else did, and that is not this update's to undo.
        const landed = await prisma.supplierPriceSendLog.findFirst({
          where: {
            supplierPriceUpdateItemId: line.id,
            newPrice: proposed,
            OR: [
              { status: "queued" },
              { status: "failed", reason: { in: [...UNKNOWN_OUTCOME_REASONS] } },
              // A store can apply a write after answering it with an error:
              // an attempt judged from one reading not to have landed, at
              // this price and from the price that was reviewed, is taken to
              // be how the price got there.
              // Only for a line with a reviewed price: with none, the
              // comparison would be with "no old price" and could match a
              // row that has none.
              ...(num(line.currentRegularPrice) != null
                ? [
                    {
                      status: "failed" as const,
                      reason: { in: [...JUDGED_NOT_LANDED_REASONS] },
                      oldPrice: num(line.currentRegularPrice),
                    },
                  ]
                : []),
            ],
          },
          orderBy: [{ createdAt: "desc" }, { id: "desc" }],
          select: { id: true },
        });
        if (landed) {
          await prisma.supplierPriceSendLog.update({
            where: { id: landed.id },
            // An attempt found to have landed can be put back, whatever an
            // earlier rollback noted against it before that was known.
            data: {
              status: "sent",
              reason: "confirmed_on_retry",
              completedAt: new Date(),
              rollbackNote: null,
            },
          });
        }
        await closeOpenLogs(line.id);
        await mark("sent", landed ? "confirmed_on_retry" : "already_at_price");
        result.alreadyThere += 1;
        continue;
      }

      // The last look before a price changes: the switches, the update's
      // status and this batch's hold on it, all read now.
      const stop = await stillAllowed(args, "send", lease);
      if (stop) {
        result.attempted -= 1;
        result.stopped = stop;
        result.stopKind = "lockout";
        break;
      }

      // One line never has two open rows.
      await closeOpenLogs(line.id);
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
      const reason = confirmed ? null : failureReason(wrote);
      await prisma.supplierPriceSendLog.update({
        where: { id: log.id },
        data: {
          status: confirmed ? "sent" : "failed",
          reason,
          responseStatus: wrote.ok ? "200" : String(wrote.status),
          responseBody: wrote.ok ? { price: wrote.priceAfter } : { message: wrote.message },
          completedAt: new Date(),
        },
      });
      if (confirmed) {
        await mark("sent", null);
        result.written += 1;
        rejections = 0;
        retryRejections = 0;
        continue;
      }
      if (reason === REJECTED_NOTE) {
        // The store said no to this price for this listing. That is about
        // the line, not the batch: the batch carries on, and the line is
        // tried again only after every other line has had its turn.
        await mark("failed", reason);
        result.refused += 1;
        // A line being tried again after an earlier rejection says nothing
        // new by being rejected again, and must not stop the others behind
        // it from having their retry: the batch's size bounds the cost.
        if (retrying.has(line.id)) {
          retryRejections += 1;
          if (retryRejections < MAX_CONSECUTIVE_RETRY_REJECTIONS) continue;
          result.stopped = `The store rejected ${retryRejections} prices in a row that it had rejected before. Nothing further was sent; those lines will be tried again.`;
          result.stopKind = "rejections";
          break;
        }
        rejections += 1;
        if (rejections < MAX_CONSECUTIVE_REJECTIONS) continue;
        // Several running is more likely the request than the listings.
        result.stopped = `The store rejected ${rejections} prices in a row (${wrote.ok ? "" : wrote.message}). That is more likely the request than the listings, so nothing further was sent. Those lines will be tried again.`;
        result.stopKind = "rejections";
        break;
      }
      await mark("failed", reason);
      result.failed += 1;
      result.stopped =
        reason && unknownOutcome(reason)
          ? `The store did not answer clearly (${wrote.ok ? "it did not confirm the price" : wrote.message}), so it is not known whether that price was taken. Nothing further was sent; the next batch reads that listing before anything new.`
          : `The store would not take a price (${wrote.ok ? "" : wrote.message}). Nothing further was sent.`;
      result.stopKind = writeStopKind(wrote, reason ?? "");
      break;
    }
  } finally {
    await closeBatch(args.updateId, lease);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_batch_sent",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { storeId, approvedById, approvalId, ...result },
  });
  logger.info({ updateId: args.updateId, ...result }, "supplier price batch sent");
  return result;
}

/**
 * Puts back the earlier price on lines this update sent: at most
 * `batchSize`, and only where the store still shows the price that was sent.
 */
export async function rollbackSupplierPriceBatch(args: BatchArgs): Promise<BatchResult> {
  const { storeId, credentials, approvedById, lease } = await openBatch(args, "rollback");
  const result = emptyResult();
  const started = Date.now();
  try {
    const take = Math.max(1, Math.min(MAX_BATCH, Math.trunc(args.batchSize) || 1));
    // Rows whose rollback the store has not rejected come first; those it
    // has are tried again after them, so they can never hold up the rest.
    const eligible = { ...rollbackEligibleWhere(args.updateId), storeId };
    const order = [{ createdAt: "asc" as const }, { id: "asc" as const }];
    const untried = await prisma.supplierPriceSendLog.findMany({
      where: { ...eligible, rollbackNote: null },
      orderBy: order,
      take,
    });
    const again =
      untried.length < take
        ? await prisma.supplierPriceSendLog.findMany({
            where: {
              ...eligible,
              rollbackNote: ROLLBACK_RETRY_NOTE,
              ...(args.retryBefore
                ? {
                    OR: [{ rollbackTriedAt: null }, { rollbackTriedAt: { lt: args.retryBefore } }],
                  }
                : {}),
            },
            // Least recently tried first: rotation, as in sending.
            orderBy: [
              { rollbackTriedAt: { sort: "asc" as const, nulls: "first" as const } },
              ...order,
            ],
            take: take - untried.length,
          })
        : [];
    const logs = [...untried, ...again];
    let rejections = 0;
    let retryRejections = 0;

    for (const log of logs) {
      if (Date.now() - started > BATCH_TIME_BUDGET_MS) {
        result.stopped = "The batch reached its time limit. Start another to continue.";
        result.stopKind = "time_limit";
        break;
      }
      await args.pause?.();
      result.attempted += 1;
      const restored = async () => {
        const at = new Date();
        await prisma.supplierPriceSendLog.update({
          where: { id: log.id },
          data: {
            status: "rolled_back",
            rolledBackAt: at,
            rolledBackById: args.actorUserId,
            rollbackNote: null,
          },
        });
        if (log.supplierPriceUpdateItemId) {
          await prisma.supplierPriceUpdateItem.updateMany({
            where: { id: log.supplierPriceUpdateItemId },
            data: { sendStatus: "rolled_back", sendNote: null },
          });
        }
      };
      const setAside = (rollbackNote: string) =>
        prisma.supplierPriceSendLog.update({
          where: { id: log.id },
          data: { rollbackNote, rollbackTriedAt: new Date() },
        });
      /** An attempt of unknown outcome turned out never to have reached the store. */
      const neverLanded = async () => {
        await prisma.supplierPriceSendLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            reason: "did_not_land",
            completedAt: new Date(),
            rollbackNote: null,
          },
        });
        if (log.supplierPriceUpdateItemId) {
          await prisma.supplierPriceUpdateItem.updateMany({
            where: { id: log.supplierPriceUpdateItemId, sendStatus: { in: ["queued", "failed"] } },
            data: { sendStatus: "failed", sendNote: "did_not_land" },
          });
        }
      };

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
        // The batch stops, since the store may be in trouble altogether; but
        // the row goes behind the others, so that if it is this listing
        // alone, the next press starts with the rows it was holding up. A
        // store asking for fewer requests has said nothing about this
        // listing, so then the row stays where it is.
        if (!read.rateLimited) await setAside(ROLLBACK_RETRY_NOTE);
        result.failed += 1;
        result.stopped = `The store did not answer as expected (${read.message}). Nothing further was put back; that line will be tried again after the others.`;
        result.stopKind = read.rateLimited ? "rate_limited" : "store";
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
        // The store shows the earlier price. For a sent row that is a
        // rollback already done; for one of unknown outcome it means the
        // price never arrived.
        if (log.status === "sent") await restored();
        else await neverLanded();
        result.alreadyThere += 1;
        continue;
      }
      const stop = await stillAllowed(args, "rollback", lease);
      if (stop) {
        result.attempted -= 1;
        result.stopped = stop;
        result.stopKind = "lockout";
        break;
      }
      if (log.status !== "sent") {
        // The store shows the price this attempt sent: it landed. That is
        // recorded before the old price goes out, so that if this request's
        // own answer is lost, the next reading (old price in the store) is
        // understood as a rollback done and not as a price that never came.
        await prisma.supplierPriceSendLog.update({
          where: { id: log.id },
          data: { status: "sent", reason: "confirmed_on_rollback", completedAt: new Date() },
        });
        log.status = "sent";
        // The line is settled with it: left as of unknown outcome, a send
        // would read the old price the rollback is about to restore and
        // write the new one again.
        if (log.supplierPriceUpdateItemId) {
          await prisma.supplierPriceUpdateItem.updateMany({
            where: { id: log.supplierPriceUpdateItemId, sendStatus: { in: ["queued", "failed"] } },
            data: { sendStatus: "sent", sendNote: "confirmed_on_rollback", sentAt: new Date() },
          });
        }
      }
      const wrote = await writeBigCommerceRegularPrice({
        credentials,
        target: read.target,
        price: verdict.price,
      });
      if (wrote.ok && sameCents(wrote.priceAfter, verdict.price)) {
        await restored();
        result.written += 1;
        rejections = 0;
        retryRejections = 0;
        continue;
      }
      result.failed += 1;
      const why = failureReason(wrote);
      if (why === REJECTED_NOTE) {
        // The row stays eligible: a price that is live in the store must
        // never lose its way back over a refusal. It goes behind the rows
        // not yet rejected.
        const wasRetry = log.rollbackNote === ROLLBACK_RETRY_NOTE;
        await setAside(ROLLBACK_RETRY_NOTE);
        // A row already being tried again does not count toward the stop: a
        // few rows the store will never take back must not starve the retry
        // of the rows behind them.
        if (wasRetry) {
          retryRejections += 1;
          if (retryRejections < MAX_CONSECUTIVE_RETRY_REJECTIONS) continue;
          result.stopped = `The store rejected ${retryRejections} prices in a row that it had rejected before. Nothing further was put back; those lines will be tried again.`;
          result.stopKind = "rejections";
          break;
        }
        rejections += 1;
        if (rejections < MAX_CONSECUTIVE_REJECTIONS) continue;
        result.stopped = `The store rejected ${rejections} prices in a row (${wrote.ok ? "" : wrote.message}). Nothing further was put back; those lines will be tried again after the others.`;
        result.stopKind = "rejections";
        break;
      }
      // The batch stops; the row goes behind the others. The next batch
      // that reaches it reads the listing again, and if the old price did
      // land it is marked put back then. A store asking for fewer requests
      // has said nothing about this listing: the row keeps its place, so
      // that a run comes back to it instead of ending with it not put back.
      if (!(!wrote.ok && wrote.status === 429)) await setAside(ROLLBACK_RETRY_NOTE);
      result.stopped = unknownOutcome(why)
        ? `The store did not answer clearly (${wrote.ok ? "it did not confirm the price" : wrote.message}), so it is not known whether that price was put back. Nothing further was put back; the next batch reads that listing again.`
        : `The store would not take a price (${wrote.ok ? "" : wrote.message}). Nothing further was put back.`;
      result.stopKind = writeStopKind(wrote, why);
      break;
    }
  } finally {
    await closeBatch(args.updateId, lease);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_batch_rolled_back",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { storeId, approvedById, ...result },
  });
  logger.info({ updateId: args.updateId, ...result }, "supplier price batch rolled back");
  return result;
}
