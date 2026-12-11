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
  | "checkout_not_completed"
  | "event_not_sale"
  | "checkout_not_instrumented"
  | "partial_period";

export const INCOMPLETE_SIGNAL_LABELS: Record<IncompleteSignal, string> = {
  ga4_not_configured: "GA4 not configured",
  consent_declined: "Consent declined",
  untracked: "Untracked (blocked or failed)",
  non_storefront_channel: "Non-storefront channel",
  offline_order: "Offline, phone or manual order",
  checkout_not_completed: "Checkout not completed (Incomplete)",
  event_not_sale: "Cancelled or refunded after the event",
  checkout_not_instrumented: "Hosted checkout not instrumented",
  partial_period: "Partial period",
};

/**
 * BigCommerce `status_id` of a checkout that never reached a confirmation
 * page: 0 Incomplete (card declines at checkout arrive this way, with
 * `payment_status` "declined"). GA4 cannot see a purchase for it, so it is
 * outside the coverage denominator with its own label (review F1 of PR
 * #332). Status 6 "Declined" is not included: production rows carry payment
 * "pending", i.e. orders placed and then declined, which a purchase event can
 * legitimately follow (review N1); the sale rule already labels them.
 */
export const CHECKOUT_NOT_COMPLETED_STATUS_IDS: readonly number[] = [0];

export function checkoutNotCompleted(statusId: number | null): boolean {
  return statusId !== null && CHECKOUT_NOT_COMPLETED_STATUS_IDS.includes(statusId);
}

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
  /** BigCommerce `status_id` from the stored payload. */
  statusId: number | null;
  currency: string;
  /** Σ OrderItem.lineSubtotal (ex tax, before order-level discounts); null when no item is synced. */
  itemsSubtotal: string | null;
  taxTotal: string;
  /** BigCommerce `discount_amount` plus `coupon_discount`: coupons are carried only in the latter. */
  discountTotal: string;
  /** Whether the order date falls inside the reconciled period. */
  inPeriod: boolean;
};

/** One order of the period, for the coverage decomposition. */
export type PeriodOrder = {
  sourceId: string;
  channelId: number | null;
  orderSource: string | null;
  statusId: number | null;
};

/** How GA4 `value` relates to the order's items. */
export type ValueBasis =
  | "match" // within a cent of Σ lineSubtotal
  | "after_discount" // within a cent of Σ lineSubtotal − discountTotal
  | "mismatch" // neither: a mapping defect
  | "not_compared"; // no synced items, or a malformed number

export type MatchedPurchase = {
  transactionId: string;
  sale: boolean;
  channelId: number | null;
  orderSource: OrderSourceKind;
  inPeriod: boolean;
  onLiveChannel: boolean;
  /** The matched order is an unfinished checkout: the tag fired before confirmation. */
  checkoutNotCompleted: boolean;
  currencyMatches: boolean;
  /** GA4 value − Σ lineSubtotal, in cents; null when not compared. */
  valueDeltaCents: number | null;
  valueBasis: ValueBasis;
  /** Null when GA4 sent no tax or a number is malformed. */
  taxWithinCent: boolean | null;
};

export type PurchaseReconciliation = {
  purchases: number;
  /** Transaction ids seen more than once (a deduplication failure, §4 item 2). */
  duplicateTransactionIds: string[];
  /** Every matched purchase, in and out of scope. */
  matched: MatchedPurchase[];
  /** Purchases with no order of that id in the store: a mapping defect. */
  unmatchedTransactionIds: string[];
  /** Matched orders dated outside the period (UTC bounds until DAT-POL-5). */
  matchedOutsidePeriod: number;
  /** Matched orders on a channel outside the allow-list (e.g. Catalyst test orders). */
  matchedOffLiveChannel: number;
  /** Matched orders that are unfinished checkouts: a tagging defect (review N2). */
  matchedCheckoutNotCompleted: number;
  /**
   * The figures below count in-scope matches only: in the period, on a live
   * channel and a completed checkout (§3.2 "same store, channel and period"),
   * so `inScope.matched` equals `coverage.tracked`.
   */
  inScope: {
    matched: number;
    eventsNotSales: number;
    valueCompared: number;
    valueMatch: number;
    valueAfterDiscount: number;
    valueMismatch: number;
    /** Matched orders with no synced items: value not compared. */
    itemsMissing: number;
    taxCompared: number;
    taxWithinCent: number;
    currencyMismatch: number;
  };
  coverage: {
    /** Every period order is in exactly one of the next three. */
    checkoutNotCompleted: number;
    nonStorefrontChannel: number;
    /** Completed checkouts on the live channels: the coverage denominator. */
    ordersOnLiveChannels: number;
    /** These four sum to ordersOnLiveChannels. */
    tracked: number;
    offlineOrders: number;
    untracked: number;
    /** `order_source` missing or unrecognised; not attributed. */
    sourceUnknown: number;
  };
};

/** Pure: a decimal to cents, or null when it is not a finite number. */
function cents(value: number | string | null): number | null {
  if (value === null) return null;
  const n = Number(value);
  return Number.isFinite(n) ? Math.round(n * 100) : null;
}

function valueBasis(
  purchaseValue: number,
  order: OrderFacts,
): { delta: number | null; basis: ValueBasis } {
  const value = cents(purchaseValue);
  const items = cents(order.itemsSubtotal);
  if (value === null || items === null) return { delta: null, basis: "not_compared" };
  const delta = value - items;
  if (Math.abs(delta) <= 1) return { delta, basis: "match" };
  const discount = cents(order.discountTotal) ?? 0;
  if (discount > 0 && Math.abs(delta + discount) <= 1) return { delta, basis: "after_discount" };
  return { delta, basis: "mismatch" };
}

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
  const live = new Set(input.liveChannelIds);
  const onLive = (channelId: number | null) => channelId !== null && live.has(channelId);

  // First purchase per transaction id; later ones are duplicates.
  const first = new Map<string, Ga4Purchase>();
  const duplicates = new Set<string>();
  for (const p of input.purchases) {
    if (first.has(p.transactionId)) duplicates.add(p.transactionId);
    else first.set(p.transactionId, p);
  }

  const bySourceId = new Map(input.orders.map((o) => [o.sourceId, o]));
  const matched: MatchedPurchase[] = [];
  const unmatched: string[] = [];
  for (const [id, purchase] of first) {
    const order = bySourceId.get(id);
    if (!order) {
      unmatched.push(id);
      continue;
    }
    const { delta, basis } = valueBasis(purchase.value, order);
    const tax = cents(purchase.tax);
    const orderTax = cents(order.taxTotal);
    matched.push({
      transactionId: id,
      sale: countsAsSale(order),
      channelId: order.channelId,
      orderSource: orderSourceKind(order.orderSource),
      inPeriod: order.inPeriod,
      onLiveChannel: onLive(order.channelId),
      checkoutNotCompleted: checkoutNotCompleted(order.statusId),
      currencyMatches: purchase.currency.toUpperCase() === order.currency.toUpperCase(),
      valueDeltaCents: delta,
      valueBasis: basis,
      taxWithinCent: tax === null || orderTax === null ? null : Math.abs(tax - orderTax) <= 1,
    });
  }

  const scoped = matched.filter((m) => m.inPeriod && m.onLiveChannel && !m.checkoutNotCompleted);
  const inScope = {
    matched: scoped.length,
    eventsNotSales: scoped.filter((m) => !m.sale).length,
    valueCompared: scoped.filter((m) => m.valueBasis !== "not_compared").length,
    valueMatch: scoped.filter((m) => m.valueBasis === "match").length,
    valueAfterDiscount: scoped.filter((m) => m.valueBasis === "after_discount").length,
    valueMismatch: scoped.filter((m) => m.valueBasis === "mismatch").length,
    itemsMissing: scoped.filter((m) => {
      const order = bySourceId.get(m.transactionId);
      return order !== undefined && order.itemsSubtotal === null;
    }).length,
    taxCompared: scoped.filter((m) => m.taxWithinCent !== null).length,
    taxWithinCent: scoped.filter((m) => m.taxWithinCent === true).length,
    currencyMismatch: scoped.filter((m) => !m.currencyMatches).length,
  };

  const trackedIds = new Set(matched.map((m) => m.transactionId));
  const coverage = {
    checkoutNotCompleted: 0,
    nonStorefrontChannel: 0,
    ordersOnLiveChannels: 0,
    tracked: 0,
    offlineOrders: 0,
    untracked: 0,
    sourceUnknown: 0,
  };
  for (const order of input.periodOrders) {
    if (checkoutNotCompleted(order.statusId)) {
      coverage.checkoutNotCompleted += 1;
      continue;
    }
    if (!onLive(order.channelId)) {
      coverage.nonStorefrontChannel += 1;
      continue;
    }
    coverage.ordersOnLiveChannels += 1;
    if (trackedIds.has(order.sourceId)) {
      coverage.tracked += 1;
      continue;
    }
    const kind = orderSourceKind(order.orderSource);
    if (kind === "offline") coverage.offlineOrders += 1;
    else if (kind === "storefront") coverage.untracked += 1;
    else coverage.sourceUnknown += 1;
  }

  return {
    purchases: input.purchases.length,
    duplicateTransactionIds: [...duplicates],
    matched,
    unmatchedTransactionIds: unmatched,
    matchedOutsidePeriod: matched.filter((m) => !m.inPeriod).length,
    matchedOffLiveChannel: matched.filter((m) => !m.onLiveChannel).length,
    matchedCheckoutNotCompleted: matched.filter((m) => m.checkoutNotCompleted).length,
    inScope,
    coverage,
  };
}

/** Pure: tracked purchase coverage (§3.1), or null when there is no order to cover. */
export function trackedCoverage(result: PurchaseReconciliation): number | null {
  const { ordersOnLiveChannels, tracked } = result.coverage;
  return ordersOnLiveChannels === 0 ? null : tracked / ordersOnLiveChannels;
}
