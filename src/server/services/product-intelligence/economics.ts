/**
 * Store and product economics for Product Intelligence (PI-01, December 30,
 * 2026): the metric contract in ./metrics applied to what the Command Center
 * holds today, and the status of every source the full picture needs.
 *
 * What it holds today: sale-eligible order-line sales; a current cost (the
 * store's own or the supplier sheet's) for part of them; order-level
 * discounts and partial refunds, which are not yet allocated to products.
 * What it does not: historical cost of goods for most lines, direct selling
 * costs, and any advertising data. Those come out unavailable, with the
 * reason, and never as zero. Pure.
 */
import {
  acos,
  actual,
  blendedSalesPerAdDollar,
  breakEvenRoas,
  contributionAfterAdvertising,
  contributionBeforeAdvertising,
  contributionMargin,
  estimate,
  grossMargin,
  grossProfit,
  missing,
  notConnected,
  roas,
  tacos,
  type Figure,
} from "./metrics";

export type StoreFacts = {
  /** Sale-eligible order-line sales before tax, of live listings. */
  grossSales: number;
  /** The part of those sales whose product has a current cost. */
  costedSales: number;
  /** Units at current cost for the costed sales. */
  costedCogs: number;
  /** Any of that cost from a draft supplier sheet. */
  anyDraftCost: boolean;
  /** Order-level discounts and refunds on sale orders, not allocated to lines. */
  orderDiscounts: number;
  discountedOrders: number;
  partialRefunds: number;
  refundedOrders: number;
  /** Sale lines in the period, and how many carry a cost recorded with the order. */
  lines: number;
  linesWithOrderCost: number;
};

/** Advertising data for a scope, once a platform is connected; null until then. */
export type AdvertisingFacts = {
  spend: number;
  attributedSales: number;
  clicks: number;
  impressions: number;
  purchases: number;
} | null;

export const NO_ADVERTISING_SOURCE =
  "No advertising platform is connected (Google Ads, Microsoft Advertising)";
export const NO_DIRECT_COSTS =
  "Fulfilment, freight, payment and marketplace costs are not connected";
export const CURRENT_COST_NOTE = "current cost, not historical cost of goods";

export type StoreEconomics = {
  grossSales: Figure;
  netSales: Figure;
  grossProfit: Figure;
  grossMargin: Figure;
  contributionBeforeAds: Figure;
  adSpend: Figure;
  attributedSales: Figure;
  acos: Figure;
  roas: Figure;
  tacos: Figure;
  blended: Figure;
  contributionAfterAds: Figure;
  contributionMarginAfterAds: Figure;
  /** On the gross margin: the least ROAS that could break even (see breakEvenRoasFloor). */
  breakEvenRoasFloor: Figure;
};

/**
 * Net product sales today: the line sales themselves. Order-level discounts
 * and partial refunds exist but no allocation to products has been decided
 * (refunds carry tax and shipping), so when there are any, net sales are
 * marked an estimate and say what is not yet deducted.
 */
export function netSalesOf(
  facts: Pick<
    StoreFacts,
    "grossSales" | "orderDiscounts" | "partialRefunds" | "discountedOrders" | "refundedOrders"
  >,
): Figure {
  const pending: string[] = [];
  if (facts.orderDiscounts > 0) {
    pending.push(
      `order discounts on ${facts.discountedOrders} order${facts.discountedOrders === 1 ? "" : "s"} not yet deducted`,
    );
  }
  if (facts.partialRefunds > 0) {
    pending.push(
      `partial refunds on ${facts.refundedOrders} order${facts.refundedOrders === 1 ? "" : "s"} not yet deducted`,
    );
  }
  if (facts.grossSales <= 0) return actual(0, ["no recorded sales in the available data"]);
  return pending.length ? estimate(facts.grossSales, pending) : actual(facts.grossSales);
}

/**
 * Break-even ROAS on the gross margin. Direct selling costs, once known, can
 * only lower the margin and so raise the break-even: this is its floor, and
 * is labelled as such.
 */
export function breakEvenRoasFloorOf(margin: Figure): Figure {
  const floor = breakEvenRoas(margin);
  return floor.kind === "value"
    ? { ...floor, basis: "estimate", notes: [...floor.notes, "floor: before direct selling costs"] }
    : floor;
}

export function storeEconomics(
  facts: StoreFacts,
  advertising: AdvertisingFacts = null,
): StoreEconomics {
  const grossSales = actual(facts.grossSales);
  const netSales = netSalesOf(facts);
  const costedShare = facts.grossSales > 0 ? facts.costedSales / facts.grossSales : 0;
  const costNotes = [CURRENT_COST_NOTE, ...(facts.anyDraftCost ? ["some from a draft sheet"] : [])];
  const costedNet =
    facts.costedSales > 0
      ? estimate(facts.costedSales, [], costedShare)
      : missing("No product sold has a known cost");
  const cogs =
    facts.costedSales > 0
      ? estimate(facts.costedCogs, costNotes, costedShare)
      : missing("No product sold has a known cost");
  const profit = grossProfit(costedNet, cogs);
  const margin = grossMargin(profit, costedNet);
  const directCosts = notConnected(NO_DIRECT_COSTS);
  const beforeAds = contributionBeforeAdvertising(costedNet, cogs, directCosts);
  const spend = advertising ? actual(advertising.spend) : notConnected(NO_ADVERTISING_SOURCE);
  const attributed = advertising
    ? actual(advertising.attributedSales)
    : notConnected(NO_ADVERTISING_SOURCE);
  const afterAds = contributionAfterAdvertising(beforeAds, spend);
  return {
    grossSales,
    netSales,
    grossProfit: profit,
    grossMargin: margin,
    contributionBeforeAds: beforeAds,
    adSpend: spend,
    attributedSales: attributed,
    acos: acos(spend, attributed),
    roas: roas(spend, attributed),
    tacos: tacos(spend, netSales),
    blended: blendedSalesPerAdDollar(netSales, spend),
    contributionAfterAds: afterAds,
    contributionMarginAfterAds: contributionMargin(afterAds, costedNet),
    breakEvenRoasFloor: breakEvenRoasFloorOf(margin),
  };
}

/** A product's gross margin at current cost, as a Figure; unknown when no cost. */
export function productMarginFigure(row: {
  margin: number | null;
  costFromDraft: boolean;
}): Figure {
  if (row.margin == null) return missing("No known cost");
  return estimate(row.margin, [
    CURRENT_COST_NOTE,
    ...(row.costFromDraft ? ["draft supplier sheet"] : []),
  ]);
}

// ---------------------------------------------------------------------------
// Sources
// ---------------------------------------------------------------------------

export type SourceState = "connected" | "partial" | "stale" | "not_connected";

export type SourceStatus = {
  key: string;
  label: string;
  provides: string;
  state: SourceState;
  detail: string;
};

const DAY_MS = 86_400_000;

/**
 * Every source the full picture needs, and where each stands. Only the
 * order sync, the costs and GA4's store-level figures exist in the Command
 * Center today; the rest are listed as not connected so the page says what
 * each missing figure waits on.
 */
export function sourceStatuses(args: {
  now: Date;
  lastOrderSyncAt: Date | null;
  costCoverage: number;
  orderCostLineShare: number;
  ga4LastDate: Date | null;
}): SourceStatus[] {
  const days = (d: Date) => Math.floor((args.now.getTime() - d.getTime()) / DAY_MS);
  const pct = (n: number) => `${(n * 100).toFixed(0)}%`;
  return [
    {
      key: "orders",
      label: "BigCommerce orders",
      provides: "Sales, units, customers, discounts, refunds",
      state: !args.lastOrderSyncAt
        ? "not_connected"
        : days(args.lastOrderSyncAt) > 2
          ? "stale"
          : "connected",
      detail: args.lastOrderSyncAt
        ? `Last synced ${args.lastOrderSyncAt.toISOString().slice(0, 16).replace("T", " ")} UTC`
        : "No successful order sync",
    },
    {
      key: "current_cost",
      label: "Current cost (store, supplier sheets)",
      provides: "Estimated gross profit and margin",
      state:
        args.costCoverage >= 0.95
          ? "connected"
          : args.costCoverage > 0
            ? "partial"
            : "not_connected",
      detail: `Covers ${pct(args.costCoverage)} of sales`,
    },
    {
      key: "historical_cost",
      label: "Historical cost of goods (order lines)",
      provides: "Actual gross profit",
      state:
        args.orderCostLineShare >= 0.95
          ? "connected"
          : args.orderCostLineShare > 0
            ? "partial"
            : "not_connected",
      detail: `${pct(args.orderCostLineShare)} of sale lines carry a cost; not yet used`,
    },
    {
      key: "direct_costs",
      label: "Direct selling costs",
      provides: "Contribution before and after advertising",
      state: "not_connected",
      detail: "Fulfilment, freight, payment and marketplace fees: QuickBooks or a finance export",
    },
    {
      key: "google_ads",
      label: "Google Ads",
      provides: "Spend, clicks, attributed purchases and sales; ACoS, ROAS, TACoS",
      state: "not_connected",
      detail: "Read-only access needed",
    },
    {
      key: "microsoft_ads",
      label: "Microsoft Advertising",
      provides: "The same, for Bing",
      state: "not_connected",
      detail: "Read-only access needed",
    },
    {
      key: "merchant_center",
      label: "Google Merchant Center",
      provides: "Feed item ids for matching ad items to products; disapprovals",
      state: "not_connected",
      detail: "Read-only access needed",
    },
    {
      key: "ga4_items",
      label: "GA4 item-level ecommerce",
      provides: "Product views, cart adds, purchases",
      state: "not_connected",
      detail: "Needs the item report (ANL-02)",
    },
    {
      key: "ga4_site",
      label: "GA4 site-level",
      provides: "Sessions and site totals (not per product)",
      state: !args.ga4LastDate
        ? "not_connected"
        : days(args.ga4LastDate) > 3
          ? "stale"
          : "connected",
      detail: args.ga4LastDate
        ? `Latest day held ${args.ga4LastDate.toISOString().slice(0, 10)}`
        : "No data held",
    },
  ];
}
