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

/**
 * What a line is.
 *
 * price_update: a product on the sheet that the store lists; the line carries
 *   a proposed regular price.
 * new_product: a product on the sheet that the store does not list. Only
 *   raised when the sheet is the supplier's full catalogue.
 * not_on_list: a listing marked as this supplier's that the sheet no longer
 *   has. Only raised when the sheet is the supplier's full catalogue.
 *
 * All three move through the same statuses, so the same decisions and bulk
 * actions serve them: a line that waits is included or left out. What
 * "included" means differs by kind, and the review page says so in words:
 * change the price, add the product, archive the listing.
 */
export type ItemKind = "price_update" | "new_product" | "not_on_list";

export const ITEM_KINDS: readonly ItemKind[] = ["price_update", "new_product", "not_on_list"];

/** Why a row cannot be priced at all. */
export type BlockedReason =
  | "missing_sku"
  | "missing_cost"
  | "cost_out_of_range"
  | "unreadable_heavy_fee"
  | "unmatched_sku"
  | "ambiguous_sku"
  | "duplicate_sku";

/** Why a line waits for a person before it may be approved. */
export type ReviewReason =
  | "similar_sku"
  | "marked_for_another_supplier"
  | "cost_above_current_price"
  | "cost_changed_sharply"
  | "large_increase"
  | "large_decrease"
  | "no_current_price"
  | "sale_price_not_below_new_price"
  | "sale_price_below_cost"
  | "new_on_supplier_list"
  | "not_on_list_no_stock_or_sales"
  | "not_on_list_has_stock_or_sales";

export const REASON_LABELS: Record<BlockedReason | ReviewReason, string> = {
  missing_sku: "No SKU on the row",
  missing_cost: "No usable cost on the row",
  cost_out_of_range: "Cost is too large to be a unit cost",
  unreadable_heavy_fee: "Heavy-item fee on the row could not be read",
  unmatched_sku: "SKU not found in this store",
  ambiguous_sku: "SKU matches more than one listing in this store",
  duplicate_sku: "SKU appears more than once in the sheet",
  similar_sku:
    "Matched to a listing whose SKU is written differently in the store; confirm it is the same product",
  marked_for_another_supplier: "Listing is marked for another supplier",
  cost_above_current_price: "New cost is at or above the current selling price",
  cost_changed_sharply: "Cost moved sharply since this supplier's last list",
  large_increase: "Increase above the review threshold",
  large_decrease: "Decrease above the review threshold",
  no_current_price: "Listing has no current price to compare with",
  sale_price_not_below_new_price: "Existing sale price would not be below the new price",
  sale_price_below_cost: "Existing sale price is below the new cost",
  new_on_supplier_list: "On the supplier's list, not in this store",
  not_on_list_no_stock_or_sales: "No longer on the supplier's list: no stock, no sales in 90 days",
  not_on_list_has_stock_or_sales: "No longer on the supplier's list: has stock or recent sales",
};

/** One sheet row after the store's catalogue has been consulted. */
export type MatchedRow = {
  line: number;
  sku: string | null;
  productName: string | null;
  cost: number | null;
  /** The supplier's heavy-item fee for the line, when the sheet carries one. */
  heavyFee?: number | null;
  /** The fee cell as written, when it was not empty and could not be read. */
  heavyFeeText?: string | null;
  manufacturer?: string | null;
  category?: string | null;
  upc?: string | null;
  /** Every headed cell of the sheet line, by heading. */
  details?: (() => readonly (readonly [string, string])[]) | null;
  /** Catalogue rows in this store carrying the SKU. */
  matches: readonly CatalogueMatch[];
  /** The rows were found under another way of writing the SKU, not the SKU itself. */
  similarSku?: boolean;
  /** The cost this supplier's last approved list recorded for the SKU. */
  previousCost?: number | null;
};

export type CatalogueMatch = {
  productId: string;
  productVariantId: string;
  sku: string;
  productName: string | null;
  regularPrice: number | null;
  salePrice: number | null;
  supplierTag?: string | null;
  imageCount?: number | null;
  stockLevel?: number | null;
};

export type ProposedItem = {
  kind: ItemKind;
  line: number;
  sku: string;
  productName: string | null;
  productId: string | null;
  productVariantId: string | null;
  matchedSku: string | null;
  cost: number | null;
  heavyFee: number | null;
  previousCost: number | null;
  currentRegularPrice: number | null;
  currentSalePrice: number | null;
  proposedPrice: number | null;
  changePct: number | null;
  manufacturer: string | null;
  category: string | null;
  upc: string | null;
  /**
   * Every headed cell of the sheet line, kept only for a product the store
   * does not have. A line for a listing the store has carries a price and
   * nothing else to change: its name, description and the rest stay the
   * store's.
   */
  sheetDetails: readonly (readonly [string, string])[] | null;
  supplierTag: string | null;
  stockLevel: number | null;
  unitsSold90d: number | null;
  needsImages: boolean;
  status: ItemStatus;
  reason: BlockedReason | ReviewReason | null;
};

const skuKey = (sku: string | null): string => (sku ?? "").trim().toLowerCase();

const positive = (value: number | null | undefined): value is number =>
  value != null && Number.isFinite(value) && value > 0;

/**
 * The stored details of a sheet line as heading and value pairs, in the
 * sheet's column order. They are stored as a list of pairs, not an object:
 * the database's JSON type does not keep an object's key order. Anything
 * that is not such a list gives none.
 */
export function sheetDetailEntries(value: unknown): [string, string][] {
  if (!Array.isArray(value)) return [];
  return value.filter(
    (entry): entry is [string, string] =>
      Array.isArray(entry) &&
      entry.length === 2 &&
      typeof entry[0] === "string" &&
      typeof entry[1] === "string" &&
      entry[1] !== "",
  );
}

/**
 * What a line stores of its sheet row: the pairs for a product the store
 * does not have, and nothing for any other line. A listing the store has is
 * proposed a price and nothing else (owner rule, docs/46 §7.6.1).
 */
export function storedSheetDetails(item: {
  kind: ItemKind;
  sheetDetails: readonly (readonly [string, string])[] | null;
}): [string, string][] | null {
  if (item.kind !== "new_product" || !item.sheetDetails || item.sheetDetails.length === 0) {
    return null;
  }
  return item.sheetDetails.map(([heading, value]) => [heading, value]);
}

/**
 * The most one upload may hold of new products' details, over every store it
 * is for: so many pairs and so much text. The export pages through a draft
 * and streams it, so these do not protect the export; they bound what one
 * upload costs the web process while it is built and the small database in
 * the one transaction that stores it. A real catalogue of fifteen thousand
 * lines and eleven columns is about 170,000 pairs and three million
 * characters, if every line of it were new.
 */
export const MAX_DRAFT_DETAIL_PAIRS = 250_000;
export const MAX_DRAFT_DETAILS_CHARS = 12_000_000;

/** An upload's new products carry more details than one upload may hold. */
export class DraftDetailsLimitError extends Error {}

/** What an upload's new products have used of the two limits so far. */
export type DetailsBudget = { pairs: number; chars: number };
export const newDetailsBudget = (): DetailsBudget => ({ pairs: 0, chars: 0 });

/**
 * Counts one line's details against the upload's budget and throws the
 * moment either limit is passed. The count is kept while lines are built,
 * not taken afterwards: a sheet far over the limit must be refused before
 * its details exist, or building them is what exhausts the process.
 */
export function chargeDetails(
  budget: DetailsBudget,
  details: readonly (readonly [string, string])[],
): void {
  budget.pairs += details.length;
  for (const [heading, value] of details) budget.chars += heading.length + value.length;
  if (budget.pairs > MAX_DRAFT_DETAIL_PAIRS || budget.chars > MAX_DRAFT_DETAILS_CHARS) {
    throw new DraftDetailsLimitError(
      `The new products on this sheet carry more columns of text than one upload can hold (the limits are ${MAX_DRAFT_DETAIL_PAIRS.toLocaleString("en-CA")} filled cells and ${MAX_DRAFT_DETAILS_CHARS.toLocaleString("en-CA")} characters over all the stores chosen). Remove columns the store does not need, upload for one store at a time, or split the sheet.`,
    );
  }
}

/** The most lines, and the most details pairs, one insert statement carries. */
export const INSERT_CHUNK_LINES = 1_000;
export const INSERT_CHUNK_PAIRS = 10_000;

/**
 * Splits lines into the groups stored one statement at a time: a group
 * closes at a thousand lines or about ten thousand details pairs, whichever
 * comes first. A statement's cost follows the pairs it carries, not the
 * upload's total: measured in review, one statement of a thousand lines of
 * forty pairs took the process a hundred megabytes that a thousand lines
 * without details did not.
 */
export function insertChunks<
  T extends { kind: ItemKind; sheetDetails: readonly (readonly [string, string])[] | null },
>(items: readonly T[]): T[][] {
  const chunks: T[][] = [];
  let chunk: T[] = [];
  let pairs = 0;
  for (const item of items) {
    const own = item.kind === "new_product" ? (item.sheetDetails?.length ?? 0) : 0;
    if (
      chunk.length > 0 &&
      (chunk.length >= INSERT_CHUNK_LINES || pairs + own > INSERT_CHUNK_PAIRS)
    ) {
      chunks.push(chunk);
      chunk = [];
      pairs = 0;
    }
    chunk.push(item);
    pairs += own;
  }
  if (chunk.length > 0) chunks.push(chunk);
  return chunks;
}

/**
 * The cost the multiplier applies to: the unit cost plus the supplier's
 * heavy-item fee (owner decision, December 17, 2026). A fee that is absent,
 * zero or negative adds nothing.
 */
export function landedCost(cost: number, heavyFee: number | null | undefined): number {
  return (toCents(cost) + (positive(heavyFee) ? toCents(heavyFee) : 0)) / 100;
}

/** A listing with no photo, or one the business has marked as having none. */
export function listingNeedsImages(match: {
  imageCount?: number | null;
  supplierTag?: string | null;
}): boolean {
  if (match.imageCount === 0) return true;
  return /no\s*image/i.test(match.supplierTag ?? "");
}

/**
 * Markers the owner has said identify a supplier's listings, by the
 * supplier's code in the Command Center. Used when a full-catalogue upload
 * names the supplier and leaves the marker box empty.
 *
 * Best Buy Medical (owner, December 17, 2026): "BBM or BB or BBM01 or
 * anything like that is Best Buy Medical."
 */
export const KNOWN_SUPPLIER_MARKERS: Readonly<Record<string, readonly string[]>> = {
  BBM01: ["bbm", "bb", "best buy", "bestbuy"],
};

export function knownMarkersForSupplier(code: string | null | undefined): string[] {
  return [...(KNOWN_SUPPLIER_MARKERS[(code ?? "").trim().toUpperCase()] ?? [])];
}

/**
 * Supplier markers as typed: "BBM, BB" gives ["bbm", "bb"]. Letters, digits
 * and the few separators a marker carries; anything else is refused, so a
 * slip cannot turn into a pattern that matches every listing.
 */
export function parseSupplierMarkers(raw: unknown): string[] {
  const parts = String(raw ?? "")
    .split(/[,;\n]/)
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
  for (const part of parts) {
    if (!/^[a-z0-9][a-z0-9 ._-]{1,39}$/.test(part)) {
      throw new CostPlusInputError(
        `"${part}" is not a supplier marker. Use the marker as it appears on the listings, for example BBM01, at least two characters.`,
      );
    }
  }
  return [...new Set(parts)];
}

/**
 * Whether a listing's supplier marker is one of the given markers.
 *
 * The marker must be the whole tag, or be followed only by digits and then,
 * if anything, a separator and a note: "bbm" matches "BBM01" and
 * "BBM01-No Image", and "bb" matches "BB" and "BB2", but neither matches
 * "BBraun", and "bb" does not match "BBM01". A marker that itself ends in a
 * digit takes no further digits: "bbm01" matches "BBM01-No Image" and not
 * "BBM011". A listing that is not clearly marked is never taken for the
 * supplier's.
 */
export function tagMatchesMarkers(
  tag: string | null | undefined,
  markers: readonly string[],
): boolean {
  const value = (tag ?? "").trim().toLowerCase();
  if (!value) return false;
  return markers.some((marker) => {
    if (!value.startsWith(marker)) return false;
    const rest = value.slice(marker.length);
    return /\d$/.test(marker) ? /^([^a-z0-9].*)?$/.test(rest) : /^\d*([^a-z0-9].*)?$/.test(rest);
  });
}

export type ProposalSettings = {
  multiplier: number;
  rounding: RoundingMode;
  reviewThresholdPct: number;
  /** The sheet is the supplier's whole catalogue. */
  fullCatalogue?: boolean;
  /**
   * Markers that say a listing is this supplier's. When given, a matched
   * listing that carries some other marker is held for a person: the SKU
   * agrees, but the store says the product comes from someone else.
   */
  supplierMarkers?: readonly string[];
  /**
   * The upload's running count of new products' details, shared by every
   * store of one upload. A line past the limit throws DraftDetailsLimitError.
   */
  detailsBudget?: DetailsBudget;
};

/**
 * Turns matched rows into proposals.
 *
 * Blocked rows are kept with their reason: a list that silently drops what it
 * could not price cannot be told apart from a supplier who stopped carrying
 * the product. A SKU that appears twice is blocked on every occurrence, not
 * only the later ones, because two rows for one listing usually carry two
 * costs and nothing here can say which is right.
 *
 * When the sheet is the supplier's full catalogue, a line the store does not
 * list is a new-product candidate waiting for a decision, not a blocked line.
 */
export function proposeItems(
  rows: readonly MatchedRow[],
  settings: ProposalSettings,
): ProposedItem[] {
  const occurrences = new Map<string, number>();
  for (const row of rows) {
    const key = skuKey(row.sku);
    if (key) occurrences.set(key, (occurrences.get(key) ?? 0) + 1);
  }

  return rows.map((row) => {
    const key = skuKey(row.sku);
    const match = row.matches.length === 1 ? row.matches[0] : null;
    const heavyFee = positive(row.heavyFee) ? row.heavyFee : null;
    const base: ProposedItem = {
      kind: "price_update",
      line: row.line,
      sku: (row.sku ?? "").trim(),
      productName: match?.productName ?? row.productName,
      productId: match?.productId ?? null,
      productVariantId: match?.productVariantId ?? null,
      matchedSku: match?.sku ?? null,
      cost: positive(row.cost) ? row.cost : null,
      heavyFee,
      previousCost: positive(row.previousCost) ? row.previousCost : null,
      currentRegularPrice: match?.regularPrice ?? null,
      currentSalePrice: match?.salePrice ?? null,
      proposedPrice: null,
      changePct: null,
      manufacturer: row.manufacturer?.trim() || null,
      category: row.category?.trim() || null,
      upc: row.upc?.trim() || null,
      sheetDetails: null,
      supplierTag: match?.supplierTag?.trim() || null,
      stockLevel: match?.stockLevel ?? null,
      unitsSold90d: null,
      needsImages: match ? listingNeedsImages(match) : false,
      status: "blocked",
      reason: null,
    };

    if (!key) return { ...base, reason: "missing_sku" };
    if ((occurrences.get(key) ?? 0) > 1) return { ...base, reason: "duplicate_sku" };
    if (!positive(row.cost)) return { ...base, reason: "missing_cost" };
    if (row.cost > MAX_COST || (heavyFee ?? 0) > MAX_COST) {
      return { ...base, cost: null, heavyFee: null, reason: "cost_out_of_range" };
    }
    // A fee that is written but cannot be read is not "no fee": pricing the
    // line without it would go against the owner's decision, silently.
    if ((row.heavyFeeText ?? "").trim()) return { ...base, reason: "unreadable_heavy_fee" };
    if (row.matches.length > 1) return { ...base, reason: "ambiguous_sku" };

    const landed = landedCost(row.cost, heavyFee);
    const proposed = costPlusPrice(landed, settings.multiplier, settings.rounding);
    if (proposed == null) return { ...base, reason: "missing_cost" };

    if (row.matches.length === 0) {
      if (!settings.fullCatalogue) return { ...base, reason: "unmatched_sku" };
      // Built here, for this line only: see SheetRow.details.
      const details = row.details?.() ?? [];
      if (settings.detailsBudget) chargeDetails(settings.detailsBudget, details);
      return {
        ...base,
        kind: "new_product",
        sheetDetails: details.length > 0 ? details : null,
        proposedPrice: proposed,
        status: "needs_review",
        reason: "new_on_supplier_list",
      };
    }

    const current = positive(base.currentRegularPrice) ? base.currentRegularPrice : null;
    const change = changePct(current, proposed);
    const priced = { ...base, proposedPrice: proposed, changePct: change };
    const held = (reason: ReviewReason): ProposedItem => ({
      ...priced,
      status: "needs_review",
      reason,
    });

    // Found under another way of writing the SKU ("3M 1527-0" on the sheet,
    // "A3M 1527-0" in the store): a person confirms it is the same product
    // before its price is part of an approval.
    if (row.similarSku) return held("similar_sku");
    if (current == null) return held("no_current_price");
    if (toCents(current) === toCents(proposed)) {
      return { ...priced, status: "unchanged", reason: null };
    }
    const markers = settings.supplierMarkers ?? [];
    if (
      markers.length > 0 &&
      (base.supplierTag ?? "").trim() &&
      !tagMatchesMarkers(base.supplierTag, markers)
    ) {
      return held("marked_for_another_supplier");
    }
    // The clearest sign that the sheet's unit is not the listing's: a case
    // cost against a listing sold by the box.
    if (toCents(landed) >= toCents(current)) return held("cost_above_current_price");
    if (base.previousCost != null) {
      const moved = Math.abs((row.cost - base.previousCost) / base.previousCost) * 100;
      if (moved > settings.reviewThresholdPct) return held("cost_changed_sharply");
    }
    if (positive(base.currentSalePrice) && toCents(base.currentSalePrice) >= toCents(proposed)) {
      return held("sale_price_not_below_new_price");
    }
    if (positive(base.currentSalePrice) && toCents(base.currentSalePrice) < toCents(landed)) {
      // The regular price is not what the customer pays while a sale price
      // stands, and this one is now under cost.
      return held("sale_price_below_cost");
    }
    if (change != null && change > settings.reviewThresholdPct) return held("large_increase");
    if (change != null && change < -settings.reviewThresholdPct) return held("large_decrease");
    return { ...priced, status: "ready", reason: null };
  });
}

/** A listing in the store, for the "no longer on the list" check. */
export type StoreListing = CatalogueMatch & { unitsSold90d?: number | null };

/**
 * The supplier's listings that the sheet no longer has.
 *
 * Only listings clearly marked as this supplier's are considered (owner
 * decision, December 17, 2026): a listing marked for another supplier, or not
 * marked at all, is disregarded, because its absence from this supplier's
 * catalogue says nothing about whether it can still be bought.
 *
 * Every such listing waits for a person. The reason carries the
 * recommendation: nothing in stock and nothing sold in ninety days suggests
 * archiving; stock on hand or recent sales suggests keeping it until that is
 * dealt with. Nothing is archived by being listed here.
 */
export function listingsMissingFromSheet(
  listings: readonly StoreListing[],
  sheetSkus: ReadonlySet<string>,
  markers: readonly string[],
): ProposedItem[] {
  const missing: ProposedItem[] = [];
  for (const listing of listings) {
    if (!tagMatchesMarkers(listing.supplierTag, markers)) continue;
    const key = skuKey(listing.sku);
    if (!key || sheetSkus.has(key)) continue;
    const stock = listing.stockLevel ?? 0;
    const sold = listing.unitsSold90d ?? 0;
    missing.push({
      kind: "not_on_list",
      line: 0,
      sku: listing.sku.trim(),
      productName: listing.productName,
      productId: listing.productId,
      productVariantId: listing.productVariantId,
      matchedSku: listing.sku,
      cost: null,
      heavyFee: null,
      previousCost: null,
      currentRegularPrice: listing.regularPrice,
      currentSalePrice: listing.salePrice,
      proposedPrice: null,
      changePct: null,
      manufacturer: null,
      category: null,
      upc: null,
      sheetDetails: null,
      supplierTag: listing.supplierTag?.trim() || null,
      stockLevel: listing.stockLevel ?? null,
      unitsSold90d: sold,
      needsImages: false,
      status: "needs_review",
      reason:
        stock > 0 || sold > 0 ? "not_on_list_has_stock_or_sales" : "not_on_list_no_stock_or_sales",
    });
  }
  return missing.sort((a, b) => a.sku.localeCompare(b.sku));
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
  newProducts: number;
  notOnList: number;
  needsImages: number;
  byReason: Partial<Record<BlockedReason | ReviewReason, number>>;
};

export function summariseProposal(
  items: readonly Pick<ProposedItem, "status" | "reason" | "changePct" | "kind" | "needsImages">[],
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
    newProducts: 0,
    notOnList: 0,
    needsImages: 0,
    byReason: {},
  };
  for (const item of items) {
    if (item.status === "ready") summary.ready += 1;
    else if (item.status === "needs_review") summary.needsReview += 1;
    else if (item.status === "unchanged") summary.unchanged += 1;
    else if (item.status === "blocked") summary.blocked += 1;
    else summary.excluded += 1;
    if (item.kind === "new_product") summary.newProducts += 1;
    if (item.kind === "not_on_list") summary.notOnList += 1;
    if (item.needsImages) summary.needsImages += 1;
    if (
      item.kind === "price_update" &&
      (item.status === "ready" || item.status === "needs_review")
    ) {
      if ((item.changePct ?? 0) > 0) summary.increases += 1;
      else if ((item.changePct ?? 0) < 0) summary.decreases += 1;
    }
    if (item.reason && item.status !== "excluded") {
      summary.byReason[item.reason] = (summary.byReason[item.reason] ?? 0) + 1;
    }
  }
  return summary;
}
