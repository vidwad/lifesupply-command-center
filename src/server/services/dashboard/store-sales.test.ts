import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  CATEGORY_MIX_SIZE,
  STORE_SALES_WINDOW_DAYS,
  storeSalesWindows,
  summariseStoreSales,
} from "./store-sales";

const now = new Date("2026-12-28T15:30:00Z");
const at = (iso: string) => new Date(iso);

describe("the store sales windows", () => {
  it("are thirty whole UTC days ending today, and the thirty before", () => {
    const { previousStart, currentStart } = storeSalesWindows(now);
    expect(STORE_SALES_WINDOW_DAYS).toBe(30);
    expect(currentStart.toISOString()).toBe("2026-11-29T00:00:00.000Z");
    expect(previousStart.toISOString()).toBe("2026-10-30T00:00:00.000Z");
  });
});

describe("summarising store sales", () => {
  it("totals each window, compares them, and fills every day of the current one", () => {
    const summary = summariseStoreSales({
      now,
      orders: [
        // Current window: first instant, a middle day twice, and today.
        { orderDate: at("2026-11-29T00:00:00Z"), grandTotal: 100 },
        { orderDate: at("2026-12-10T09:00:00Z"), grandTotal: 50.5 },
        { orderDate: at("2026-12-10T23:59:59Z"), grandTotal: 49.5 },
        { orderDate: at("2026-12-28T15:00:00Z"), grandTotal: 200 },
        // Earlier window: its first instant and its last.
        { orderDate: at("2026-10-30T00:00:00Z"), grandTotal: 120 },
        { orderDate: at("2026-11-28T23:59:59Z"), grandTotal: 80 },
        // Outside both: ignored.
        { orderDate: at("2026-10-29T23:59:59Z"), grandTotal: 9999 },
        { orderDate: at("2026-12-29T00:00:00Z"), grandTotal: 9999 },
      ],
      categories: [],
    });
    expect(summary).toMatchObject({ windowDays: 30, from: "2026-11-29", to: "2026-12-28" });
    expect(summary.sales).toEqual({ current: 400, previous: 200, deltaPct: 1 });
    expect(summary.orders).toEqual({ current: 4, previous: 2, deltaPct: 1 });
    expect(summary.averageOrder).toEqual({ current: 100, previous: 100, deltaPct: 0 });
    expect(summary.daily).toHaveLength(30);
    expect(summary.daily[0]).toEqual({ date: "2026-11-29", sales: 100, orders: 1 });
    expect(summary.daily.find((day) => day.date === "2026-12-10")).toEqual({
      date: "2026-12-10",
      sales: 100,
      orders: 2,
    });
    expect(summary.daily.at(-1)).toEqual({ date: "2026-12-28", sales: 200, orders: 1 });
    // The days add up to the total, and the earlier window is in no day.
    expect(summary.daily.reduce((sum, day) => sum + day.sales, 0)).toBe(400);
    expect(summary.daily.find((day) => day.date === "2026-12-01")).toEqual({
      date: "2026-12-01",
      sales: 0,
      orders: 0,
    });
  });

  it("states no change against an empty earlier window, and zeros with no orders at all", () => {
    const first = summariseStoreSales({
      now,
      orders: [{ orderDate: at("2026-12-20T10:00:00Z"), grandTotal: 75 }],
      categories: [],
    });
    expect(first.sales).toEqual({ current: 75, previous: 0, deltaPct: null });
    expect(first.orders.deltaPct).toBeNull();
    expect(first.averageOrder).toEqual({ current: 75, previous: 0, deltaPct: null });

    const none = summariseStoreSales({ now, orders: [], categories: [] });
    expect(none.sales.current).toBe(0);
    expect(none.averageOrder.current).toBe(0);
    expect(none.daily).toHaveLength(30);
    expect(none.categoryMix).toEqual([]);
  });

  it("ranks categories, sums the rest as Other, and names what has no category", () => {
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
        { name: "Gloves", sales: 30 },
        { name: "Masks", sales: 20 },
        // Nothing sold, or a net-negative line: not a category of sales.
        { name: "Returns", sales: 0 },
        { name: "Credits", sales: -25 },
      ],
    });
    expect(CATEGORY_MIX_SIZE).toBe(5);
    expect(summary.categoryMix.map((row) => [row.name, row.sales])).toEqual([
      ["Wound Care", 500],
      ["Diagnostics", 200],
      ["Uncategorised", 150],
      ["Mobility", 60],
      ["Bath Safety", 40],
      ["Other", 50],
    ]);
    expect(summary.categoryMix[0]!.share).toBe(0.5);
    expect(summary.categoryMix.reduce((sum, row) => sum + row.share, 0)).toBeCloseTo(1, 10);
    // Five or fewer categories: no "Other" row.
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

describe("where the figures come from", () => {
  const read = (path: string) => readFileSync(join(__dirname, path), "utf8");

  it("counts orders by the one sale rule, and derives no profit or margin", () => {
    const source = read("store-sales.ts");
    expect(source.match(/\.\.\.SALE_ORDER_WHERE/g)).toHaveLength(2);
    const code = source.replace(/\/\*[\s\S]*?\*\//g, "").replace(/\/\/.*$/gm, "");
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
