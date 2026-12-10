/**
 * The pack's periods, assembly and query shapes (RPT-01b). The contract's
 * acceptance examples WP-01, WP-02, WP-07, WP-08, WP-09 and WP-10 live here.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { assembleStorePack, consolidate, currencyOf, type StoreRows } from "./assemble";
import { localMonthStart, packPeriod, shiftMonth } from "./period";
import {
  categoryMixSql,
  customersSql,
  linesSql,
  openOrdersSql,
  ordersSql,
  paymentMethodsSql,
  topProductsSql,
  type OrdersRow,
} from "./queries";

const now = new Date("2026-12-10T03:00:00Z");
const flat = (sql: string) => sql.replace(/\s+/g, " ");

describe("period", () => {
  it("bounds a UTC month inclusively at the start and exclusively at the end", () => {
    const p = packPeriod("2026-09", "UTC", now)!;
    expect(p.rangeStart).toBe("2026-09-01T00:00:00.000Z");
    expect(p.rangeEnd).toBe("2026-10-01T00:00:00.000Z");
    expect(p.label).toBe("September 2026");
    expect(p.timezone).toBe("UTC");
  });

  it("bounds a Toronto month at local midnight, across the DST change", () => {
    // September 1 is EDT (UTC−4); December 1 is EST (UTC−5).
    expect(localMonthStart(2026, 8, "America/Toronto").toISOString()).toBe(
      "2026-09-01T04:00:00.000Z",
    );
    expect(localMonthStart(2026, 11, "America/Toronto").toISOString()).toBe(
      "2026-12-01T05:00:00.000Z",
    );
    const nov = packPeriod("2026-11", "America/Toronto", now)!;
    expect(nov.rangeStart).toBe("2026-11-01T04:00:00.000Z");
    expect(nov.rangeEnd).toBe("2026-12-01T05:00:00.000Z");
  });

  it("refuses a future or malformed month and shifts months across years", () => {
    expect(packPeriod("2027-01", "UTC", now)).toBeNull();
    expect(packPeriod("2026-13", "UTC", now)).toBeNull();
    expect(shiftMonth("2026-01", -1)).toBe("2025-12");
    expect(shiftMonth("2026-12", -12)).toBe("2025-12");
  });
});

describe("currencyOf", () => {
  it("names one currency, says mixed for several, and falls back when none", () => {
    expect(currencyOf("CAD")).toBe("CAD");
    expect(currencyOf("CAD,USD")).toBe("mixed");
    expect(currencyOf(null)).toBe("CAD");
  });
});

const orders: OrdersRow = {
  allOrders: 125,
  saleOrders: 100,
  grossSales: 13000.5,
  productSales: 11300,
  discounts: 200,
  shipping: 900,
  tax: 1300.5,
  partialRefunds: 150.25,
  saleOrdersWithCustomer: 44,
  saleOrdersWithLines: 100,
  productSalesOrdersWithLines: 11300,
  subtotalFallbackOrders: 0,
  currencies: "CAD",
  fullyRefundedCount: 3,
  fullyRefundedValue: 400,
  cancelledOrDeclinedCount: 20,
  cancelledOrDeclinedValue: 2500,
  awaitingPaymentCount: 5,
  awaitingPaymentValue: 600,
  disputedCount: 7,
  disputedValue: 900,
  incompleteCount: 2,
  incompleteValue: 100,
  openExceptions: 4,
};

function rows(overrides: Partial<StoreRows> = {}): StoreRows {
  const period = packPeriod("2026-10", "UTC", now)!;
  return {
    storeId: "ls",
    storeName: "LifeSupply.ca",
    period,
    orders,
    paymentMethods: [
      { method: "Visa", orders: 60, grossSales: 8000 },
      { method: null, orders: 40, grossSales: 5000.5 },
    ],
    lines: {
      lines: 400,
      units: 1200,
      lineSalesExTax: 10000,
      lineSalesIncTax: 11300,
      linesWithProduct: 392,
      linesWithCost: 1,
    },
    topProducts: [
      { productId: "p1", name: "Gloves", sku: "GL-1", lineSalesExTax: 1234.567, units: 300 },
    ],
    categoryMix: [
      { category: "Medical Supplies", lineSalesExTax: 7500 },
      { category: "Equipment", lineSalesExTax: 1500 },
      { category: null, lineSalesExTax: 1000 },
    ],
    customers: {
      buying: 40,
      guests: 10,
      newCustomers: 15,
      returningCustomers: 25,
      unknownFirstOrder: 0,
    },
    openOrders: [
      {
        id: "o1",
        status: "processing",
        orderDate: new Date("2026-10-02T00:00:00Z"),
        shipmentDates: [],
      },
      {
        id: "o2",
        status: "received",
        orderDate: new Date("2026-10-30T00:00:00Z"),
        shipmentDates: [],
      },
    ],
    freshness: { "orders.full": "2026-11-17T04:00:00.000Z" },
    ordersWithoutCustomerAllTime: 4406,
    prior: {
      period: packPeriod("2026-09", "UTC", now)!,
      orders: { ...orders, saleOrders: 90, grossSales: 12000 },
    },
    lastYear: { period: packPeriod("2025-10", "UTC", now)!, orders: null },
    ...overrides,
  };
}

describe("assembleStorePack", () => {
  it("counts only sale orders, names the tax basis, and derives net sales from partial refunds (WP-01, WP-09)", () => {
    const pack = assembleStorePack(rows(), now);
    expect(pack.sales.orders).toEqual({ value: 100, class: "measured" });
    expect(pack.sales.grossSales.value).toBe(13000.5);
    expect(pack.sales.partialRefunds.value).toBe(150.25);
    expect(pack.sales.netSales).toMatchObject({ value: 12850.25, class: "derived" });
    expect(pack.sales.averageOrderValue).toMatchObject({ value: 130.01, class: "derived" });
    expect(pack.excluded.fullyRefunded.count.value).toBe(3);
    expect(pack.excluded.cancelledOrDeclined.value.value).toBe(2500);
    // 125 − 100 − 3 − 20: a non-sale order in neither row still lands somewhere.
    expect(pack.excluded.otherNonSale.count.value).toBe(2);
    expect(pack.excluded.allOrders.value).toBe(125);
    expect(pack.sales.paymentMethods).toEqual([
      { method: "Visa", orders: 60, grossSales: 8000 },
      { method: "unknown", orders: 40, grossSales: 5000.5 },
    ]);
    expect(pack.period.currency).toBe("CAD");
  });

  it("carries coverage on line and customer figures, and states the new-customer bias", () => {
    const pack = assembleStorePack(rows(), now);
    expect(pack.lines.lineSalesIncTax).toMatchObject({ value: 11300, coverage: 1 });
    expect(pack.lines.headerLineGap.value).toBe(0);
    expect(pack.customers.buying).toMatchObject({ value: 40, coverage: 0.44 });
    expect(pack.customers.noCustomer.value).toBe(56);
    expect(pack.customers.newCustomers).toMatchObject({ class: "estimated", coverage: 0.44 });
    expect(pack.customers.newCustomers.note).toMatch(/read as new/);
    expect(pack.customers.guestShare).toMatchObject({
      value: 0.25,
      note: "share of distinct buyers",
    });
    expect(pack.coverage).toMatchObject({
      lineCoverage: 1,
      customerLinkRate: 0.44,
      costKnownRate: 0.0025,
      ordersWithoutCustomer: 4406,
    });
  });

  it("marks every figure without a source as missing, never zero (WP-02)", () => {
    const pack = assembleStorePack(rows(), now);
    for (const f of [
      pack.margin.grossMargin,
      pack.margin.directCosts,
      pack.external.accounting,
      pack.external.traffic,
      pack.external.marketing,
      pack.customers.customerType,
    ]) {
      expect(f.class).toBe("missing");
      expect(f.value).toBeNull();
    }
  });

  it("walks category mix with its coverage and rounds the top products", () => {
    const pack = assembleStorePack(rows(), now);
    expect(pack.products.categoryMix).toEqual([
      { category: "Medical Supplies", lineSalesExTax: 7500, share: 0.8333333333333334 },
      { category: "Equipment", lineSalesExTax: 1500, share: 0.16666666666666666 },
    ]);
    expect(pack.products.categoryCoverage).toBe(0.9);
    expect(pack.products.top[0]!.lineSalesExTax).toBe(1234.57);
  });

  it("reads operational states as at generation and applies the delay rules", () => {
    const pack = assembleStorePack(rows(), now);
    expect(pack.operations.asAt).toBe(now.toISOString());
    expect(pack.operations.openExceptions.value).toBe(4);
    // The October 2 order is long past the unshipped threshold; the one from October 30 is also.
    expect(pack.operations.delayedOrders.value).toBe(2);
    expect(pack.operations.awaitingPayment).toMatchObject({ value: 5, note: "value 600" });
  });

  it("fills comparisons from the prior month and leaves last year null when it had no orders", () => {
    const pack = assembleStorePack(rows(), now);
    expect(pack.comparisons.priorMonth).toMatchObject({
      orders: { value: 90 },
      grossSales: { value: 12000 },
    });
    expect(pack.comparisons.priorMonth!.period.month).toBe("2026-09");
    expect(pack.comparisons.sameMonthLastYear).toBeNull();
  });

  it("says mixed and does not sum when a month has two currencies (WP-08)", () => {
    const pack = assembleStorePack(rows({ orders: { ...orders, currencies: "CAD,USD" } }), now);
    expect(pack.period.currency).toBe("mixed");
    const other = assembleStorePack(rows({ storeId: "wm", storeName: "Wellmart" }), now);
    expect(consolidate([pack, other])).toEqual({ currency: "mixed" });
  });

  it("consolidates stores sharing one currency, summing payment methods", () => {
    const a = assembleStorePack(rows(), now);
    const b = assembleStorePack(rows({ storeId: "wm", storeName: "Wellmart" }), now);
    const c = consolidate([a, b]);
    expect(c).toMatchObject({
      orders: { value: 200 },
      grossSales: { value: 26001 },
      netSales: { value: 25700.5 },
      averageOrderValue: { value: 130.01 },
    });
    expect(
      (c as { paymentMethods: { method: string; orders: number }[] }).paymentMethods[0],
    ).toEqual({
      method: "Visa",
      orders: 120,
      grossSales: 16000,
    });
  });
});

describe("query shape (WP-07, WP-10)", () => {
  const start = new Date("2026-10-01T00:00:00Z");
  const end = new Date("2026-11-01T00:00:00Z");
  const all = [
    ordersSql("s", start, end),
    paymentMethodsSql("s", start, end),
    linesSql("s", start, end),
    topProductsSql("s", start, end),
    categoryMixSql("s", start, end),
    customersSql("s", start, end),
    openOrdersSql("s", start, end),
  ];

  it("bounds every query by store and orderDate, applies the sale rule, and excludes seed rows", () => {
    for (const q of all) {
      const sql = flat(q.text);
      expect(sql).toContain(`o."storeId" = $`);
      expect(sql).toContain(`o."orderDate" >= $`);
      expect(sql).toContain(`o."orderDate" < $`);
      expect(sql).toContain(`COALESCE(o."sourceSystem", '') <> 'seed'`);
      expect(sql).toContain(`o.status NOT IN ('cancelled', 'refunded')`);
      expect(sql).toContain(`o."paymentStatus" NOT IN ('failed', 'refunded')`);
      expect(q.values).toEqual(expect.arrayContaining(["s", start, end]));
    }
  });

  it("narrows the orders pass in a fenced subquery and reads the fallback and status ids", () => {
    const sql = flat(ordersSql("s", start, end).text);
    expect(sql).toContain("OFFSET 0 ) x");
    expect(sql).toContain(`(o.metadata -> 'bcRaw' ->> 'subtotal_inc_tax') IS NULL AS sub_fallback`);
    expect(sql).toContain(`x.bc_status = '7'`);
    expect(sql).toContain(`x.payment = 'refunded'`);
    expect(sql).toContain(`o."exceptionStatus" IN ('flagged', 'in_review')`);
  });

  it("walks categories to the top level and limits the top products", () => {
    expect(flat(categoryMixSql("s", start, end).text)).toContain("WITH RECURSIVE walk AS");
    expect(flat(topProductsSql("s", start, end).text)).toContain("LIMIT $4");
    const open = flat(openOrdersSql("s", start, end).text);
    expect(open).toContain("o.status NOT IN ('completed', 'delivered')");
    expect(open).not.toContain("LIMIT");
    expect(open).not.toContain("'shipped'");
    expect(flat(customersSql("s", start, end).text)).toContain(`c."deletedAt" IS NULL`);
    expect(customersSql("s", start, end).values).toEqual(expect.arrayContaining(["s", start, end]));
    expect(customersSql("s", start, end).values).toHaveLength(6);
  });

  it("runs its queries one after another and only reads", () => {
    const index = readFileSync(join(__dirname, "index.ts"), "utf8");
    expect(index).not.toContain("Promise.all");
    expect(index).not.toMatch(/\$executeRaw|\.update\(|\.create\(|\.delete|\.upsert\(/);
    expect(index).toContain("staleWhileRevalidate: true");
    expect(index).not.toMatch(/warm\w*\(/);
    // Freshness and the backlog come from the scorecard's shared cache, once per pack.
    expect(index).not.toMatch(/freshnessSql|backlogSql/);
    expect(index).toContain("getDataQualityScorecard()");
  });
});
