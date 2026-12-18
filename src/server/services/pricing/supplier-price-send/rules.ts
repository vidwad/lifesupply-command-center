/**
 * The rules for sending one approved supplier price line to a store, and for
 * putting a sent price back. Pure: no database, no request. The send service
 * reads the store, hands what it found to these functions, and does what
 * they say.
 *
 * The owner's decisions these encode (December 17, 2026):
 *   - a listing the store already has gets its regular price and nothing else;
 *   - a listing that is on sale is skipped, not written;
 *   - a variant with its own SKU gets its own price.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";

/**
 * Every flag that must be on to send or roll back. The feature's own flag is
 * new and off by default; the other two are the module's and the platform's
 * gate for any store write. The feature's flag and the platform's are in
 * the kill-switch set.
 */
export const REQUIRED_SEND_FLAGS = [
  FEATURE_FLAGS.PRICING_INTELLIGENCE,
  FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES,
  FEATURE_FLAGS.EXTERNAL_WRITEBACKS,
] as const;

export const SEND_PERMISSION = "pricing.writeback_bigcommerce";

/** Lines one press may attempt, and the choices offered. */
// One size, ten, until the trial of a ten-line update has been run and
// anything larger has been cleared. Review found that ten lines the store
// keeps rejecting lead every press, and the stop for repeated retries then
// keeps the lines behind them from ever being reached. That cannot happen
// while no more than ten are being tried again, which holds for an update of
// ten lines; it can at any batch size for a larger update. The remedy is to
// rotate the retries by when each was last tried, which needs a column this
// change does not add. The service's own cap stays at MAX_BATCH.
export const BATCH_SIZES = [10] as const;
export const MAX_BATCH = 200;
/** A batch stops taking new lines after this long, whatever its size. */
export const BATCH_TIME_BUDGET_MS = 60_000;
/** How long a batch holds an update against a second batch. */
export const SEND_LEASE_MS = 150_000;

/**
 * How a write ended when it is not known whether the store took the price:
 * no answer, an error from the store's side, or an answer that did not
 * repeat the price. Such a line is read again before anything else, and its
 * row can be put back if the price turns out to be there.
 */
export const UNKNOWN_OUTCOME_REASONS = [
  "no_answer_from_store",
  "store_error",
  "store_did_not_confirm_price",
] as const;

/**
 * Rejections in a row after which a batch stops. One listing the store will
 * not price is that listing's problem; three running is more likely the
 * request itself, and a batch must not mark a whole list refused over it.
 */
export const MAX_CONSECUTIVE_REJECTIONS = 3;

/**
 * The note on a rollback the store rejected. The row stays eligible and is
 * tried again, but after every row that has not been rejected, so that a
 * few listings the store will not take back can never hold up the rest.
 */
export const ROLLBACK_RETRY_NOTE = "retry_after_store_rejection";

/**
 * The note on a line that has never been written and could not be read from
 * the store. Like a rejected line it waits behind every other line, so that
 * one listing the store cannot answer for does not hold up the retry of the
 * rest.
 */
export const READ_FAILED_NOTE = "read_failed";

/** The note on a line whose price the store rejected for that listing. */
export const REJECTED_NOTE = "store_rejected_price";

/**
 * Rejections in a row, among lines or rows already being tried again, after
 * which a batch stops. They do not count toward the stop above, so that a
 * few the store will never take cannot starve the rest; but a store that
 * rejects everything must not be sent a whole batch of two hundred either.
 */
export const MAX_CONSECUTIVE_RETRY_REJECTIONS = 10;

/**
 * Reasons on an attempt that was judged, from one reading of the store, not
 * to have landed. A store can apply a write after answering it with an error
 * or after our wait ran out, so that judgement can be overtaken: if the same
 * price is later found on the listing, the attempt is taken to have landed
 * after all, and its old price can be put back.
 */
export const JUDGED_NOT_LANDED_REASONS = ["did_not_land", "not_confirmed"] as const;

/**
 * Statuses the store answers when it will not take a price for one listing.
 * Anything else that is not a success is about the request, the access or
 * the pace, or leaves the outcome unknown, and stops the batch.
 */
export const LISTING_REJECTION_STATUSES: readonly number[] = [400, 404, 409, 422];

export function parseBatchSize(raw: unknown): number {
  const size = Number(typeof raw === "string" ? raw.trim() : raw);
  return (BATCH_SIZES as readonly number[]).includes(size) ? size : BATCH_SIZES[0];
}

const cents = (value: number | null | undefined): number | null =>
  value == null || !Number.isFinite(value) ? null : Math.round(value * 100);

const positiveCents = (value: number | null | undefined): number => {
  const c = cents(value);
  return c != null && c > 0 ? c : 0;
};

const skuKey = (sku: string | null | undefined): string => (sku ?? "").trim().toLowerCase();

/** What the store shows for the listing a line points at, read just now. */
export type LiveListing = {
  sku: string | null;
  /** The regular price a shopper is charged from: the variant's own, or its product's. */
  price: number | null;
  /** A promotional price in force on the listing, from the variant or its product. */
  salePrice: number | null;
};

export type SendLine = {
  /** The SKU of the listing the draft matched. */
  matchedSku: string | null;
  /** The regular price the reviewer saw on the draft. */
  seenPrice: number | null;
  proposedPrice: number | null;
  cost: number | null;
  heavyFee: number | null;
};

export type SendReason =
  | "invalid_price"
  | "at_or_below_cost"
  | "listing_identity_unverifiable"
  | "sku_mismatch"
  | "on_sale"
  | "no_current_price"
  | "price_changed_since_review";

export type SendVerdict =
  | { action: "write" }
  | { action: "already_at_price" }
  | { action: "skip"; reason: SendReason }
  | { action: "refuse"; reason: SendReason };

export const SEND_REASON_LABELS: Record<SendReason | RollbackReason, string> = {
  invalid_price: "The proposed price is not a positive amount",
  at_or_below_cost: "The proposed price is at or below cost",
  listing_identity_unverifiable: "The store's listing could not be confirmed by SKU",
  sku_mismatch: "The store's listing has a different SKU from the one reviewed",
  on_sale: "The listing is on sale in the store, so it was left alone",
  no_current_price:
    "The listing has no regular price on record or in the store, so there would be nothing to put back",
  price_changed_since_review: "The store's price has changed since the draft was reviewed",
  no_old_price: "There is no earlier price on record to put back",
  price_changed_since_send: "The store's price has changed since it was sent",
};

/**
 * Whether a line may be written, given what the store shows now.
 *
 * Refuse means the line cannot be right; skip means the store has moved on
 * and a person should look. Neither writes anything.
 */
export function decideSend(line: SendLine, live: LiveListing): SendVerdict {
  const proposed = positiveCents(line.proposedPrice);
  if (proposed === 0) return { action: "refuse", reason: "invalid_price" };
  const landed = positiveCents(line.cost) + positiveCents(line.heavyFee);
  if (landed > 0 && proposed <= landed) return { action: "refuse", reason: "at_or_below_cost" };

  // The price must land on the listing that was reviewed. A side with no SKU
  // proves nothing, so that is refused as well.
  const recorded = skuKey(line.matchedSku);
  const found = skuKey(live.sku);
  if (!recorded || !found) return { action: "refuse", reason: "listing_identity_unverifiable" };
  if (recorded !== found) return { action: "refuse", reason: "sku_mismatch" };

  const livePrice = positiveCents(live.price);
  // Already there: an earlier attempt landed, or someone set it by hand.
  if (livePrice === proposed) return { action: "already_at_price" };
  if (positiveCents(live.salePrice) > 0) return { action: "skip", reason: "on_sale" };
  // A write must be one that can be put back. With no price reviewed, or
  // none in the store, there is no earlier price to return to, so the line
  // is left for a person to price by hand.
  if (livePrice === 0 || positiveCents(line.seenPrice) === 0) {
    return { action: "refuse", reason: "no_current_price" };
  }
  // The reviewer approved a change from one price to another. If the store no
  // longer shows the first, the approval is of something else.
  if (livePrice !== positiveCents(line.seenPrice)) {
    return { action: "skip", reason: "price_changed_since_review" };
  }
  return { action: "write" };
}

export type RollbackReason =
  | "listing_identity_unverifiable"
  | "sku_mismatch"
  | "no_old_price"
  | "price_changed_since_send";

export type RollbackVerdict =
  | { action: "write"; price: number }
  | { action: "already_restored" }
  | { action: "refuse"; reason: RollbackReason };

/**
 * Whether a sent price may be put back. Only when the store still shows the
 * price that was sent: if someone has changed it since, putting the old one
 * back would overwrite their change.
 */
export function decideRollback(
  sent: { sku: string | null; oldPrice: number | null; newPrice: number | null },
  live: LiveListing,
): RollbackVerdict {
  const recorded = skuKey(sent.sku);
  const found = skuKey(live.sku);
  if (!recorded || !found) return { action: "refuse", reason: "listing_identity_unverifiable" };
  if (recorded !== found) return { action: "refuse", reason: "sku_mismatch" };
  const old = positiveCents(sent.oldPrice);
  if (old === 0) return { action: "refuse", reason: "no_old_price" };
  const livePrice = positiveCents(live.price);
  if (livePrice === old) return { action: "already_restored" };
  if (livePrice !== positiveCents(sent.newPrice)) {
    return { action: "refuse", reason: "price_changed_since_send" };
  }
  return { action: "write", price: old / 100 };
}

/**
 * Which record holds the price for a line.
 *
 * BigCommerce reports a base variant only for a product without options, and
 * none for a product with real variants (its catalogue reference: "null for
 * complex products"). So: when the line's variant is the product's base
 * variant, the price is the product's; when the product has no base variant,
 * the price is the variant's own. A product that has a base variant other
 * than the line's variant does not match what is on record, and is refused.
 * Null also when an id on record is missing or not a number.
 */
export function resolveSendTarget(args: {
  productSourceId: string | null | undefined;
  variantSourceId: string | null | undefined;
  liveBaseVariantId: string | null;
}):
  | { scope: "product"; productId: string }
  | { scope: "variant"; productId: string; variantId: string }
  | null {
  const id = (value: string | null | undefined) =>
    value && /^\d+$/.test(value.trim()) ? value.trim() : null;
  const productId = id(args.productSourceId);
  const variantId = id(args.variantSourceId);
  if (!productId || !variantId) return null;
  if (args.liveBaseVariantId == null) return { scope: "variant", productId, variantId };
  return id(args.liveBaseVariantId) === variantId ? { scope: "product", productId } : null;
}
