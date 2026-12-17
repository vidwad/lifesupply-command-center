/**
 * Supplier price update: the cost-plus arithmetic and the review rules.
 *
 * Pure: no Prisma, no I/O. A supplier sends a sheet of cost prices; the store's
 * regular price becomes cost times a multiplier the operator sets per store.
 * Everything that decides what a row proposes, and whether it may go forward
 * without a person looking at it, lives here so it can be tested exhaustively.
 *
 * Nothing in this module, or in this stage, changes a price anywhere. It
 * produces a proposal for review.
 */

export type RoundingMode = "cent" | "ending_99" | "ending_95";

export const ROUNDING_MODES: readonly RoundingMode[] = ["cent", "ending_99", "ending_95"];

export const ROUNDING_LABELS: Record<RoundingMode, string> = {
  cent: "Exact, to the cent",
  ending_99: "Up to the next .99",
  ending_95: "Up to the next .95",
};

/** A multiplier below this would sell at or under cost. */
export const MIN_MULTIPLIER = 1.01;
/** Anything above this is far more likely a typing slip (160 for 1.60) than a markup. */
export const MAX_MULTIPLIER = 10;

/** Percent change, either way, past which a row waits for a person. */
export const DEFAULT_REVIEW_THRESHOLD_PCT = 25;
export const MAX_REVIEW_THRESHOLD_PCT = 95;

/**
 * A unit cost above this is not a cost: it is a barcode or a part number read
 * from the wrong column. The line is blocked rather than priced.
 */
export const MAX_COST = 100_000;

/** The widest percent change stored; anything beyond is recorded as this. */
export const MAX_CHANGE_PCT = 999_999.99;

export class CostPlusInputError extends Error {}

/**
 * Reads a multiplier as typed. "160%" and "160" mean 1.60; "1.6" means 1.60.
 * A bare number between 10 and 100 is refused, because it could be either a
 * percent under 100, which would price below cost, or a slip.
 */
export function parseMultiplier(raw: unknown): number {
  const text = String(raw ?? "").trim();
  if (!text) throw new CostPlusInputError("Enter a multiplier, for example 1.60 or 160%.");
  const percent = text.endsWith("%");
  const digits = text.replace(/%$/, "").trim();
  // Plain digits only: Number() would also take "0x2" and "2e0".
  const value = /^\d+(\.\d+)?$/.test(digits) ? Number(digits) : Number.NaN;
  if (!Number.isFinite(value) || value <= 0) {
    throw new CostPlusInputError(`"${text}" is not a multiplier. Use 1.60 or 160%.`);
  }
  const multiplier = percent || value >= 100 ? value / 100 : value;
  if (!percent && value > MAX_MULTIPLIER && value < 100) {
    throw new CostPlusInputError(
      `"${text}" is ambiguous. Write it as a multiplier (1.60) or a percent of cost (160%).`,
    );
  }
  if (multiplier < MIN_MULTIPLIER) {
    throw new CostPlusInputError(
      `A multiplier of ${multiplier.toFixed(3)} would price at or below cost. The lowest accepted is ${MIN_MULTIPLIER.toFixed(2)}.`,
    );
  }
  if (multiplier > MAX_MULTIPLIER) {
    throw new CostPlusInputError(
      `A multiplier of ${multiplier.toFixed(2)} is above the limit of ${MAX_MULTIPLIER}.`,
    );
  }
  // Stored to three decimals; refuse anything finer so the stored value is the typed one.
  const thousandths = Math.round(multiplier * 1000);
  if (Math.abs(multiplier * 1000 - thousandths) > 1e-6) {
    throw new CostPlusInputError("Use at most three decimal places, for example 1.555.");
  }
  return thousandths / 1000;
}

export function parseRoundingMode(raw: unknown): RoundingMode {
  if (typeof raw === "string" && (ROUNDING_MODES as readonly string[]).includes(raw)) {
    return raw as RoundingMode;
  }
  throw new CostPlusInputError(`Rounding must be one of: ${ROUNDING_MODES.join(", ")}.`);
}

export function parseReviewThreshold(raw: unknown): number {
  const text = String(raw ?? "").trim();
  if (!text) return DEFAULT_REVIEW_THRESHOLD_PCT;
  const digits = text.replace(/%$/, "").trim();
  const value = /^\d+(\.\d+)?$/.test(digits) ? Number(digits) : Number.NaN;
  // A price cannot fall by 100% or more, so a threshold at or past that would
  // never hold a decrease, however deep.
  if (!Number.isFinite(value) || value < 1 || value > MAX_REVIEW_THRESHOLD_PCT) {
    throw new CostPlusInputError(
      `The review threshold must be between 1 and ${MAX_REVIEW_THRESHOLD_PCT} percent.`,
    );
  }
  return Math.round(value * 100) / 100;
}

const toCents = (amount: number): number => Math.round(amount * 100);

/**
 * Cost times multiplier, in whole cents, then the chosen rounding.
 *
 * Integer arithmetic throughout: 12.35 x 1.6 in floating point is
 * 19.759999999999998, and a price list is no place for that. The charm
 * roundings only ever round up, so the margin is never below the multiplier.
 */
export function costPlusPrice(
  cost: number,
  multiplier: number,
  rounding: RoundingMode,
): number | null {
  if (!Number.isFinite(cost) || cost <= 0) return null;
  if (!Number.isFinite(multiplier) || multiplier <= 0) return null;
  const costCents = toCents(cost);
  const thousandths = Math.round(multiplier * 1000);
  // Never at or below cost: at 1.01 a cost under fifty cents would otherwise
  // round back to itself.
  const cents = Math.max(Math.floor((costCents * thousandths + 500) / 1000), costCents + 1);
  if (costCents <= 0) return null;
  if (rounding === "cent") return cents / 100;
  const ending = rounding === "ending_99" ? 99 : 95;
  const dollars = Math.floor(cents / 100);
  const candidate = dollars * 100 + ending;
  return (candidate >= cents ? candidate : candidate + 100) / 100;
}

/** Signed percent change from the current price, to two decimals. */
export function changePct(current: number | null, proposed: number | null): number | null {
  if (current == null || proposed == null || current <= 0) return null;
  const change = Math.round(((proposed - current) / current) * 10000) / 100;
  // A listing at a one-cent placeholder price gives a change in the millions
  // of percent; the column is finite and the exact figure tells nobody more.
  return Math.max(-MAX_CHANGE_PCT, Math.min(MAX_CHANGE_PCT, change));
}

export type ItemStatus = "ready" | "needs_review" | "unchanged" | "blocked" | "excluded";

/** Why a row cannot be priced at all. */
export type BlockedReason =
  | "missing_sku"
  | "missing_cost"
  | "cost_out_of_range"
  | "unmatched_sku"
  | "ambiguous_sku"
  | "duplicate_sku";

/** Why a priced row waits for a person before it may be approved. */
export type ReviewReason =
  | "large_increase"
  | "large_decrease"
  | "no_current_price"
  | "sale_price_not_below_new_price"
  | "sale_price_below_cost";

export const REASON_LABELS: Record<BlockedReason | ReviewReason, string> = {
  missing_sku: "No SKU on the row",
  missing_cost: "No usable cost on the row",
  cost_out_of_range: "Cost is too large to be a unit cost",
  unmatched_sku: "SKU not found in this store",
  ambiguous_sku: "SKU matches more than one listing in this store",
  duplicate_sku: "SKU appears more than once in the sheet",
  large_increase: "Increase above the review threshold",
  large_decrease: "Decrease above the review threshold",
  no_current_price: "Listing has no current price to compare with",
  sale_price_not_below_new_price: "Existing sale price would not be below the new price",
  sale_price_below_cost: "Existing sale price is below the new cost",
};

/** One sheet row after the store's catalogue has been consulted. */
export type MatchedRow = {
  line: number;
  sku: string | null;
  productName: string | null;
  cost: number | null;
  /** Catalogue rows in this store carrying the SKU. */
  matches: readonly CatalogueMatch[];
};

export type CatalogueMatch = {
  productId: string;
  productVariantId: string;
  sku: string;
  productName: string | null;
  regularPrice: number | null;
  salePrice: number | null;
};

export type ProposedItem = {
  line: number;
  sku: string;
  productName: string | null;
  productId: string | null;
  productVariantId: string | null;
  matchedSku: string | null;
  cost: number | null;
  currentRegularPrice: number | null;
  currentSalePrice: number | null;
  proposedPrice: number | null;
  changePct: number | null;
  status: ItemStatus;
  reason: BlockedReason | ReviewReason | null;
};

const skuKey = (sku: string | null): string => (sku ?? "").trim().toLowerCase();

const positive = (value: number | null): value is number =>
  value != null && Number.isFinite(value) && value > 0;

/**
 * Turns matched rows into proposals.
 *
 * Blocked rows are kept with their reason: a list that silently drops what it
 * could not price cannot be told apart from a supplier who stopped carrying
 * the product. A SKU that appears twice is blocked on every occurrence, not
 * only the later ones, because two rows for one listing usually carry two
 * costs and nothing here can say which is right.
 */
export function proposeItems(
  rows: readonly MatchedRow[],
  settings: { multiplier: number; rounding: RoundingMode; reviewThresholdPct: number },
): ProposedItem[] {
  const occurrences = new Map<string, number>();
  for (const row of rows) {
    const key = skuKey(row.sku);
    if (key) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }

  return rows.map((row) => {
    const key = skuKey(row.sku);
    const match = row.matches.length === 1 ? row.matches[0] : null;
    const base: ProposedItem = {
      line: row.line,
      sku: (row.sku ?? "").trim(),
      productName: match?.productName ?? row.productName,
      productId: match?.productId ?? null,
      productVariantId: match?.productVariantId ?? null,
      matchedSku: match?.sku ?? null,
      cost: positive(row.cost) ? row.cost : null,
      currentRegularPrice: match?.regularPrice ?? null,
      currentSalePrice: match?.salePrice ?? null,
      proposedPrice: null,
      changePct: null,
      status: "blocked",
      reason: null,
    };

    if (!key) return { ...base, reason: "missing_sku" };
    if ((occurrences.get(key) ?? 0) > 1) return { ...base, reason: "duplicate_sku" };
    if (!positive(row.cost)) return { ...base, reason: "missing_cost" };
    if (row.cost > MAX_COST) return { ...base, cost: null, reason: "cost_out_of_range" };
    if (row.matches.length === 0) return { ...base, reason: "unmatched_sku" };
    if (row.matches.length > 1) return { ...base, reason: "ambiguous_sku" };

    const proposed = costPlusPrice(row.cost, settings.multiplier, settings.rounding);
    if (proposed == null) return { ...base, reason: "missing_cost" };

    const current = positive(base.currentRegularPrice) ? base.currentRegularPrice : null;
    const change = changePct(current, proposed);
    const priced = { ...base, proposedPrice: proposed, changePct: change };

    if (current == null) return { ...priced, status: "needs_review", reason: "no_current_price" };
    if (toCents(current) === toCents(proposed)) {
      return { ...priced, status: "unchanged", reason: null };
    }
    if (positive(base.currentSalePrice) && toCents(base.currentSalePrice) >= toCents(proposed)) {
      return { ...priced, status: "needs_review", reason: "sale_price_not_below_new_price" };
    }
    if (positive(base.currentSalePrice) && toCents(base.currentSalePrice) < toCents(row.cost)) {
      // The regular price is not what the customer pays while a sale price
      // stands, and this one is now under cost.
      return { ...priced, status: "needs_review", reason: "sale_price_below_cost" };
    }
    if (change != null && change > settings.reviewThresholdPct) {
      return { ...priced, status: "needs_review", reason: "large_increase" };
    }
    if (change != null && change < -settings.reviewThresholdPct) {
      return { ...priced, status: "needs_review", reason: "large_decrease" };
    }
    return { ...priced, status: "ready", reason: null };
  });
}

export type ProposalSummary = {
  total: number;
  ready: number;
  needsReview: number;
  unchanged: number;
  blocked: number;
  excluded: number;
  increases: number;
  decreases: number;
  byReason: Partial<Record<BlockedReason | ReviewReason, number>>;
};

export function summariseProposal(
  items: readonly Pick<ProposedItem, "status" | "reason" | "changePct">[],
): ProposalSummary {
  const summary: ProposalSummary = {
    total: items.length,
    ready: 0,
    needsReview: 0,
    unchanged: 0,
    blocked: 0,
    excluded: 0,
    increases: 0,
    decreases: 0,
    byReason: {},
  };
  for (const item of items) {
    if (item.status === "ready") summary.ready += 1;
    else if (item.status === "needs_review") summary.needsReview += 1;
    else if (item.status === "unchanged") summary.unchanged += 1;
    else if (item.status === "blocked") summary.blocked += 1;
    else summary.excluded += 1;
    if (item.status === "ready" || item.status === "needs_review") {
      if ((item.changePct ?? 0) > 0) summary.increases += 1;
      else if ((item.changePct ?? 0) < 0) summary.decreases += 1;
    }
    if (item.reason && item.status !== "excluded") {
      summary.byReason[item.reason] = (summary.byReason[item.reason] ?? 0) + 1;
    }
  }
  return summary;
}
