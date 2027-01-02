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

import { getFirstOrderCohorts, getPeriodCustomers } from "./customer-retention";
import { REVENUE_ORDER_WHERE } from "./policy";

const range = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-12-01T00:00:00Z") };

beforeEach(() => {
  db.findMany.mockReset();
  db.queryRaw.mockReset();
});

describe("getPeriodCustomers", () => {
  it("chooses orders by the shared sale rule for the store, and reads nothing when there are none", async () => {
    db.findMany.mockResolvedValue([]);
    const read = await getPeriodCustomers(range, { storeId: "s1", currency: "CAD" });
    const where = db.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ ...REVENUE_ORDER_WHERE, storeId: "s1" });
    expect(where.orderDate).toEqual({ gte: range.from, lt: range.to });
    expect(read.orderCount).toBe(0);
    expect(read.groups.new.customers).toBe(0);
    expect(db.queryRaw).not.toHaveBeenCalled();
  });

  it("splits by first order, keeps unlinked and seed orders apart, and uses the net-sales rule", async () => {
    db.findMany.mockResolvedValue([{ id: "o1" }, { id: "o2" }, { id: "o3" }, { id: "o4" }]);
    db.queryRaw.mockResolvedValue([
      {
        grp: "new",
        customers: 2n,
        guests: 1n,
        orders: 2n,
        measured: 2n,
        net: new Prisma.Decimal("150.5"),
      },
      {
        grp: "returning",
        customers: 1n,
        guests: 0n,
        orders: 1n,
        measured: 1n,
        net: new Prisma.Decimal("80"),
      },
      { grp: "unlinked", customers: 0n, guests: 0n, orders: 1n, measured: 1n, net: null },
      {
        grp: "seed",
        customers: 1n,
        guests: 0n,
        orders: 3n,
        measured: 3n,
        net: new Prisma.Decimal("9"),
      },
    ]);
    const read = await getPeriodCustomers(range, { storeId: "s1", currency: "CAD" });
    expect(read.orderCount).toBe(4);
    expect(read.seedOrders).toBe(3);
    expect(read.groups.new).toEqual({
      customers: 2,
      guests: 1,
      orders: 2,
      ordersMeasured: 2,
      netSales: 150.5,
    });
    expect(read.groups.returning.netSales).toBe(80);
    expect(read.groups.unlinked).toMatchObject({ customers: 0, orders: 1 });
    expect(read.groups.unknown_first_order.orders).toBe(0);

    const sql = db.queryRaw.mock.calls[0]![0] as Prisma.Sql;
    expect(sql.sql).toContain('o."deletedAt" IS NULL');
    expect(sql.sql).toContain('c."firstOrderAt"');
    expect(sql.sql).toContain("total_ex_tax");
    expect(sql.sql).toContain("LEAST(refunded, grand)");
    expect(sql.sql).toContain("net >= 0");
    expect(sql.values).toContainEqual(["o1", "o2", "o3", "o4"]);
    expect(sql.values).toContain("CAD");
    expect(sql.values).toContainEqual(range.from);
  });
});

describe("getFirstOrderCohorts", () => {
  const now = new Date("2027-01-15T12:00:00Z");

  it("lists the twelve complete months before now, oldest first, zeros where no one started", async () => {
    db.findMany.mockResolvedValue([{ id: "o1" }]);
    db.queryRaw.mockResolvedValue([
      {
        month: "2026-03",
        customers: 10n,
        r90: 3n,
        r180: 4n,
        r365: 5n,
        orders: 18n,
        measured: 18n,
        net: new Prisma.Decimal("1200"),
      },
    ]);
    const rows = await getFirstOrderCohorts({
      storeId: "s1",
      currency: "CAD",
      now,
      knownThrough: now,
    });
    expect(rows).toHaveLength(24);
    expect(rows[0]!.month).toBe("2025-01");
    expect(rows[23]!.month).toBe("2026-12");
    const march = rows.find((r) => r.month === "2026-03")!;
    // March ends April 1; 90 and 180 days have passed by January 15, 365 have not.
    expect(march).toMatchObject({ customers: 10, orders: 18, netSales: 1200 });
    expect(march.repeat).toEqual({ 90: 3, 180: 4, 365: null });
    // January 2025 ends February 1, 2025: a year has passed, and no one started.
    expect(rows[0]).toMatchObject({ customers: 0, repeat: { 90: 0, 180: 0, 365: 0 } });
    // December 2026's 90 days have not passed.
    expect(rows[23]!.repeat).toEqual({ 90: null, 180: null, 365: null });

    const where = db.findMany.mock.calls[0]![0].where;
    expect(where).toMatchObject({ ...REVENUE_ORDER_WHERE, storeId: "s1" });
    expect(where.orderDate).toEqual({ gte: new Date("2025-01-01T00:00:00Z") });
    const sql = db.queryRaw.mock.calls[0]![0] as Prisma.Sql;
    expect(sql.sql).toContain('c."storeId"');
    expect(sql.sql).toContain("interval '365 days'");
    expect(sql.values).toContain("seed");
  });

  it("counts a window only once it has passed before the last order sync", async () => {
    db.findMany.mockResolvedValue([]);
    const rows = await getFirstOrderCohorts({
      storeId: "s1",
      currency: "CAD",
      now,
      // Orders synced only to June 1, 2025: January 2025's 90 days (to May 2) have passed, 180 have not.
      knownThrough: new Date("2025-06-01T00:00:00Z"),
    });
    expect(rows[0]!.repeat).toEqual({ 90: 0, 180: null, 365: null });
    expect(db.queryRaw).not.toHaveBeenCalled();
  });
});
