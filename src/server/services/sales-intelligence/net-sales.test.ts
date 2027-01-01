import { Prisma } from "@prisma/client";
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  findMany: vi.fn(),
  queryRaw: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    order: { findMany: db.findMany },
    $queryRaw: db.queryRaw,
  },
}));

import { getNetSales } from "./net-sales";
import { REVENUE_ORDER_WHERE } from "./policy";

const range = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") };

describe("getNetSales", () => {
  beforeEach(() => {
    db.findMany.mockReset();
    db.queryRaw.mockReset();
  });

  it("chooses orders by the shared sale rule, scoped to the store", async () => {
    db.findMany.mockResolvedValue([]);
    await getNetSales(range, { storeId: "s1", currency: "CAD" });
    const where = db.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ ...REVENUE_ORDER_WHERE, storeId: "s1" });
    expect(where.orderDate).toEqual({ gte: range.from, lt: range.to });
  });

  it("no orders is a true zero with full coverage, without reading figures", async () => {
    db.findMany.mockResolvedValue([]);
    expect(await getNetSales(range, { currency: "CAD" })).toEqual({
      orderCount: 0,
      ordersMeasured: 0,
      netSales: 0,
      refundsDeducted: 0,
      coverage: 1,
    });
    expect(db.queryRaw).not.toHaveBeenCalled();
  });

  it("deducts refunds from net sales and reports the share of orders measured", async () => {
    db.findMany.mockResolvedValue([{ id: "o1" }, { id: "o2" }, { id: "o3" }, { id: "o4" }]);
    db.queryRaw.mockResolvedValue([
      { measured: 3n, net: new Prisma.Decimal("1000.50"), refunds: new Prisma.Decimal("80.25") },
    ]);
    const net = await getNetSales(range, { currency: "CAD" });
    expect(net).toEqual({
      orderCount: 4,
      ordersMeasured: 3,
      netSales: 920.25,
      refundsDeducted: 80.25,
      coverage: 0.75,
    });
    // Only the chosen orders' stored figures are read, retired ones excluded.
    const sql = db.queryRaw.mock.calls[0]![0] as Prisma.Sql;
    expect(sql.sql).toContain('o."deletedAt" IS NULL');
    expect(sql.sql).toContain("total_ex_tax");
    expect(sql.values).toContainEqual(["o1", "o2", "o3", "o4"]);
    // Other currencies and negative nets are unmeasured; a refund is capped at the order's total.
    expect(sql.values).toContain("CAD");
    expect(sql.sql).toContain("default_currency_code");
    expect(sql.sql).toContain("net >= 0");
    expect(sql.sql).toContain("LEAST(refunded, grand)");
  });

  it("an order set with no stored figures measures nothing", async () => {
    db.findMany.mockResolvedValue([{ id: "o1" }]);
    db.queryRaw.mockResolvedValue([{ measured: 0n, net: null, refunds: null }]);
    expect(await getNetSales(range, { currency: "CAD" })).toMatchObject({
      orderCount: 1,
      ordersMeasured: 0,
      netSales: 0,
      coverage: 0,
    });
  });
});
