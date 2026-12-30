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
  /** Whether the store's orders are synced, and recently (see orderSyncStateOf). */
  orderSync: OrderSyncState;
  /**
   * Order-level discounts (BigCommerce discount_amount plus coupon_discount)
   * and partial refunds on sale orders, store-wide, not allocated to lines.
   */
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

export type OrderSyncState = "current" | "stale" | "none";

/** An order sync more than two days old is stale; none at all is not connected. */
export const ORDER_SYNC_STALE_DAYS = 2;

export function orderSyncStateOf(lastOrderSyncAt: Date | null, now: Date): OrderSyncState {
  if (!lastOrderSyncAt) return "none";
  return now.getTime() - lastOrderSyncAt.getTime() > ORDER_SYNC_STALE_DAYS * 86_400_000
    ? "stale"
    : "current";
}

export const NO_ORDER_SYNC = "No successful order sync";
export const STALE_ORDER_SYNC = `order sync more than ${ORDER_SYNC_STALE_DAYS} days old`;
export const LIVE_LISTINGS_NOTE = "live catalogue listings only";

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
 * Deductions that exist but are not yet allocated to products: order
 * discounts and coupons, and partial refunds (which carry tax and shipping).
 * Counted store-wide, so they may include orders whose lines are not in the
 * product figures.
 */
export function pendingDeductions(
  facts: Pick<
    StoreFacts,
    "orderDiscounts" | "partialRefunds" | "discountedOrders" | "refundedOrders"
  >,
): string[] {
  const plural = (n: number) => `${n} order${n === 1 ? "" : "s"}`;
  const pending: string[] = [];
  if (facts.orderDiscounts > 0) {
    pending.push(
      `order discounts and coupons on ${plural(facts.discountedOrders)} (store-wide) not yet deducted`,
    );
  }
  if (facts.partialRefunds > 0) {
    pending.push(
      `partial refunds on ${plural(facts.refundedOrders)} (store-wide) not yet deducted`,
    );
  }
  return pending;
}

/**
 * Gross product sales: actual when the orders are synced and current, an
 * estimate when the sync is stale, not connected when there has been none.
 * A period with no sales says so rather than leaving a bare zero.
 */
export function grossSalesOf(facts: Pick<StoreFacts, "grossSales" | "orderSync">): Figure {
  if (facts.orderSync === "none") return notConnected(NO_ORDER_SYNC);
  const notes = [
    LIVE_LISTINGS_NOTE,
    ...(facts.grossSales <= 0 ? ["no recorded sales in the available data"] : []),
  ];
  const value = Math.max(0, facts.grossSales);
  return facts.orderSync === "stale"
    ? estimate(value, [...notes, STALE_ORDER_SYNC])
    : actual(value, notes);
}

/**
 * Net product sales today: the line sales themselves. Order discounts,
 * coupons and partial refunds exist but no allocation to products has been
 * decided (refunds carry tax and shipping), so when there are any, net sales
 * are an estimate and say what is not yet deducted.
 */
export function netSalesOf(
  facts: Pick<
    StoreFacts,
    | "grossSales"
    | "orderSync"
    | "orderDiscounts"
    | "partialRefunds"
    | "discountedOrders"
    | "refundedOrders"
  >,
): Figure {
  const gross = grossSalesOf(facts);
  if (gross.kind !== "value") return gross;
  const pending = pendingDeductions(facts);
  return pending.length
    ? { ...gross, basis: "estimate", notes: [...gross.notes, ...pending] }
    : gross;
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
  const grossSales = grossSalesOf(facts);
  const netSales = netSalesOf(facts);
  const costedShare = facts.grossSales > 0 ? facts.costedSales / facts.grossSales : 0;
  const costNotes = [CURRENT_COST_NOTE, ...(facts.anyDraftCost ? ["some from a draft sheet"] : [])];
  // The costed sales carry the same qualifications as net sales: a margin on
  // sales before unallocated discounts is overstated, and says so.
  const costedNet =
    facts.orderSync === "none"
      ? notConnected(NO_ORDER_SYNC)
      : facts.costedSales > 0
        ? estimate(
            facts.costedSales,
            [
              ...pendingDeductions(facts),
              ...(facts.orderSync === "stale" ? [STALE_ORDER_SYNC] : []),
            ],
            costedShare,
          )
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
      state: {
        none: "not_connected" as const,
        stale: "stale" as const,
        current: "connected" as const,
      }[orderSyncStateOf(args.lastOrderSyncAt, args.now)],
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
      provides: "Actual gross profit, once its basis is settled",
      // Held but not used: never shown as connected. BigCommerce records it
      // including tax, against sales before tax.
      state: args.orderCostLineShare > 0 ? "partial" : "not_connected",
      detail: `${pct(args.orderCostLineShare)} of sale lines carry one, recorded including tax; held, not used`,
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
