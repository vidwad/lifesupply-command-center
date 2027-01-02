/**
 * Product Intelligence metric contract (PI-01, December 30, 2026).
 *
 * The one place the commercial and advertising formulas live: net product
 * sales, gross profit, contribution before and after advertising, ACoS,
 * ROAS, TACoS and the rest. Pages and reports call these; no formula is
 * written in a component.
 *
 * Every input and output is a Figure: either a value, which says whether it
 * is actual or an estimate, what share of its scope it covers and anything
 * that qualifies it, or an unavailable state that says why. Missing is never
 * zero: a source that is not connected, a cost nobody knows and a ratio whose
 * denominator is zero all come out unavailable, each with its own reason, and
 * only a confirmed zero is a zero.
 *
 * Ratios are taken from aggregate numerators and denominators, never as an
 * average of ratios; rounding is for display only. Pure: no database, no
 * React.
 */
import { formatCurrency } from "@/lib/format";

export type UnavailableReason =
  /** The source system holding it is not connected or imported. */
  | "not_connected"
  /** The source is connected but has no value for this scope. */
  | "missing"
  /** The arithmetic has no answer (a zero or negative denominator). */
  | "undefined"
  /**
   * No return can reach it: a break-even or target at a margin at or below
   * zero, or a target whose required margin uses all of the margin.
   */
  | "not_attainable"
  /** It needs evidence the system cannot hold yet (a controlled test, say). */
  | "needs_evidence";

export type Figure =
  | {
      kind: "value";
      value: number;
      /** Actual: from the source, as recorded. Estimate: a proxy or a model. */
      basis: "actual" | "estimate";
      /** Share of the scope the value covers, 0 to 1; 1 is the whole scope. */
      coverage: number;
      /** Qualifications a reader must see beside the number. */
      notes: string[];
    }
  | { kind: "unavailable"; reason: UnavailableReason; note: string };

export const actual = (value: number, notes: string[] = [], coverage = 1): Figure => ({
  kind: "value",
  value,
  basis: "actual",
  coverage,
  notes,
});
export const estimate = (value: number, notes: string[] = [], coverage = 1): Figure => ({
  kind: "value",
  value,
  basis: "estimate",
  coverage,
  notes,
});
export const notConnected = (note: string): Figure => ({
  kind: "unavailable",
  reason: "not_connected",
  note,
});
export const missing = (note: string): Figure => ({ kind: "unavailable", reason: "missing", note });
const undefinedFigure = (note: string): Figure => ({
  kind: "unavailable",
  reason: "undefined",
  note,
});

export const isValue = (f: Figure): f is Extract<Figure, { kind: "value" }> => f.kind === "value";

/** Unavailable reasons in the order one is reported when several inputs lack. */
const REASON_ORDER: UnavailableReason[] = [
  "not_connected",
  "missing",
  "needs_evidence",
  "undefined",
  "not_attainable",
];

/**
 * The first unavailable input, by the order above, or null when every input
 * has a value. A result from an unavailable input is unavailable for the same
 * reason: a missing cost never becomes a zero cost on the way through.
 */
function firstUnavailable(inputs: readonly Figure[]): Figure | null {
  let found: Extract<Figure, { kind: "unavailable" }> | null = null;
  for (const input of inputs) {
    if (input.kind !== "unavailable") continue;
    if (!found || REASON_ORDER.indexOf(input.reason) < REASON_ORDER.indexOf(found.reason)) {
      found = input;
    }
  }
  return found;
}

/** A value derived from inputs: an estimate if any is, covering the least any covers. */
function derive(value: number, inputs: readonly Figure[], extraNotes: string[] = []): Figure {
  const values = inputs.filter(isValue);
  const notes = [...new Set([...values.flatMap((v) => v.notes), ...extraNotes])];
  return {
    kind: "value",
    value,
    basis: values.some((v) => v.basis === "estimate") ? "estimate" : "actual",
    coverage: values.length ? Math.min(...values.map((v) => v.coverage)) : 1,
    notes,
  };
}

/** Sum of figures; unavailable if any is (a total over part of the scope is not the total). */
export function sumOf(figures: readonly Figure[]): Figure {
  const lacking = firstUnavailable(figures);
  if (lacking) return lacking;
  return derive(
    figures.reduce((sum, f) => sum + (f as Extract<Figure, { kind: "value" }>).value, 0),
    figures,
  );
}

function minus(a: Figure, ...rest: Figure[]): Figure {
  const all = [a, ...rest];
  const lacking = firstUnavailable(all);
  if (lacking) return lacking;
  const [first, ...others] = all.map((f) => (f as Extract<Figure, { kind: "value" }>).value);
  return derive(
    others.reduce((acc, v) => acc - v, first!),
    all,
  );
}

const val = (f: Figure) => (f as Extract<Figure, { kind: "value" }>).value;

// ---------------------------------------------------------------------------
// Commercial
// ---------------------------------------------------------------------------

/**
 * Net product sales: gross product sales less the discounts and product
 * refunds allocated to them. A deduction that is not connected leaves net
 * sales unavailable; the caller decides whether to show gross sales instead,
 * labelled as such.
 */
export function netProductSales(gross: Figure, discounts: Figure, refunds: Figure): Figure {
  return minus(gross, discounts, refunds);
}

export function grossProfit(netSales: Figure, cogs: Figure): Figure {
  return minus(netSales, cogs);
}

/** Gross profit over the net sales it was computed on (the costed scope). */
export function grossMargin(profit: Figure, netSales: Figure): Figure {
  return ratio(profit, netSales, "No net sales to take a margin of", "Net sales below zero");
}

export function contributionBeforeAdvertising(
  netSales: Figure,
  cogs: Figure,
  directCosts: Figure,
): Figure {
  return minus(netSales, cogs, directCosts);
}

export function contributionAfterAdvertising(beforeAdvertising: Figure, adSpend: Figure): Figure {
  return minus(beforeAdvertising, adSpend);
}

/**
 * Contribution after marketing (MI-00, 2026-12-31): contribution before
 * advertising less media spend and the other approved marketing expenses
 * (agency, creative, tools). Not net income or EBITDA: fixed overhead is not
 * deducted. Media spend already inside an agency invoice must be passed once.
 */
export function contributionAfterMarketing(
  beforeAdvertising: Figure,
  mediaSpend: Figure,
  otherMarketing: Figure,
): Figure {
  return minus(beforeAdvertising, mediaSpend, otherMarketing);
}

export function contributionMargin(contribution: Figure, netSales: Figure): Figure {
  return ratio(contribution, netSales, "No net sales to take a margin of", "Net sales below zero");
}

// ---------------------------------------------------------------------------
// Advertising
// ---------------------------------------------------------------------------

/** a / b, unavailable (undefined) when b is zero or negative, each said apart. */
function ratio(a: Figure, b: Figure, zeroNote: string, negativeNote = "Below zero"): Figure {
  const lacking = firstUnavailable([a, b]);
  if (lacking) return lacking;
  if (val(b) < 0) return undefinedFigure(negativeNote);
  if (val(b) === 0) return undefinedFigure(zeroNote);
  return derive(val(a) / val(b), [a, b]);
}

/** Spend as a share of a media budget for the same days (docs/49 §15). */
export function shareOfBudget(spend: Figure, budget: Figure): Figure {
  return ratio(spend, budget, "A budget of zero");
}

/** ACoS: spend over attributed sales. Spend with no attributed sales has no ACoS. */
export function acos(spend: Figure, attributedSales: Figure): Figure {
  const lacking = firstUnavailable([spend, attributedSales]);
  if (lacking) return lacking;
  if (val(attributedSales) < 0) return undefinedFigure("Attributed sales below zero");
  if (val(attributedSales) === 0) {
    return undefinedFigure(
      val(spend) > 0 ? "No attributed sales" : "No spend and no attributed sales",
    );
  }
  return derive(val(spend) / val(attributedSales), [spend, attributedSales]);
}

/** ROAS: attributed sales over spend, as a multiple. Spend with no sales is 0x. */
export function roas(spend: Figure, attributedSales: Figure): Figure {
  const lacking = firstUnavailable([spend, attributedSales]);
  if (lacking) return lacking;
  if (val(spend) < 0) return undefinedFigure("Spend below zero (credits)");
  if (val(spend) === 0) {
    return undefinedFigure(
      val(attributedSales) > 0 ? "No advertising spend" : "No spend and no attributed sales",
    );
  }
  return derive(val(attributedSales) / val(spend), [spend, attributedSales]);
}

/** TACoS: spend over all net product sales in the same scope. */
export function tacos(spend: Figure, netSales: Figure): Figure {
  const lacking = firstUnavailable([spend, netSales]);
  if (lacking) return lacking;
  if (val(netSales) < 0) return undefinedFigure("Net sales below zero");
  if (val(netSales) === 0) {
    return undefinedFigure(val(spend) > 0 ? "Spend with no sales" : "No spend and no sales");
  }
  return derive(val(spend) / val(netSales), [spend, netSales]);
}

/** Total net sales per advertising dollar (blended). Not ROAS, and never labelled so. */
export function blendedSalesPerAdDollar(netSales: Figure, spend: Figure): Figure {
  return ratio(netSales, spend, "No advertising spend", "Spend below zero (credits)");
}

/** Attributed sales as a share of net sales, when the two share a basis. */
export function attributedSalesShare(attributedSales: Figure, netSales: Figure): Figure {
  return ratio(attributedSales, netSales, "No net sales");
}

export function clickThroughRate(clicks: Figure, impressions: Figure): Figure {
  return ratio(clicks, impressions, "No impressions");
}

export function costPerClick(spend: Figure, clicks: Figure): Figure {
  return ratio(spend, clicks, "No clicks");
}

/** Attributed purchases per ad click: a platform measure, not a session conversion rate. */
export function paidConversionRate(purchases: Figure, clicks: Figure): Figure {
  return ratio(purchases, clicks, "No clicks");
}

/** Spend per attributed purchase; not the cost of a new customer. */
export function costPerAttributedPurchase(spend: Figure, purchases: Figure): Figure {
  return ratio(spend, purchases, "No attributed purchases");
}

/**
 * New-customer acquisition cost: only with a verified count of first-time
 * customers the spend acquired. Unavailable otherwise, never estimated.
 */
export function newCustomerCac(acquisitionSpend: Figure, newCustomers: Figure): Figure {
  return ratio(acquisitionSpend, newCustomers, "No new customers attributed");
}

/** Break-even ACoS: the pre-advertising contribution margin of the sales in question. */
export function breakEvenAcos(preAdvertisingMargin: Figure): Figure {
  const lacking = firstUnavailable([preAdvertisingMargin]);
  if (lacking) return lacking;
  if (val(preAdvertisingMargin) <= 0) {
    return { kind: "unavailable", reason: "not_attainable", note: "Margin at or below zero" };
  }
  return derive(val(preAdvertisingMargin), [preAdvertisingMargin]);
}

/** Break-even ROAS: 1 over the pre-advertising margin; no finite value at zero or below. */
export function breakEvenRoas(preAdvertisingMargin: Figure): Figure {
  const lacking = firstUnavailable([preAdvertisingMargin]);
  if (lacking) return lacking;
  if (val(preAdvertisingMargin) <= 0) {
    return { kind: "unavailable", reason: "not_attainable", note: "Margin at or below zero" };
  }
  return derive(1 / val(preAdvertisingMargin), [preAdvertisingMargin]);
}

/**
 * Target ACoS: the pre-advertising contribution margin less the contribution
 * margin that must remain after advertising, both as shares of sales. None
 * when the margin is not positive or the requirement uses all of it.
 */
export function targetAcos(preAdvertisingMargin: Figure, requiredMarginAfterAds: Figure): Figure {
  const lacking = firstUnavailable([preAdvertisingMargin, requiredMarginAfterAds]);
  if (lacking) return lacking;
  // Shares of sales (0.25, not 25). A required margin below zero would set a
  // target above break-even, which is a loss target, not a target.
  if (
    val(preAdvertisingMargin) > 1 ||
    val(requiredMarginAfterAds) < 0 ||
    val(requiredMarginAfterAds) >= 1
  ) {
    return undefinedFigure("Margins are shares of sales: 0 to 1, the required margin at least 0");
  }
  if (val(preAdvertisingMargin) <= 0) {
    return { kind: "unavailable", reason: "not_attainable", note: "Margin at or below zero" };
  }
  const target = val(preAdvertisingMargin) - val(requiredMarginAfterAds);
  if (target <= 0) {
    return {
      kind: "unavailable",
      reason: "not_attainable",
      note: "The margin required after advertising uses all of the margin before it",
    };
  }
  return derive(target, [preAdvertisingMargin, requiredMarginAfterAds]);
}

/** Target ROAS: 1 over a positive target ACoS. */
export function targetRoas(targetAcosShare: Figure): Figure {
  const lacking = firstUnavailable([targetAcosShare]);
  if (lacking) return lacking;
  if (val(targetAcosShare) <= 0) {
    return { kind: "unavailable", reason: "not_attainable", note: "No positive target ACoS" };
  }
  return derive(1 / val(targetAcosShare), [targetAcosShare]);
}

/** All-in marketing expense (media and other) over net sales in the same scope. */
export function marketingCostRatio(allInMarketing: Figure, netSales: Figure): Figure {
  return ratio(allInMarketing, netSales, "No net sales", "Net sales below zero");
}

/**
 * A sum of amounts that may be in different currencies: unavailable when they
 * are, since CAD and USD are never added as one (docs/48 D-7). Amounts of one
 * currency sum as `sumOf` does.
 */
export function sumInOneCurrency(amounts: ReadonlyArray<{ currency: string; figure: Figure }>): {
  currency: string | null;
  figure: Figure;
} {
  if (amounts.length === 0) return { currency: null, figure: missing("No amounts") };
  const currencies = [...new Set(amounts.map((a) => a.currency.trim().toUpperCase()))];
  if (currencies.length > 1) {
    return {
      currency: null,
      figure: undefinedFigure(`Mixed currencies (${currencies.join(", ")}) are not added together`),
    };
  }
  return { currency: currencies[0] ?? null, figure: sumOf(amounts.map((a) => a.figure)) };
}

/**
 * Attributed contribution proxy: attributed sales at the pre-advertising
 * margin, less the spend. Always an estimate, and not incremental return.
 */
export function attributedContributionProxy(
  attributedSales: Figure,
  preAdvertisingMargin: Figure,
  spend: Figure,
): Figure {
  const lacking = firstUnavailable([attributedSales, preAdvertisingMargin, spend]);
  if (lacking) return lacking;
  const result = derive(
    val(attributedSales) * val(preAdvertisingMargin) - val(spend),
    [attributedSales, preAdvertisingMargin, spend],
    ["Attributed, not incremental"],
  );
  return isValue(result) ? { ...result, basis: "estimate" } : result;
}

/**
 * Incremental marketing ROI: needs a measured incremental contribution from a
 * controlled test. Without one it is unavailable, whatever ROAS says.
 */
export function incrementalMarketingRoi(
  incrementalContributionBeforeMarketing: Figure,
  incrementalMarketingCost: Figure,
): Figure {
  const lacking = firstUnavailable([
    incrementalContributionBeforeMarketing,
    incrementalMarketingCost,
  ]);
  if (lacking) return lacking;
  if (val(incrementalMarketingCost) <= 0) return undefinedFigure("No incremental marketing cost");
  return derive(
    (val(incrementalContributionBeforeMarketing) - val(incrementalMarketingCost)) /
      val(incrementalMarketingCost),
    [incrementalContributionBeforeMarketing, incrementalMarketingCost],
  );
}

export const NO_CONTROLLED_TEST: Figure = {
  kind: "unavailable",
  reason: "needs_evidence",
  note: "Needs a controlled test",
};

// ---------------------------------------------------------------------------
// Display
// ---------------------------------------------------------------------------

export type MetricUnit = "currency" | "percent" | "multiple" | "count";

const UNAVAILABLE_LABEL: Record<UnavailableReason, string> = {
  not_connected: "Not connected",
  missing: "Unknown",
  undefined: "N/A",
  not_attainable: "Not attainable",
  needs_evidence: "Unavailable",
};

/**
 * The text a figure is shown as. An unavailable figure never shows a number:
 * its label, and the reason as the detail.
 */
export function displayFigure(
  figure: Figure,
  unit: MetricUnit,
  digits = unit === "multiple" ? 2 : 1,
): { text: string; available: boolean; detail: string | null } {
  if (figure.kind === "unavailable") {
    return {
      text:
        figure.reason === "undefined" && figure.note
          ? figure.note
          : UNAVAILABLE_LABEL[figure.reason],
      available: false,
      detail: figure.note,
    };
  }
  const v = figure.value;
  const text =
    unit === "currency"
      ? formatCurrency(v)
      : unit === "percent"
        ? `${(v * 100).toFixed(digits)}%`
        : unit === "multiple"
          ? `${v.toFixed(digits)}x`
          : Math.round(v).toLocaleString();
  const qualifiers = [
    figure.basis === "estimate" ? "estimate" : null,
    figure.coverage < 1 ? `covers ${(figure.coverage * 100).toFixed(0)}%` : null,
    ...figure.notes,
  ].filter(Boolean);
  return { text, available: true, detail: qualifiers.length ? qualifiers.join("; ") : null };
}

// ---------------------------------------------------------------------------
// Dictionary
// ---------------------------------------------------------------------------

/** Who may see a metric: the permissions it needs beyond products.view. */
export type MetricAudience = "products" | "pricing" | "marketing" | "pricing_and_marketing";

export const METRICS = {
  gross_sales: {
    label: "Gross product sales",
    formula:
      "Sale-eligible order-line sales of live catalogue listings, before tax and before order-level discounts and coupons",
    unit: "currency",
    audience: "products",
  },
  net_sales: {
    label: "Net product sales",
    formula: "Gross product sales − allocated discounts − allocated product refunds",
    unit: "currency",
    audience: "products",
  },
  gross_profit: {
    label: "Gross profit",
    formula: "Net product sales − cost of goods sold, over the sales with a known cost",
    unit: "currency",
    audience: "pricing",
  },
  gross_margin: {
    label: "Gross margin",
    formula: "Gross profit ÷ the net sales it was computed on",
    unit: "percent",
    audience: "pricing",
  },
  contribution_before_ads: {
    label: "Contribution before advertising",
    formula: "Net product sales − COGS − direct selling costs (fulfilment, freight, payment, fees)",
    unit: "currency",
    audience: "pricing",
  },
  ad_spend: {
    label: "Advertising spend",
    formula: "Paid media cost for the period and scope; agency and creative fees kept apart",
    unit: "currency",
    audience: "marketing",
  },
  attributed_sales: {
    label: "Ad-attributed sales",
    formula: "Sales one platform attributes to its ads, under its own model and window",
    unit: "currency",
    audience: "marketing",
  },
  acos: {
    label: "ACoS",
    formula: "Advertising spend ÷ ad-attributed sales",
    unit: "percent",
    audience: "marketing",
  },
  roas: {
    label: "ROAS",
    formula: "Ad-attributed sales ÷ advertising spend",
    unit: "multiple",
    audience: "marketing",
  },
  tacos: {
    label: "TACoS",
    formula: "Advertising spend ÷ all net product sales in the same scope",
    unit: "percent",
    audience: "marketing",
  },
  blended: {
    label: "Net sales per ad dollar (MER)",
    formula: "Net product sales ÷ advertising spend (blended media efficiency; not ROAS)",
    unit: "multiple",
    audience: "marketing",
  },
  ctr: {
    label: "Click-through rate",
    formula: "Clicks ÷ impressions",
    unit: "percent",
    audience: "marketing",
  },
  cpc: {
    label: "Cost per click",
    formula: "Advertising spend ÷ clicks",
    unit: "currency",
    audience: "marketing",
  },
  paid_conversion: {
    label: "Paid conversion rate",
    formula: "Attributed purchases ÷ ad clicks (platform measure, not sessions)",
    unit: "percent",
    audience: "marketing",
  },
  cost_per_purchase: {
    label: "Cost per attributed purchase",
    formula: "Advertising spend ÷ attributed purchases (not new-customer CAC)",
    unit: "currency",
    audience: "marketing",
  },
  new_customer_cac: {
    label: "New-customer CAC",
    formula: "Acquisition spend ÷ verified first-time customers it acquired",
    unit: "currency",
    audience: "marketing",
  },
  contribution_after_ads: {
    label: "Contribution after advertising",
    formula: "Contribution before advertising − advertising spend (not net income or ROI)",
    unit: "currency",
    audience: "pricing_and_marketing",
  },
  contribution_margin_after_ads: {
    label: "Contribution margin after advertising",
    formula: "Contribution after advertising ÷ net product sales",
    unit: "percent",
    audience: "pricing_and_marketing",
  },
  contribution_after_marketing: {
    label: "Contribution after marketing",
    formula:
      "Contribution before advertising − media spend − other approved marketing expenses (not net income or EBITDA)",
    unit: "currency",
    audience: "pricing_and_marketing",
  },
  marketing_cost_ratio: {
    label: "Marketing cost ratio",
    formula: "All-in marketing expense (media and other) ÷ net product sales in the same scope",
    unit: "percent",
    audience: "marketing",
  },
  target_acos: {
    label: "Target ACoS",
    formula:
      "Pre-advertising contribution margin − the contribution margin required after advertising",
    unit: "percent",
    audience: "pricing",
  },
  target_roas: {
    label: "Target ROAS",
    formula: "1 ÷ target ACoS",
    unit: "multiple",
    audience: "pricing",
  },
  break_even_acos: {
    label: "Break-even ACoS",
    formula: "Pre-advertising contribution margin of the sales in question",
    unit: "percent",
    audience: "pricing",
  },
  break_even_roas: {
    label: "Break-even ROAS",
    formula: "1 ÷ pre-advertising contribution margin; none at or below zero margin",
    unit: "multiple",
    audience: "pricing",
  },
  incremental_roi: {
    label: "Incremental marketing ROI",
    formula:
      "(Incremental contribution before marketing − incremental marketing cost) ÷ incremental marketing cost; needs a controlled test",
    unit: "percent",
    audience: "pricing_and_marketing",
  },
} as const satisfies Record<
  string,
  { label: string; formula: string; unit: MetricUnit; audience: MetricAudience }
>;
export type MetricKey = keyof typeof METRICS;

export function audienceAllows(
  audience: MetricAudience,
  reader: { pricing: boolean; marketing: boolean },
): boolean {
  switch (audience) {
    case "products":
      return true;
    case "pricing":
      return reader.pricing;
    case "marketing":
      return reader.marketing;
    case "pricing_and_marketing":
      return reader.pricing && reader.marketing;
  }
}
