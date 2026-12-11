/**
 * RPT-01d: the pack against the reconciliation report for the same store and
 * month, under the reconciliation's own tolerances.
 */
import { describe, expect, it } from "vitest";

import type { Figure, PackPeriod, StorePack } from "./contract";
import {
  reconciliationCheck,
  reportCoversPeriod,
  storeValue,
  type StoredReconciliationReport,
} from "./reconciliation-check";

const period: PackPeriod = {
  month: "2026-10",
  label: "October 2026",
  timezone: "UTC",
  rangeStart: "2026-10-01T00:00:00.000Z",
  rangeEnd: "2026-11-01T00:00:00.000Z",
  currency: "CAD",
};

const f = (value: number): Figure => ({ value, class: "measured" });

function pack(all: number, sales: number, gross: number, p: PackPeriod = period) {
  return {
    period: p,
    sales: { orders: f(sales), grossSales: f(gross) },
    excluded: { allOrders: f(all) },
    operations: { asAt: "2026-12-11T01:00:00.000Z" },
  } as unknown as Pick<StorePack, "period" | "sales" | "excluded" | "operations">;
}

function report(
  metrics: unknown,
  over: Partial<StoredReconciliationReport> = {},
): StoredReconciliationReport {
  return {
    id: "rep-1",
    createdAt: new Date("2026-12-11T00:41:39Z"),
    rangeStart: new Date("2026-10-01T00:00:00.000Z"),
    rangeEnd: new Date("2026-10-31T23:59:59.999Z"),
    metrics,
    ...over,
  };
}

const storeMetrics = (all: number, sales: number, gross: number) => [
  { metric: "orders.range.count", bcValue: all, ccValue: all },
  { metric: "orders.range.sales.count", bcValue: sales, ccValue: sales },
  { metric: "orders.range.sales.revenue", bcValue: gross, ccValue: gross },
  { metric: "products.lifetime.count", bcValue: 10, ccValue: 10 },
];

describe("reportCoversPeriod", () => {
  it("accepts the reconciliation's inclusive month end", () => {
    expect(reportCoversPeriod(report([]), period)).toBe(true);
  });

  it("refuses another month or a partial range", () => {
    expect(
      reportCoversPeriod(report([], { rangeStart: new Date("2026-09-01T00:00:00Z") }), period),
    ).toBe(false);
    expect(
      reportCoversPeriod(report([], { rangeEnd: new Date("2026-10-15T00:00:00Z") }), period),
    ).toBe(false);
    expect(
      reportCoversPeriod(report([], { rangeEnd: new Date("2026-11-01T00:00:00.001Z") }), period),
    ).toBe(false);
    // The next month's first instant belongs to the next month.
    expect(
      reportCoversPeriod(report([], { rangeEnd: new Date("2026-11-01T00:00:00.000Z") }), period),
    ).toBe(false);
  });
});

describe("storeValue", () => {
  it("reads BigCommerce's figure and nothing else", () => {
    expect(storeValue(storeMetrics(5, 4, 100), "orders.range.sales.count")).toBe(4);
    expect(
      storeValue([{ metric: "orders.range.count", bcValue: null }], "orders.range.count"),
    ).toBe(null);
    expect(storeValue("not an array", "orders.range.count")).toBe(null);
    expect(storeValue([], "orders.range.count")).toBe(null);
  });
});

describe("reconciliationCheck", () => {
  it("matches when every figure is equal", () => {
    const c = reconciliationCheck(pack(679, 513, 140000), report(storeMetrics(679, 513, 140000)));
    expect(c.status).toBe("matches");
    if (c.status === "none") throw new Error("expected a comparison");
    expect(c.reportId).toBe("rep-1");
    expect(c.reconciledAt).toBe("2026-12-11T00:41:39.000Z");
    expect(c.packComputedAt).toBe("2026-12-11T01:00:00.000Z");
    expect(c.rows.map((r) => [r.key, r.pack, r.store, r.delta, r.differs])).toEqual([
      ["allOrders", 679, 679, 0, false],
      ["saleOrders", 513, 513, 0, false],
      ["grossSales", 140000, 140000, 0, false],
    ]);
  });

  it("differs on the reconciliation's material rule (three sale orders, 0.58%)", () => {
    const c = reconciliationCheck(pack(679, 516, 140000), report(storeMetrics(679, 513, 140000)));
    expect(c.status).toBe("differs");
    if (c.status === "none") throw new Error("expected a comparison");
    expect(c.rows.find((r) => r.key === "saleOrders")).toMatchObject({ delta: 3, differs: true });
  });

  it("does not flag a gap inside tolerance", () => {
    // Two orders, and money under the $25 floor, are noise by the evaluator's rule.
    const c = reconciliationCheck(pack(681, 515, 140020), report(storeMetrics(679, 513, 140000)));
    expect(c.status).toBe("matches");
  });

  it("says no reconciliation exists rather than comparing nothing", () => {
    expect(reconciliationCheck(pack(1, 1, 1), null)).toMatchObject({ status: "none" });
  });

  it("never compares a report for another range", () => {
    const other = report(storeMetrics(1, 1, 1), { rangeStart: new Date("2026-09-01T00:00:00Z") });
    expect(reconciliationCheck(pack(1, 1, 1), other)).toMatchObject({ status: "none" });
  });

  it("never compares a pack in another timezone", () => {
    const toronto = { ...period, timezone: "America/Toronto" as const };
    const c = reconciliationCheck(pack(1, 1, 1, toronto), report(storeMetrics(1, 1, 1)));
    expect(c).toMatchObject({ status: "none" });
    if (c.status !== "none") throw new Error("expected none");
    expect(c.reason).toContain("America/Toronto");
  });

  it("reports an unreadable store side instead of a false match", () => {
    const c = reconciliationCheck(pack(1, 1, 1), report([{ metric: "orders.range.count" }]));
    expect(c).toMatchObject({ status: "none" });
  });
});
