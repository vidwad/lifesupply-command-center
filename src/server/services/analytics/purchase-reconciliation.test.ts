import { describe, expect, it } from "vitest";
import {
  INCOMPLETE_SIGNAL_LABELS,
  checkoutNotCompleted,
  orderSourceKind,
  reconcilePurchases,
  trackedCoverage,
  type OrderFacts,
  type PeriodOrder,
} from "./purchase-reconciliation";

const order = (over: Partial<OrderFacts>): OrderFacts => ({
  sourceId: "1",
  status: "completed",
  paymentStatus: "paid",
  channelId: 1,
  orderSource: "www",
  statusId: 10,
  currency: "CAD",
  itemsSubtotal: "100.00",
  taxTotal: "13.00",
  discountTotal: "0.00",
  inPeriod: true,
  ...over,
});
const po = (sourceId: string, over: Partial<PeriodOrder> = {}): PeriodOrder => ({
  sourceId,
  channelId: 1,
  orderSource: "www",
  statusId: 10,
  ...over,
});

describe("orderSourceKind", () => {
  it("treats mobile browser sources as storefront and manual as offline", () => {
    for (const s of ["www", "iphone", "android", "ipad", "IPHONE"]) {
      expect(orderSourceKind(s)).toBe("storefront");
    }
    expect(orderSourceKind("manual")).toBe("offline");
    expect(orderSourceKind("external")).toBe("offline");
    expect(orderSourceKind("facebook")).toBe("other");
    expect(orderSourceKind(null)).toBe("unknown");
    expect(orderSourceKind("")).toBe("unknown");
  });
});

describe("checkoutNotCompleted", () => {
  it("is Incomplete only; a seller-declined order was placed", () => {
    expect(checkoutNotCompleted(0)).toBe(true);
    expect(checkoutNotCompleted(6)).toBe(false);
    expect(checkoutNotCompleted(11)).toBe(false);
    expect(checkoutNotCompleted(null)).toBe(false);
  });
});

describe("reconcilePurchases", () => {
  const orders = [
    order({ sourceId: "1" }),
    order({ sourceId: "2", status: "refunded", paymentStatus: "refunded", orderSource: "iphone" }),
    order({ sourceId: "3", itemsSubtotal: "50.00", taxTotal: "6.50", currency: "USD" }),
    order({ sourceId: "4", itemsSubtotal: "80.00", discountTotal: "8.00" }),
    order({ sourceId: "5", itemsSubtotal: null }),
    order({ sourceId: "6", inPeriod: false }),
    order({ sourceId: "7", channelId: 2 }),
    order({ sourceId: "8", statusId: 0, status: "received", paymentStatus: "failed" }),
  ];
  const periodOrders = [
    po("1"),
    po("2", { orderSource: "iphone" }),
    po("3"),
    po("4"),
    po("5"),
    po("7", { channelId: 2 }),
    po("10", { orderSource: "manual" }),
    po("11", { orderSource: "android" }),
    po("12", { channelId: 2 }),
    po("13", { orderSource: null }),
    po("14", { channelId: null }),
    po("15", { statusId: 0 }),
    po("16", { statusId: 6, orderSource: "iphone" }),
    po("8", { statusId: 0 }),
  ];
  const result = reconcilePurchases({
    purchases: [
      { transactionId: "1", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "1", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "2", value: 99.99, tax: null, currency: "cad" },
      { transactionId: "3", value: 52, tax: 6.5, currency: "CAD" },
      { transactionId: "4", value: 72, tax: 13, currency: "CAD" },
      { transactionId: "5", value: 40, tax: 13, currency: "CAD" },
      { transactionId: "6", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "7", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "8", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "99", value: 10, tax: 1, currency: "CAD" },
    ],
    orders,
    periodOrders,
    liveChannelIds: [1],
  });

  it("reports duplicates and reconciles each transaction id once", () => {
    expect(result.purchases).toBe(10);
    expect(result.duplicateTransactionIds).toEqual(["1"]);
    expect(result.matched.map((m) => m.transactionId)).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
      "7",
      "8",
    ]);
    expect(result.unmatchedTransactionIds).toEqual(["99"]);
  });

  it("keeps out-of-period and off-channel matches out of the in-scope figures", () => {
    expect(result.matchedOutsidePeriod).toBe(1);
    expect(result.matchedOffLiveChannel).toBe(1);
    expect(result.matchedCheckoutNotCompleted).toBe(1);
    expect(result.inScope.matched).toBe(5);
    expect(result.inScope.matched).toBe(result.coverage.tracked);
  });

  it("classes a refunded order as an event, not a sale", () => {
    expect(result.inScope.eventsNotSales).toBe(1);
    expect(result.matched.find((m) => m.transactionId === "2")).toMatchObject({
      sale: false,
      orderSource: "storefront",
      currencyMatches: true,
      valueDeltaCents: -1,
      valueBasis: "match",
      taxWithinCent: null,
    });
  });

  it("separates value match, discount basis, mismatch and missing items", () => {
    expect(result.matched.find((m) => m.transactionId === "3")).toMatchObject({
      valueBasis: "mismatch",
      valueDeltaCents: 200,
      currencyMatches: false,
      taxWithinCent: true,
    });
    expect(result.matched.find((m) => m.transactionId === "4")?.valueBasis).toBe("after_discount");
    expect(result.matched.find((m) => m.transactionId === "5")).toMatchObject({
      valueBasis: "not_compared",
      valueDeltaCents: null,
    });
    expect(result.inScope).toEqual({
      matched: 5,
      eventsNotSales: 1,
      valueCompared: 4,
      valueMatch: 2,
      valueAfterDiscount: 1,
      valueMismatch: 1,
      itemsMissing: 1,
      taxCompared: 4,
      taxWithinCent: 4,
      currencyMismatch: 1,
    });
  });

  it("decomposes every period order exactly once", () => {
    const c = result.coverage;
    expect(c).toEqual({
      checkoutNotCompleted: 2,
      nonStorefrontChannel: 3,
      ordersOnLiveChannels: 9,
      tracked: 5,
      offlineOrders: 1,
      untracked: 2,
      sourceUnknown: 1,
    });
    expect(c.checkoutNotCompleted + c.nonStorefrontChannel + c.ordersOnLiveChannels).toBe(
      periodOrders.length,
    );
    expect(c.tracked + c.offlineOrders + c.untracked + c.sourceUnknown).toBe(
      c.ordersOnLiveChannels,
    );
    expect(trackedCoverage(result)).toBe(5 / 9);
  });

  it("does not compare a malformed number", () => {
    const r = reconcilePurchases({
      purchases: [{ transactionId: "1", value: Number.NaN, tax: Number.NaN, currency: "CAD" }],
      orders: [order({})],
      periodOrders: [],
      liveChannelIds: [1],
    });
    expect(r.matched[0]).toMatchObject({ valueBasis: "not_compared", taxWithinCent: null });
  });

  it("has no coverage without orders", () => {
    const empty = reconcilePurchases({
      purchases: [],
      orders: [],
      periodOrders: [],
      liveChannelIds: [1],
    });
    expect(trackedCoverage(empty)).toBeNull();
  });

  it("labels every incomplete signal", () => {
    expect(Object.keys(INCOMPLETE_SIGNAL_LABELS)).toHaveLength(9);
  });
});
