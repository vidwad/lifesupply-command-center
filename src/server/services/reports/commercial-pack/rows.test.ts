/**
 * The flattened figure rows (RPT-01c): every figure of a store pack appears
 * once with its basis, coverage and note; the consolidated section appears
 * only when the stores share one currency; Missing figures keep a null
 * value, never 0.
 */
import { describe, expect, it } from "vitest";

import { assemblePack, assembleStorePack, type StoreRows } from "./assemble";
import { packPeriod } from "./period";
import type { OrdersRow } from "./queries";
import type { StorePack } from "./contract";
import {
  emptyValueText,
  packRows,
  RECONCILIATION_SECTION,
  reconciliationRows,
  storeRows,
} from "./rows";

const now = new Date("2026-12-10T03:00:00Z");

const orders: OrdersRow = {
  allOrders: 12,
  saleOrders: 10,
  grossSales: 1300,
  productSales: 1130,
  discounts: 20,
  shipping: 90,
  tax: 130,
  partialRefunds: 15,
  saleOrdersWithCustomer: 4,
  saleOrdersWithLines: 10,
  productSalesOrdersWithLines: 1130,
  subtotalFallbackOrders: 0,
  currencies: "CAD",
  fullyRefundedCount: 1,
  fullyRefundedValue: 40,
  cancelledOrDeclinedCount: 1,
  cancelledOrDeclinedValue: 25,
  awaitingPaymentCount: 0,
  awaitingPaymentValue: 0,
  disputedCount: 0,
  disputedValue: 0,
  incompleteCount: 0,
  incompleteValue: 0,
  openExceptions: 1,
};

function store(id: string, name: string, currencies = "CAD"): StoreRows {
  return {
    storeId: id,
    storeName: name,
    period: packPeriod("2026-10", "UTC", now)!,
    orders: { ...orders, currencies },
    paymentMethods: [{ method: "Visa", orders: 10, grossSales: 1300 }],
    lines: {
      lines: 40,
      units: 120,
      lineSalesExTax: 1000,
      lineSalesIncTax: 1130,
      linesWithProduct: 40,
      linesWithCost: 0,
    },
    topProducts: [{ productId: "p1", name: "Gloves", sku: "GL-1", lineSalesExTax: 400, units: 50 }],
    categoryMix: [{ category: "Medical Supplies", lineSalesExTax: 1000 }],
    customers: {
      buying: 4,
      guests: 1,
      newCustomers: 1,
      returningCustomers: 3,
      unknownFirstOrder: 0,
    },
    openOrders: [],
    freshness: {},
    ordersWithoutCustomerAllTime: 0,
    prior: { period: packPeriod("2026-09", "UTC", now)!, orders: { ...orders, grossSales: 1200 } },
    lastYear: { period: packPeriod("2025-10", "UTC", now)!, orders: null },
  };
}

describe("storeRows", () => {
  it("flattens every section with basis, coverage and note, keeping missing figures null", () => {
    const rows = storeRows(assembleStorePack(store("ls", "LifeSupply.ca"), now));
    const by = (figure: string) => rows.find((r) => r.figure === figure)!;
    expect(by("Gross sales (inc tax, incl. shipping)")).toMatchObject({
      store: "LifeSupply.ca",
      section: "Sales",
      value: 1300,
      unit: "money",
      currency: "CAD",
      basis: "measured",
      priorMonth: 1200,
      sameMonthLastYear: null,
    });
    expect(by("Net sales (inc tax)")).toMatchObject({ value: 1285, basis: "derived" });
    expect(by("Accounting (QuickBooks)")).toMatchObject({ value: null, basis: "missing" });
    expect(by("Gross margin")).toMatchObject({ value: null, basis: "missing", unit: "share" });
    expect(by("Line sales inc tax")).toMatchObject({ coverage: 1 });
    expect(by("New customers")).toMatchObject({ basis: "estimated", coverage: 0.4 });
    expect(by("Visa: orders")).toMatchObject({ section: "Payment methods", value: 10 });
    expect(by("Gloves (GL-1): line sales ex tax")).toMatchObject({
      section: "Top products",
      value: 400,
      note: "50 units",
    });
    expect(by("Medical Supplies")).toMatchObject({
      section: "Category mix",
      unit: "share",
      value: 1,
    });
    // One row per figure, no duplicates.
    const keys = rows.map((r) => `${r.section}|${r.figure}`);
    expect(new Set(keys).size).toBe(keys.length);
  });
});

describe("packRows", () => {
  it("adds a consolidated sales section only when the stores share one currency", () => {
    const a = assembleStorePack(store("ls", "LifeSupply.ca"), now);
    const b = assembleStorePack(store("wm", "Wellmart"), now);
    const same = packRows(assemblePack({ period: a.period, stores: [a, b], now }));
    expect(same.filter((r) => r.store === "Consolidated").map((r) => r.figure)).toContain(
      "Net sales (inc tax)",
    );
    expect(same.find((r) => r.store === "Consolidated" && r.figure === "Sale orders")!.value).toBe(
      20,
    );

    const usd = assembleStorePack(store("us", "Balkowitsch", "USD"), now);
    const mixed = packRows(assemblePack({ period: a.period, stores: [a, usd], now }));
    expect(mixed.some((r) => r.store === "Consolidated")).toBe(false);

    const single = packRows(assemblePack({ period: a.period, stores: [a], now }));
    expect(single.some((r) => r.store === "Consolidated")).toBe(false);
  });
});

describe("reconciliationRows (RPT-01d)", () => {
  const base = {
    storeName: "LifeSupply.ca",
    period: { currency: "CAD" },
  } as unknown as StorePack;

  it("writes nothing for a pack stored before the check existed", () => {
    expect(reconciliationRows(base)).toEqual([]);
  });

  it("writes one row with the reason when no reconciliation covers the month", () => {
    const rows = reconciliationRows({
      ...base,
      reconciliation: { status: "none", reason: "No reconciliation has been run." },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({
      section: RECONCILIATION_SECTION,
      value: null,
      note: "No reconciliation has been run.",
    });
  });

  it("writes BigCommerce's figure with the pack's figure and the difference in the note", () => {
    const rows = reconciliationRows({
      ...base,
      reconciliation: {
        status: "differs",
        reportId: "rep-1",
        reconciledAt: "2026-12-11T00:41:39.000Z",
        packComputedAt: "2026-12-11T01:00:00.000Z",
        rows: [
          {
            key: "saleOrders",
            label: "Sale orders",
            kind: "count",
            pack: 516,
            store: 513,
            delta: 3,
            differs: true,
          },
        ],
      },
    });
    expect(rows[0]).toMatchObject({
      figure: "Sale orders (BigCommerce)",
      value: 513,
      unit: "count",
      basis: "measured",
    });
    expect(rows[0]!.note).toContain("This pack 516; difference 3, outside tolerance");
    expect(rows[0]!.note).toContain("2026-12-11 00:41 UTC");
  });
});

describe("emptyValueText", () => {
  it("never says 'not connected' for a check that did not compare", () => {
    expect(emptyValueText({ section: RECONCILIATION_SECTION, basis: "missing" })).toBe(
      "no comparison",
    );
    expect(emptyValueText({ section: "Lines", basis: "missing" })).toBe("not connected");
    expect(emptyValueText({ section: "Lines", basis: "measured" })).toBe("—");
  });
});
