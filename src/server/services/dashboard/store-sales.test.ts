import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  orders: [] as Record<string, unknown>[],
  calls: [] as { table: string; args: Record<string, unknown> }[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    order: {
      findMany: vi.fn(async (args: Record<string, unknown>) => {
        db.calls.push({ table: "order", args });
        return db.orders;
      }),
    },
    orderItem: {
      groupBy: vi.fn(async (args: Record<string, unknown>) => {
        db.calls.push({ table: "orderItem", args });
        return [
          { productId: "p1", _sum: { lineSubtotal: 300 } },
          { productId: "p2", _sum: { lineSubtotal: 100 } },
          { productId: "gone", _sum: { lineSubtotal: 50 } },
        ];
      }),
    },
    product: {
      findMany: vi.fn(async (args: Record<string, unknown>) => {
        db.calls.push({ table: "product", args });
        return [
          { id: "p1", category: { name: "Wound Care" } },
          { id: "p2", category: null },
        ];
      }),
    },
  },
}));

import {
  CATEGORY_MIX_SIZE,
  loadStoreSales,
  OTHER_CATEGORIES_LABEL,
  primaryCurrency,
  STORE_SALES_WINDOW_DAYS,
  storeSalesWindows,
  summariseStoreSales,
} from "./store-sales";

const now = new Date("2026-12-28T15:30:00Z");
const at = (iso: string) => new Date(iso);
const cad = (iso: string, grandTotal: number) => ({
  orderDate: at(iso),
  grandTotal,
  currency: "CAD",
});

describe("the store sales windows", () => {
  it("are thirty complete UTC days ending yesterday, and the thirty before", () => {
    const { previousStart, currentStart, end } = storeSalesWindows(now);
    expect(STORE_SALES_WINDOW_DAYS).toBe(30);
    expect(end.toISOString()).toBe("2026-12-28T00:00:00.000Z");
    expect(currentStart.toISOString()).toBe("2026-11-28T00:00:00.000Z");
    expect(previousStart.toISOString()).toBe("2026-10-29T00:00:00.000Z");
  });
});

describe("summarising store sales", () => {
  it("totals each window, compares them, and fills every day of the current one", () => {
    const summary = summariseStoreSales({
      now,
      orders: [
        // Current window: first instant, a middle day twice, and its last instant.
        cad("2026-11-28T00:00:00Z", 100),
        cad("2026-12-10T09:00:00Z", 50.5),
        cad("2026-12-10T23:59:59Z", 49.5),
        cad("2026-12-27T23:59:59Z", 200),
        // Earlier window: its first instant and its last.
        cad("2026-10-29T00:00:00Z", 120),
        cad("2026-11-27T23:59:59Z", 80),
        // Outside both: before the earlier window, and today (a partial day).
        cad("2026-10-28T23:59:59Z", 9999),
        cad("2026-12-28T00:00:00Z", 9999),
        cad("2026-12-28T15:00:00Z", 9999),
      ],
      categories: [],
    });
    expect(summary).toMatchObject({
      windowDays: 30,
      from: "2026-11-28",
      to: "2026-12-27",
      currency: "CAD",
      otherCurrencies: [],
    });
    expect(summary.sales).toEqual({ current: 400, previous: 200, deltaPct: 1 });
    expect(summary.orders).toEqual({ current: 4, previous: 2, deltaPct: 1 });
    expect(summary.averageOrder).toEqual({ current: 100, previous: 100, deltaPct: 0 });
    expect(summary.daily).toHaveLength(30);
    expect(summary.daily[0]).toEqual({ date: "2026-11-28", sales: 100, orders: 1 });
    expect(summary.daily.find((day) => day.date === "2026-12-10")).toEqual({
      date: "2026-12-10",
      sales: 100,
      orders: 2,
    });
    expect(summary.daily.at(-1)).toEqual({ date: "2026-12-27", sales: 200, orders: 1 });
    // The days add up to the total, and the earlier window is in no day.
    expect(summary.daily.reduce((sum, day) => sum + day.sales, 0)).toBe(400);
    expect(summary.daily.reduce((sum, day) => sum + day.orders, 0)).toBe(4);
  });

  it("rounds money to cents, once, at the end", () => {
    const summary = summariseStoreSales({
      now,
      orders: [
        cad("2026-12-01T10:00:00Z", 0.1),
        cad("2026-12-01T11:00:00Z", 0.2),
        cad("2026-12-02T11:00:00Z", 10.005),
        cad("2026-11-01T11:00:00Z", 33.333),
      ],
      categories: [{ name: "A", sales: 0.1 + 0.2 }],
    });
    expect(summary.sales.current).toBe(10.31);
    expect(summary.sales.previous).toBe(33.33);
    expect(summary.averageOrder.current).toBe(3.44);
    expect(summary.daily.find((day) => day.date === "2026-12-01")!.sales).toBe(0.3);
    expect(summary.categoryMix[0]!.sales).toBe(0.3);
  });

  it("states no change against an empty earlier window, and zeros with no orders at all", () => {
    const first = summariseStoreSales({
      now,
      orders: [cad("2026-12-20T10:00:00Z", 75)],
      categories: [],
    });
    expect(first.sales).toEqual({ current: 75, previous: 0, deltaPct: null });
    expect(first.orders.deltaPct).toBeNull();
    expect(first.averageOrder).toEqual({ current: 75, previous: 0, deltaPct: null });

    const none = summariseStoreSales({ now, orders: [], categories: [] });
    expect(none.currency).toBeNull();
    expect(none.sales.current).toBe(0);
    expect(none.averageOrder.current).toBe(0);
    expect(none.daily).toHaveLength(30);
    expect(none.categoryMix).toEqual([]);
  });

  it("never adds two currencies together: it states one and names the rest", () => {
    const orders = [
      cad("2026-12-01T10:00:00Z", 100),
      cad("2026-12-02T10:00:00Z", 100),
      { orderDate: at("2026-12-03T10:00:00Z"), grandTotal: 5000, currency: "USD" },
      { orderDate: at("2026-11-03T10:00:00Z"), grandTotal: 7000, currency: "EUR" },
      // Out of both windows: its currency is not even named.
      { orderDate: at("2026-01-03T10:00:00Z"), grandTotal: 1, currency: "GBP" },
    ];
    expect(primaryCurrency(orders, now)).toEqual({ currency: "CAD", others: ["EUR", "USD"] });
    const summary = summariseStoreSales({ now, orders, categories: [] });
    expect(summary).toMatchObject({ currency: "CAD", otherCurrencies: ["EUR", "USD"] });
    expect(summary.sales).toEqual({ current: 200, previous: 0, deltaPct: null });
    expect(summary.orders.current).toBe(2);
    // A tie goes to the alphabetically first, so the choice does not flip between loads.
    expect(
      primaryCurrency(
        [
          { orderDate: at("2026-12-01T10:00:00Z"), currency: "USD" },
          { orderDate: at("2026-12-01T10:00:00Z"), currency: "CAD" },
        ],
        now,
      ),
    ).toEqual({ currency: "CAD", others: ["USD"] });
  });

  it("ranks categories, sums the rest under a label of its own, and names what has no category", () => {
    const tail = Array.from({ length: 4 }, (_, i) => ({ name: `Tail ${i}`, sales: 10 - i }));
    const summary = summariseStoreSales({
      now,
      orders: [],
      categories: [
        { name: "Wound Care", sales: 400 },
        { name: "Wound Care", sales: 100 },
        { name: "Diagnostics", sales: 200 },
        { name: null, sales: 100 },
        { name: "  ", sales: 50 },
        { name: "Mobility", sales: 60 },
        { name: "Bath Safety", sales: 40 },
        // A store category really called "Other" keeps its name and its own row.
        { name: "Other", sales: 36 },
        // Equal sales: by name.
        { name: "Masks", sales: 30 },
        { name: "Gloves", sales: 30 },
        ...tail,
        // Nothing sold, or a net-negative line: not a category of sales.
        { name: "Returns", sales: 0 },
        { name: "Credits", sales: -25 },
      ],
    });
    expect(CATEGORY_MIX_SIZE).toBe(8);
    expect(summary.categoryMix.map((row) => [row.name, row.sales])).toEqual([
      ["Wound Care", 500],
      ["Diagnostics", 200],
      ["Uncategorised", 150],
      ["Mobility", 60],
      ["Bath Safety", 40],
      ["Other", 36],
      ["Gloves", 30],
      ["Masks", 30],
      [OTHER_CATEGORIES_LABEL, 34],
    ]);
    expect(new Set(summary.categoryMix.map((row) => row.name)).size).toBe(9);
    expect(summary.categoryMix[0]!.share).toBeCloseTo(500 / 1080, 10);
    expect(summary.categoryMix.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 10);
    // Eight or fewer categories: no summed row.
    const few = summariseStoreSales({
      now,
      orders: [],
      categories: [
        { name: "A", sales: 2 },
        { name: "B", sales: 1 },
      ],
    });
    expect(few.categoryMix.map((row) => row.name)).toEqual(["A", "B"]);
  });
});

describe("loading store sales", () => {
  beforeEach(() => {
    db.calls = [];
    db.orders = [
      { orderDate: at("2026-12-05T10:00:00Z"), grandTotal: 250, currency: "CAD" },
      { orderDate: at("2026-11-05T10:00:00Z"), grandTotal: 125, currency: "CAD" },
      { orderDate: at("2026-12-06T10:00:00Z"), grandTotal: 999, currency: "USD" },
    ];
  });

  it("reads sale orders of both windows, not seed rows, and product lines of the current window in the stated currency", async () => {
    const summary = await loadStoreSales(now);
    expect(db.calls.map((call) => call.table)).toEqual(["order", "orderItem", "product"]);

    const orderWhere = db.calls[0]!.args.where as Record<string, unknown>;
    expect(orderWhere).toMatchObject({
      deletedAt: null,
      status: { notIn: expect.arrayContaining(["cancelled"]) },
      paymentStatus: { notIn: expect.arrayContaining(["refunded"]) },
      orderDate: { gte: at("2026-10-29T00:00:00Z"), lt: at("2026-12-28T00:00:00Z") },
      OR: [{ sourceSystem: null }, { sourceSystem: { not: "seed" } }],
    });

    const lines = db.calls[1]!.args as {
      by: string[];
      where: { productId: unknown; order: Record<string, unknown> };
      _sum: Record<string, boolean>;
    };
    expect(lines.by).toEqual(["productId"]);
    expect(lines._sum).toEqual({ lineSubtotal: true });
    expect(lines.where.order).toMatchObject({
      deletedAt: null,
      currency: "CAD",
      orderDate: { gte: at("2026-11-28T00:00:00Z"), lt: at("2026-12-28T00:00:00Z") },
      OR: [{ sourceSystem: null }, { sourceSystem: { not: "seed" } }],
    });
    expect(db.calls[2]!.args.where).toEqual({ id: { in: ["p1", "p2", "gone"] } });

    expect(summary).toMatchObject({ currency: "CAD", otherCurrencies: ["USD"] });
    expect(summary.sales).toEqual({ current: 250, previous: 125, deltaPct: 1 });
    // A listing with no category, and one no longer on record, are both "Uncategorised".
    expect(summary.categoryMix.map((row) => [row.name, row.sales])).toEqual([
      ["Wound Care", 300],
      ["Uncategorised", 150],
    ]);
  });

  it("asks for no product lines when there are no orders", async () => {
    db.orders = [];
    const summary = await loadStoreSales(now);
    expect(db.calls.map((call) => call.table)).toEqual(["order"]);
    expect(summary).toMatchObject({ currency: null, categoryMix: [] });
  });
});

describe("where the figures come from", () => {
  const read = (path: string) => readFileSync(join(__dirname, path), "utf8");

  it("counts orders by the one sale rule, and derives no profit or margin", () => {
    const source = read("store-sales.ts");
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
    expect(code.match(/\.\.\.SALE_ORDER_WHERE/g)).toHaveLength(1);
    expect(code.match(/storeSaleOrdersWhere\(/g)).toHaveLength(3);
    expect(code).not.toMatch(/estimatedGrossProfit|costPrice|margin|\$queryRaw/i);
  });

  it("is loaded inside the dashboard's shared load, after the other heavy reads", () => {
    const loader = read("index.ts");
    const products = loader.indexOf("await loadProducts();");
    const storeSales = loader.indexOf("await loadStoreSales(now);");
    expect(products).toBeGreaterThan(-1);
    expect(storeSales).toBeGreaterThan(products);
    expect(loader.match(/loadStoreSales\(/g)).toHaveLength(1);
  });
});
