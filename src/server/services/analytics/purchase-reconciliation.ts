/**
 * GA4 purchase reconciliation against the Order table (ANL-01b, December 11,
 * 2026): the read-only half of ANL-01 §3.2 and §3.3 that can be built before
 * a GA4 property, credentials or a Catalyst build exist.
 *
 * Both sides key on the BigCommerce order id: GA4 `transaction_id` and
 * `Order.sourceId`, within one store. Every purchase is matched to an order
 * of any status and then classed by the sale rule; a purchase whose order
 * was later cancelled or refunded is "an event, not a sale" and is reported,
 * never subtracted silently. Orders of the period without a purchase are
 * decomposed into the §3.3 labels, and what is left is "untracked".
 *
 * `order_source` (from the stored BigCommerce payload) separates storefront
 * orders from manual ones. The contract first said "≠ www"; production data
 * (September to October 2026) shows storefront orders also arrive as
 * `iphone`, `android` and `ipad`, about 30% of them, so the storefront set
 * below is the rule and `manual` / `external` are the offline sources.
 *
 * GA4 purchases are observations: nothing here produces a sales figure.
 * Sales come only from `sale-rule.ts`. This module is pure; the database
 * read is `purchase-reconciliation-query.ts`.
 */
import { countsAsSale, type SaleRuleInput } from "@/server/services/orders/sale-rule";

/** BigCommerce `order_source` values that a storefront session produces. */
export const STOREFRONT_ORDER_SOURCES: readonly string[] = [
  "www",
  "iphone",
  "ipad",
  "android",
  "mobile",
];

/** Sources entered by staff or another system, never seen by a storefront tag. */
export const OFFLINE_ORDER_SOURCES: readonly string[] = ["manual", "external"];

export type OrderSourceKind = "storefront" | "offline" | "other" | "unknown";

/** Pure: an `order_source` value to its kind. Missing is "unknown", never guessed. */
export function orderSourceKind(source: string | null | undefined): OrderSourceKind {
  if (source == null || source === "") return "unknown";
  const s = source.toLowerCase();
  if (STOREFRONT_ORDER_SOURCES.includes(s)) return "storefront";
  if (OFFLINE_ORDER_SOURCES.includes(s)) return "offline";
  return "other";
}

/**
 * The §3.3 incomplete-signal labels. Each is shown beside every GA4 figure
 * with a count or "not available", never omitted.
 */
export type IncompleteSignal =
  | "ga4_not_configured"
  | "consent_declined"
  | "untracked"
  | "non_storefront_channel"
  | "offline_order"
  | "event_not_sale"
  | "checkout_not_instrumented"
  | "partial_period";

export const INCOMPLETE_SIGNAL_LABELS: Record<IncompleteSignal, string> = {
  ga4_not_configured: "GA4 not configured",
  consent_declined: "Consent declined",
  untracked: "Untracked (blocked or failed)",
  non_storefront_channel: "Non-storefront channel",
  offline_order: "Offline, phone or manual order",
  event_not_sale: "Cancelled or refunded after the event",
  checkout_not_instrumented: "Hosted checkout not instrumented",
  partial_period: "Partial period",
};

/** One GA4 purchase event, as the property reports it. */
export type Ga4Purchase = {
  transactionId: string;
  /** GA4 `value` (ex tax under the ANL-DEC-1 recommendation). */
  value: number;
  tax: number | null;
  currency: string;
};

/** One order's facts, as `purchase-reconciliation-query.ts` reads them. */
export type OrderFacts = SaleRuleInput & {
  sourceId: string;
  channelId: number | null;
  orderSource: string | null;
  currency: string;
  /** Σ OrderItem.lineSubtotal, as a decimal string. */
  itemsSubtotal: string;
  taxTotal: string;
  /** Whether the order date falls inside the reconciled period. */
  inPeriod: boolean;
};

/** One order of the period, for the coverage decomposition. */
export type PeriodOrder = {
  sourceId: string;
  channelId: number | null;
  orderSource: string | null;
};

export type MatchedPurchase = {
  transactionId: string;
  sale: boolean;
  channelId: number | null;
  orderSource: OrderSourceKind;
  inPeriod: boolean;
  currencyMatches: boolean;
  /** GA4 value − Σ lineSubtotal, in cents. */
  valueDeltaCents: number;
  valueWithinCent: boolean;
  /** Null when GA4 sent no tax. */
  taxWithinCent: boolean | null;
};

export type PurchaseReconciliation = {
  purchases: number;
  /** Transaction ids seen more than once (a deduplication failure, §4 item 2). */
  duplicateTransactionIds: string[];
  matched: MatchedPurchase[];
  /** Purchases with no order of that id in the store: a mapping defect. */
  unmatchedTransactionIds: string[];
  eventsNotSales: number;
  valueWithinCent: number;
  taxWithinCent: number;
  taxCompared: number;
  coverage: {
    /** Orders of the store and period on the live channels. */
    ordersOnLiveChannels: number;
    /** Of those, matched by a purchase. */
    tracked: number;
    /** Orders of the period without a purchase, by §3.3 label. */
    nonStorefrontChannel: number;
    offlineOrders: number;
    untracked: number;
    /** Orders whose `order_source` is missing or unrecognised; not attributed. */
    sourceUnknown: number;
  };
};

const cents = (value: number | string): number => Math.round(Number(value) * 100);

/**
 * Pure: reconcile one store's GA4 purchases for one period.
 *
 * `liveChannelIds` is the DAT-POL-8 allow-list; until the owner decides it,
 * callers pass the storefront channel (1) and say so beside the figure.
 */
export function reconcilePurchases(input: {
  purchases: readonly Ga4Purchase[];
  orders: readonly OrderFacts[];
  periodOrders: readonly PeriodOrder[];
  liveChannelIds: readonly number[];
}): PurchaseReconciliation {
  const seen = new Map<string, number>();
  for (const p of input.purchases) seen.set(p.transactionId, (seen.get(p.transactionId) ?? 0) + 1);
  const duplicateTransactionIds = [...seen.entries()].filter(([, n]) => n > 1).map(([id]) => id);

  const bySourceId = new Map(input.orders.map((o) => [o.sourceId, o]));
  const matched: MatchedPurchase[] = [];
  const unmatched: string[] = [];
  // One purchase per transaction id is reconciled; duplicates are reported above.
  for (const id of seen.keys()) {
    const purchase = input.purchases.find((p) => p.transactionId === id);
    const order = bySourceId.get(id);
    if (!purchase || !order) {
      unmatched.push(id);
      continue;
    }
    const delta = cents(purchase.value) - cents(order.itemsSubtotal);
    matched.push({
      transactionId: id,
      sale: countsAsSale(order),
      channelId: order.channelId,
      orderSource: orderSourceKind(order.orderSource),
      inPeriod: order.inPeriod,
      currencyMatches: purchase.currency.toUpperCase() === order.currency.toUpperCase(),
      valueDeltaCents: delta,
      valueWithinCent: Math.abs(delta) <= 1,
      taxWithinCent:
        purchase.tax == null ? null : Math.abs(cents(purchase.tax) - cents(order.taxTotal)) <= 1,
    });
  }

  const live = new Set(input.liveChannelIds);
  const trackedIds = new Set(matched.map((m) => m.transactionId));
  const coverage = {
    ordersOnLiveChannels: 0,
    tracked: 0,
    nonStorefrontChannel: 0,
    offlineOrders: 0,
    untracked: 0,
    sourceUnknown: 0,
  };
  for (const order of input.periodOrders) {
    const onLive = order.channelId != null && live.has(order.channelId);
    if (onLive) coverage.ordersOnLiveChannels += 1;
    if (trackedIds.has(order.sourceId)) {
      if (onLive) coverage.tracked += 1;
      continue;
    }
    if (!onLive) {
      coverage.nonStorefrontChannel += 1;
      continue;
    }
    const kind = orderSourceKind(order.orderSource);
    if (kind === "offline") coverage.offlineOrders += 1;
    else if (kind === "storefront") coverage.untracked += 1;
    else coverage.sourceUnknown += 1;
  }

  return {
    purchases: input.purchases.length,
    duplicateTransactionIds,
    matched,
    unmatchedTransactionIds: unmatched,
    eventsNotSales: matched.filter((m) => !m.sale).length,
    valueWithinCent: matched.filter((m) => m.valueWithinCent).length,
    taxWithinCent: matched.filter((m) => m.taxWithinCent === true).length,
    taxCompared: matched.filter((m) => m.taxWithinCent !== null).length,
    coverage,
  };
}

/** Pure: tracked purchase coverage (§3.1), or null when there is no order to cover. */
export function trackedCoverage(result: PurchaseReconciliation): number | null {
  const { ordersOnLiveChannels, tracked } = result.coverage;
  return ordersOnLiveChannels === 0 ? null : tracked / ordersOnLiveChannels;
}
