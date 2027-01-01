/**
 * Product Intelligence, phase 1: the pure part (product owner, 2026-12-30).
 *
 * Every product sold in the store over the last year gets its figures for
 * the period and the one before it, a cost with its source, and the
 * commercial classifications its evidence supports. A product may carry
 * several. The rules are plain thresholds, written once here and shown on the
 * page, rather than one opaque score.
 *
 * Unknown is never zero: a product with no known cost has no margin and no
 * gross profit, and is classified "cost unknown"; it is left out of every
 * margin figure, and the page says how much revenue that leaves out.
 */

export const PERIODS = [
  { key: "30d", label: "Last 30 days", days: 30 },
  { key: "90d", label: "Last 90 days", days: 90 },
  { key: "180d", label: "Last 180 days", days: 180 },
  { key: "365d", label: "Last 365 days", days: 365 },
] as const;
export type PeriodKey = (typeof PERIODS)[number]["key"];
export const DEFAULT_PERIOD: PeriodKey = "90d";

export function parsePeriod(value: string | undefined): (typeof PERIODS)[number] {
  return PERIODS.find((p) => p.key === value) ?? PERIODS.find((p) => p.key === DEFAULT_PERIOD)!;
}

/** Where a product's unit cost came from. */
export type CostSource = "store" | "supplier_sheet" | "unknown";

export type ProductFacts = {
  productId: string;
  name: string;
  sku: string | null;
  categoryName: string | null;
  removed: boolean;
  imageCount: number;
  descriptionLength: number;
  /** The store's current regular price (lowest variant); null when none. */
  price: number | null;
  /** The store's own cost, when every variant with a price has one and they agree. */
  storeCost: number | null;
  /**
   * Every priced variant has a store cost but they differ (a unit and a case,
   * say). The product then has no one unit cost, and a supplier sheet line,
   * which may be one pack size's, is not used in its place.
   */
  storeCostsDisagree: boolean;
  /**
   * The supplier sheet's cost for it, heavy-item fee included: from an
   * approved update in preference to a draft, and only when every usable
   * line for the product in that update agrees.
   */
  sheetCost: number | null;
  /** That sheet's cost before the heavy-item fee, to compare with the previous one. */
  sheetRawCost: number | null;
  /** The cost the supplier's previous approved sheet recorded (no fee), for a rise. */
  previousSheetCost: number | null;
  /** The sheet the cost came from is approved; false for a draft. */
  sheetApproved: boolean;
  /** Studio content has reached this listing. */
  studioPublished: boolean;
  /** The listing's live Product Studio project, if it has one (phase 2). */
  studioProjectId: string | null;
  studioStatus: string | null;
  /**
   * The median asking price other sellers showed in that project's research,
   * in CAD (the stores' currency; US-dollar prices converted with the latest
   * Bank of Canada rate, 2026-12-31), and how many prices it is from.
   */
  marketMedian: number | null;
  marketObservations: number;
  /** The store's supplier marker (Bin Picking Number), e.g. BBM01. */
  supplierTag: string | null;
};

export type SalesFigures = {
  revenue: number;
  units: number;
  priorRevenue: number;
  priorUnits: number;
  yearRevenue: number;
  yearUnits: number;
  customers: number;
  /** Customers who bought it in two or more orders over the last year. */
  repeatCustomers: number;
  /** Distinct customers who bought it over the last year. */
  yearCustomers: number;
  lastSoldAt: Date | null;
};

export const CLASSIFICATIONS = {
  growth: {
    label: "Growth opportunity",
    action: "Give it more exposure",
    rule: "Revenue up 20% or more on the period before, with at least 5 units sold, and a margin at or above target (or no cost yet to judge it by).",
  },
  core: {
    label: "Core performer",
    action: "Keep it available and competitive",
    rule: "In the top 10% of the store's products by revenue this period, and not down 30% or more.",
  },
  emerging: {
    label: "Emerging",
    action: "Research and test",
    rule: "At least 3 units this period after none in the period before.",
  },
  declining: {
    label: "Declining",
    action: "Find out why: price, listing or availability",
    rule: "Still selling, with revenue down 30% or more on the period before, which had at least $200.",
  },
  margin_risk: {
    label: "Margin risk",
    action: "Review the price or the supplier",
    rule: "A known margin below target, or the supplier's latest cost up 5% or more on its previous one.",
  },
  listing_gap: {
    label: "Listing gap",
    action: "Improve the listing in Product Studio",
    rule: "Sold this period, fewer than 2 store photos or a description under 300 characters, and no Studio content published to it.",
  },
  above_market: {
    label: "Above market",
    action: "Compare with the sellers in its Studio research",
    rule: "Store price 25% or more above the median new-condition asking price, in CAD (US-dollar prices converted at the Bank of Canada rate), of at least 3 sellers in its Product Studio research; only for a product whose priced variants share one price.",
  },
  room_to_raise: {
    label: "Room to raise",
    action: "Test a higher price",
    rule: "Store price 25% or more below that median, with a margin at or above target where the cost is known.",
  },
  repeat_purchase: {
    label: "Repeat purchase",
    action: "Consider a replenishment reminder",
    rule: "At least 3 registered customers bought it in two or more orders over the last year, a quarter or more of its registered buyers (guest orders cannot be told apart).",
  },
  lapsed: {
    label: "Lapsed",
    action: "Consider reactivation or retirement",
    rule: "Sold in the last year, but not this period.",
  },
  cost_unknown: {
    label: "Cost unknown",
    action: "Find its cost before judging its margin",
    rule: "Sold this period with neither a store cost nor a supplier sheet cost, or with store variants at different costs (a unit and a case, say), which have no one unit cost.",
  },
} as const;
export type Classification = keyof typeof CLASSIFICATIONS;
export const CLASSIFICATION_KEYS = Object.keys(CLASSIFICATIONS) as Classification[];

export function parseClassification(value: string | undefined): Classification | undefined {
  return value != null && Object.hasOwn(CLASSIFICATIONS, value)
    ? (value as Classification)
    : undefined;
}

/** Thresholds the rules above state, in one place. */
export const RULES = {
  growthPct: 0.2,
  growthMinUnits: 5,
  coreTopShare: 0.1,
  declinePct: -0.3,
  declineMinPriorRevenue: 200,
  emergingMinUnits: 3,
  costRisePct: 0.05,
  minImages: 2,
  minDescriptionChars: 300,
  marketGap: 0.25,
  marketMinObservations: 3,
  repeatMinCustomers: 3,
  repeatMinShare: 0.25,
} as const;

/** The margin a product is judged against when no pricing rule sets one. */
export const DEFAULT_TARGET_MARGIN = 0.3;

export type ProductRow = {
  productId: string;
  name: string;
  sku: string | null;
  categoryName: string | null;
  revenue: number;
  units: number;
  priorRevenue: number;
  /** Revenue change on the period before; null when there was none before. */
  growth: number | null;
  averagePrice: number | null;
  customers: number;
  unitCost: number | null;
  costSource: CostSource;
  /** The supplier sheet cost came from a draft update, not an approved one. */
  costFromDraft: boolean;
  grossProfit: number | null;
  margin: number | null;
  costRise: number | null;
  classifications: Classification[];
  /** The first classification's action, the most pressing one. */
  action: string | null;
  lastSoldAt: Date | null;
  studioPublished: boolean;
  studioProjectId: string | null;
  studioStatus: string | null;
  price: number | null;
  marketMedian: number | null;
  /** Store price against the market median; null when not comparable. */
  priceVsMarket: number | null;
  repeatCustomers: number;
  supplierTag: string | null;
};

/** Order in which a product's classifications are listed, and its action chosen. */
const PRIORITY: Classification[] = [
  "margin_risk",
  "declining",
  "listing_gap",
  "above_market",
  "growth",
  "room_to_raise",
  "repeat_purchase",
  "cost_unknown",
  "emerging",
  "core",
  "lapsed",
];

/** Every priced variant costed in the store, at more than one cost. */
export function variantCostsDisagree(variants: {
  pricedVariants: number;
  costedVariants: number;
  minCost: number | null;
  maxCost: number | null;
}): boolean {
  return (
    variants.pricedVariants > 0 &&
    variants.costedVariants === variants.pricedVariants &&
    variants.minCost != null &&
    variants.maxCost != null &&
    variants.minCost !== variants.maxCost
  );
}

/**
 * The store's own cost for a product: only when every priced variant carries
 * one and they agree (PI-01, December 30, 2026). Variants at different costs
 * (a single unit and a case, say) have no one unit cost, and an average of
 * them multiplied by the units sold is not a cost of goods; such a product's
 * store cost is unknown.
 */
export function storeCostOf(variants: {
  pricedVariants: number;
  costedVariants: number;
  minCost: number | null;
  maxCost: number | null;
}): number | null {
  if (variants.pricedVariants <= 0 || variants.costedVariants !== variants.pricedVariants) {
    return null;
  }
  if (variants.minCost == null || variants.maxCost == null || variants.minCost <= 0) return null;
  return variants.minCost === variants.maxCost ? variants.minCost : null;
}

export function unitCostOf(
  facts: Pick<ProductFacts, "storeCost" | "sheetCost"> & { storeCostsDisagree?: boolean },
): {
  unitCost: number | null;
  costSource: CostSource;
} {
  // Variants at different store costs: no one unit cost, and no sheet line
  // standing in for all of them.
  if (facts.storeCostsDisagree) return { unitCost: null, costSource: "unknown" };
  if (facts.storeCost != null && facts.storeCost > 0) {
    return { unitCost: facts.storeCost, costSource: "store" };
  }
  if (facts.sheetCost != null && facts.sheetCost > 0) {
    return { unitCost: facts.sheetCost, costSource: "supplier_sheet" };
  }
  return { unitCost: null, costSource: "unknown" };
}

export function classifyProduct(args: {
  facts: ProductFacts;
  sales: SalesFigures;
  /** Revenue at the top-10% boundary of the store's sellers this period. */
  coreThreshold: number;
  targetMargin: number;
}): ProductRow {
  const { facts, sales } = args;
  const { unitCost, costSource } = unitCostOf(facts);
  const grossProfit =
    unitCost != null && sales.units > 0 ? sales.revenue - unitCost * sales.units : null;
  const margin = grossProfit != null && sales.revenue > 0 ? grossProfit / sales.revenue : null;
  const growth =
    sales.priorRevenue > 0 ? (sales.revenue - sales.priorRevenue) / sales.priorRevenue : null;
  // Like for like: the sheet's cost before the heavy-item fee against the
  // previous sheet's, which never includes it.
  const costRise =
    facts.sheetRawCost != null && facts.previousSheetCost != null && facts.previousSheetCost > 0
      ? (facts.sheetRawCost - facts.previousSheetCost) / facts.previousSheetCost
      : null;

  const found = new Set<Classification>();
  const sold = sales.units > 0;
  if (
    sold &&
    growth != null &&
    growth >= RULES.growthPct &&
    sales.units >= RULES.growthMinUnits &&
    (margin == null || margin >= args.targetMargin)
  ) {
    found.add("growth");
  }
  if (
    sold &&
    args.coreThreshold > 0 &&
    sales.revenue >= args.coreThreshold &&
    !(growth != null && growth <= RULES.declinePct)
  ) {
    found.add("core");
  }
  if (sales.units >= RULES.emergingMinUnits && sales.priorUnits === 0) found.add("emerging");
  if (
    sold &&
    growth != null &&
    growth <= RULES.declinePct &&
    sales.priorRevenue >= RULES.declineMinPriorRevenue
  ) {
    found.add("declining");
  }
  if (
    (sold && margin != null && margin < args.targetMargin) ||
    (costRise != null && costRise >= RULES.costRisePct)
  ) {
    found.add("margin_risk");
  }
  if (
    sold &&
    !facts.studioPublished &&
    (facts.imageCount < RULES.minImages || facts.descriptionLength < RULES.minDescriptionChars)
  ) {
    found.add("listing_gap");
  }
  if (!sold && sales.yearUnits > 0) found.add("lapsed");
  const priceVsMarket =
    facts.price != null &&
    facts.price > 0 &&
    facts.marketMedian != null &&
    facts.marketMedian > 0 &&
    facts.marketObservations >= RULES.marketMinObservations
      ? (facts.price - facts.marketMedian) / facts.marketMedian
      : null;
  if (sold && priceVsMarket != null && priceVsMarket >= RULES.marketGap) found.add("above_market");
  if (
    sold &&
    priceVsMarket != null &&
    priceVsMarket <= -RULES.marketGap &&
    (margin == null || margin >= args.targetMargin)
  ) {
    found.add("room_to_raise");
  }
  if (
    sales.repeatCustomers >= RULES.repeatMinCustomers &&
    sales.yearCustomers > 0 &&
    sales.repeatCustomers / sales.yearCustomers >= RULES.repeatMinShare
  ) {
    found.add("repeat_purchase");
  }
  if (sold && unitCost == null) found.add("cost_unknown");

  const classifications = PRIORITY.filter((key) => found.has(key));
  return {
    productId: facts.productId,
    name: facts.name,
    sku: facts.sku,
    categoryName: facts.categoryName,
    revenue: sales.revenue,
    units: sales.units,
    priorRevenue: sales.priorRevenue,
    growth,
    averagePrice: sales.units > 0 ? sales.revenue / sales.units : null,
    customers: sales.customers,
    unitCost,
    costSource,
    costFromDraft: costSource === "supplier_sheet" && !facts.sheetApproved,
    grossProfit,
    margin,
    costRise,
    classifications,
    action: classifications[0] ? CLASSIFICATIONS[classifications[0]].action : null,
    lastSoldAt: sales.lastSoldAt,
    studioPublished: facts.studioPublished,
    studioProjectId: facts.studioProjectId,
    studioStatus: facts.studioStatus,
    price: facts.price,
    marketMedian: facts.marketMedian,
    priceVsMarket,
    repeatCustomers: sales.repeatCustomers,
    supplierTag: facts.supplierTag,
  };
}

/** The revenue a product needs to be in the top share of the store's sellers. */
export function coreThresholdOf(
  revenues: readonly number[],
  share: number = RULES.coreTopShare,
): number {
  const sellers = revenues.filter((r) => r > 0).sort((a, b) => b - a);
  if (sellers.length === 0) return 0;
  const index = Math.max(0, Math.ceil(sellers.length * share) - 1);
  return sellers[index]!;
}

export type IntelligenceSummary = {
  revenue: number;
  /** Revenue of the products whose cost is known; margin figures cover only this. */
  costedRevenue: number;
  grossProfit: number | null;
  margin: number | null;
  /** Share of revenue whose cost came from each source. */
  costCoverage: Record<CostSource, number>;
  products: number;
  needingAttention: number;
  counts: Record<Classification, number>;
};

/** Attention: a product that needs someone to act, not one doing well. */
const ATTENTION: Classification[] = [
  "margin_risk",
  "declining",
  "listing_gap",
  "above_market",
  "cost_unknown",
];

export function summarize(rows: readonly ProductRow[]): IntelligenceSummary {
  const counts = Object.fromEntries(CLASSIFICATION_KEYS.map((k) => [k, 0])) as Record<
    Classification,
    number
  >;
  let revenue = 0;
  let costedRevenue = 0;
  let grossProfit = 0;
  const bySource: Record<CostSource, number> = { store: 0, supplier_sheet: 0, unknown: 0 };
  let needingAttention = 0;
  for (const row of rows) {
    revenue += row.revenue;
    bySource[row.costSource] += row.revenue;
    if (row.grossProfit != null) {
      costedRevenue += row.revenue;
      grossProfit += row.grossProfit;
    }
    for (const key of row.classifications) counts[key] += 1;
    if (row.classifications.some((key) => ATTENTION.includes(key))) needingAttention += 1;
  }
  const share = (n: number) => (revenue > 0 ? n / revenue : 0);
  return {
    revenue,
    costedRevenue,
    grossProfit: costedRevenue > 0 ? grossProfit : null,
    margin: costedRevenue > 0 ? grossProfit / costedRevenue : null,
    costCoverage: {
      store: share(bySource.store),
      supplier_sheet: share(bySource.supplier_sheet),
      unknown: share(bySource.unknown),
    },
    products: rows.filter((row) => row.units > 0).length,
    needingAttention,
    counts,
  };
}
