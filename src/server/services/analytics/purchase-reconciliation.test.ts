import { describe, expect, it } from "vitest";
import {
  INCOMPLETE_SIGNAL_LABELS,
  orderSourceKind,
  reconcilePurchases,
  trackedCoverage,
  type OrderFacts,
} from "./purchase-reconciliation";

const order = (over: Partial<OrderFacts>): OrderFacts => ({
  sourceId: "1",
  status: "completed",
  paymentStatus: "paid",
  channelId: 1,
  orderSource: "www",
  currency: "CAD",
  itemsSubtotal: "100.00",
  taxTotal: "13.00",
  inPeriod: true,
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

describe("reconcilePurchases", () => {
  const orders = [
    order({ sourceId: "1" }),
    order({ sourceId: "2", status: "refunded", paymentStatus: "refunded", orderSource: "iphone" }),
    order({ sourceId: "3", itemsSubtotal: "50.00", taxTotal: "6.50", currency: "USD" }),
  ];
  const periodOrders = [
    { sourceId: "1", channelId: 1, orderSource: "www" },
    { sourceId: "2", channelId: 1, orderSource: "iphone" },
    { sourceId: "3", channelId: 1, orderSource: "www" },
    { sourceId: "4", channelId: 1, orderSource: "manual" },
    { sourceId: "5", channelId: 1, orderSource: "android" },
    { sourceId: "6", channelId: 2, orderSource: "www" },
    { sourceId: "7", channelId: 1, orderSource: null },
    { sourceId: "8", channelId: null, orderSource: "www" },
  ];
  const result = reconcilePurchases({
    purchases: [
      { transactionId: "1", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "1", value: 100, tax: 13, currency: "CAD" },
      { transactionId: "2", value: 99.99, tax: null, currency: "cad" },
      { transactionId: "3", value: 52, tax: 6.5, currency: "CAD" },
      { transactionId: "99", value: 10, tax: 1, currency: "CAD" },
    ],
    orders,
    periodOrders,
    liveChannelIds: [1],
  });

  it("reports duplicates and reconciles each transaction id once", () => {
    expect(result.purchases).toBe(5);
    expect(result.duplicateTransactionIds).toEqual(["1"]);
    expect(result.matched.map((m) => m.transactionId)).toEqual(["1", "2", "3"]);
    expect(result.unmatchedTransactionIds).toEqual(["99"]);
  });

  it("classes a refunded order as an event, not a sale", () => {
    expect(result.eventsNotSales).toBe(1);
    expect(result.matched.find((m) => m.transactionId === "2")).toMatchObject({
      sale: false,
      orderSource: "storefront",
      currencyMatches: true,
      valueDeltaCents: -1,
      valueWithinCent: true,
      taxWithinCent: null,
    });
  });

  it("compares value, tax and currency per order", () => {
    expect(result.matched.find((m) => m.transactionId === "3")).toMatchObject({
      currencyMatches: false,
      valueDeltaCents: 200,
      valueWithinCent: false,
      taxWithinCent: true,
    });
    expect(result.valueWithinCent).toBe(2);
    expect(result.taxWithinCent).toBe(2);
    expect(result.taxCompared).toBe(2);
  });

  it("decomposes orders without a purchase into the labels", () => {
    expect(result.coverage).toEqual({
      ordersOnLiveChannels: 6,
      tracked: 3,
      nonStorefrontChannel: 2,
      offlineOrders: 1,
      untracked: 1,
      sourceUnknown: 1,
    });
    expect(trackedCoverage(result)).toBe(0.5);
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
    expect(Object.keys(INCOMPLETE_SIGNAL_LABELS)).toHaveLength(8);
  });
});
