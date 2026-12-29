/**
 * The rules for hiding a listing a supplier no longer lists, and for putting
 * it back. Pure: no database, no request. The archive service reads the
 * store, hands what it found to these functions, and does what they say.
 *
 * The owner's decision these encode (December 17, 2026): a listing the
 * supplier no longer lists, once a person has marked it "to archive" and the
 * update is approved, is hidden from shoppers and made not purchasable. The
 * record is kept: nothing is deleted, and its address does not change.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { ARCHIVED_STATE, isListingAvailability, type ListingState } from "@/lib/listing-state";

/**
 * Every flag that must be on to hide or put back. The feature's own flag is
 * new and off by default; the other two are the module's and the platform's
 * gate for any store write. The feature's flag and the platform's are in the
 * kill-switch set. It is a different switch from the one for sending prices:
 * turning that on hides nothing.
 */
export const REQUIRED_ARCHIVE_FLAGS = [
  FEATURE_FLAGS.PRICING_INTELLIGENCE,
  FEATURE_FLAGS.PRICING_SUPPLIER_LISTING_ARCHIVE,
  FEATURE_FLAGS.EXTERNAL_WRITEBACKS,
] as const;

export const ARCHIVE_PERMISSION = "pricing.writeback_bigcommerce";

/**
 * Listings one press may attempt, and the choices offered. Up to 500 by the
 * owner's instruction of December 28, 2026, as for creating new products.
 */
export const ARCHIVE_BATCH_SIZES = [10, 50, 200, 500] as const;
export const MAX_ARCHIVE_BATCH = 500;
/**
 * A batch stops taking new listings after this long, whatever its size. A
 * listing is a read and then a request, so five hundred need several
 * minutes; a batch that runs out of time stops cleanly and the next press
 * carries on.
 */
export const ARCHIVE_TIME_BUDGET_MS = 12 * 60_000;

/** Answers that mean the store refused this listing and changed nothing. */
export const ARCHIVE_REJECTION_STATUSES: readonly number[] = [400, 404, 409, 422];
/** Rejections, or failed reads, in a row after which a batch stops. */
export const MAX_CONSECUTIVE_ARCHIVE_FAILURES = 3;

/** On an attempt: the write went out and it is not known whether it landed. */
export const ARCHIVE_UNKNOWN_REASON = "outcome_not_known";
/** On an attempt read again and found not to have landed. */
export const ARCHIVE_NOT_LANDED_REASON = "did_not_land";
/**
 * How long after an attempt was judged not to have landed a listing found
 * hidden is still taken to be that attempt landing late. A late write and a
 * person hiding the listing by hand cannot be told apart, so the window is
 * kept short: past it, a hidden listing is someone else's and is left alone.
 */
export const ARCHIVE_LATE_CLAIM_MS = 60 * 60 * 1000;
/** On a put-back the store rejected: tried again, behind the others. */
export const RESTORE_RETRY_NOTE = "retry_after_store_rejection";

export type LiveListingState = {
  sku: string | null;
  isVisible: boolean | null;
  availability: string | null;
};

const sameSku = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

export const isArchived = (live: { isVisible: boolean | null; availability: string | null }) =>
  live.isVisible === ARCHIVED_STATE.isVisible && live.availability === ARCHIVED_STATE.availability;

export type ArchiveDecision =
  | { action: "write"; old: ListingState }
  | { action: "already_hidden" }
  | { action: "refuse"; reason: "sku_differs" | "state_not_stated" };

/**
 * What to do with one listing, given what the store shows now. The SKU must
 * be the one a person reviewed: a store id that now belongs to another
 * product is never hidden on the strength of an old decision.
 */
export function decideArchive(args: {
  reviewedSku: string;
  live: LiveListingState;
}): ArchiveDecision {
  if (!sameSku(args.reviewedSku, args.live.sku)) return { action: "refuse", reason: "sku_differs" };
  if (args.live.isVisible == null || !isListingAvailability(args.live.availability)) {
    return { action: "refuse", reason: "state_not_stated" };
  }
  if (isArchived(args.live)) return { action: "already_hidden" };
  return {
    action: "write",
    old: { isVisible: args.live.isVisible, availability: args.live.availability },
  };
}

export type RestoreDecision =
  | { action: "write"; state: ListingState }
  | { action: "already_back" }
  | { action: "refuse"; reason: "sku_differs" | "state_not_stated" | "changed_since_hidden" };

/**
 * Whether a hidden listing may be put back as it was. Only while the store
 * still shows it exactly as this feature left it: if someone has changed its
 * visibility or purchasability since, that later decision stands.
 */
export function decideRestore(args: {
  sku: string;
  old: { isVisible: boolean; availability: string };
  live: LiveListingState;
}): RestoreDecision {
  if (!sameSku(args.sku, args.live.sku)) return { action: "refuse", reason: "sku_differs" };
  if (args.live.isVisible == null || !isListingAvailability(args.live.availability)) {
    return { action: "refuse", reason: "state_not_stated" };
  }
  if (!isListingAvailability(args.old.availability)) {
    return { action: "refuse", reason: "state_not_stated" };
  }
  if (
    args.live.isVisible === args.old.isVisible &&
    args.live.availability === args.old.availability
  ) {
    return { action: "already_back" };
  }
  if (!isArchived(args.live)) return { action: "refuse", reason: "changed_since_hidden" };
  return {
    action: "write",
    state: { isVisible: args.old.isVisible, availability: args.old.availability },
  };
}

export const ARCHIVE_NOTE_LABELS: Record<string, string> = {
  sku_differs: "The store's SKU for this listing is not the one that was reviewed",
  on_sheet_under_similar_sku:
    "The supplier's sheet has this product under a SKU written differently; it is still listed, and was not hidden",
  state_not_stated: "The store did not say whether the listing is shown or can be bought",
  one_option_of_a_product: "One option of a product with several: not hidden; left for a person",
  listing_not_on_record: "No store id on record for this listing, or it was retired here",
  listing_not_found_in_store: "The store no longer has this listing",
  already_hidden: "Already hidden and not purchasable before this update touched it",
  read_failed: "The store could not be read for this listing",
  store_rejected: "The store rejected the change for this listing",
  store_busy: "The store asked for fewer requests",
  [ARCHIVE_UNKNOWN_REASON]: "The store did not answer clearly; the listing is read again next time",
  [ARCHIVE_NOT_LANDED_REASON]: "An earlier attempt was read again and had not taken effect",
  changed_since_hidden: "Changed in the store since it was hidden; left as it is",
  listing_gone: "The store no longer has this listing",
  [RESTORE_RETRY_NOTE]: "The store rejected putting it back; it is tried again after the others",
};
