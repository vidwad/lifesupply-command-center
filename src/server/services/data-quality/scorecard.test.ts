/**
 * The scorecard's arithmetic and assembly are pure; its queries are asserted
 * by shape: bounded by orderDate, sale rule applied, sequential (no
 * Promise.all), and read-only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  assembleScorecard,
  backlogSql,
  freshnessSql,
  lineMonthSql,
  orderMonthSql,
  rate,
  scorecardWindowStart,
  SCORECARD_MONTHS,
} from "./scorecard";

const source = readFileSync(join(__dirname, "scorecard.ts"), "utf8");

describe("scorecardWindowStart", () => {
  it("starts at the first UTC day of the month five months before the current one", () => {
    expect(SCORECARD_MONTHS).toBe(6);
    expect(scorecardWindowStart(new Date("2026-12-09T15:00:00Z")).toISOString()).toBe(
      "2026-07-01T00:00:00.000Z",
    );
    // Crosses the year boundary.
    expect(scorecardWindowStart(new Date("2027-02-01T00:00:00Z")).toISOString()).toBe(
      "2026-09-01T00:00:00.000Z",
    );
  });
});

describe("rate", () => {
  it("is null, not zero, when nothing was counted", () => {
    expect(rate(0, 0)).toBeNull();
    expect(rate(0, 4)).toBe(0);
    expect(rate(3, 4)).toBe(0.75);
  });
});

describe("assembleScorecard", () => {
  const now = new Date("2026-12-09T15:00:00Z");
  const stores = [
    { id: "ls", name: "LifeSupply.ca" },
    { id: "wm", name: "WellmartMedical.com" },
    { id: "bw", name: "Balkowitsch" },
  ];

  it("joins orders, lines, freshness and backlog per store-month, newest month first", () => {
    const card = assembleScorecard({
      computedAt: now,
      windowStart: scorecardWindowStart(now),
      stores,
      orderRows: [
        {
          storeId: "ls",
          month: "2026-10",
          allOrders: 120,
          saleOrders: 100,
          saleOrdersWithCustomer: 44,
          saleOrdersWithLines: 100,
          incompleteOrders: 2,
          awaitingPaymentOrders: 5,
          disputedOrders: 7,
        },
        {
          storeId: "ls",
          month: "2026-11",
          allOrders: 60,
          saleOrders: 50,
          saleOrdersWithCustomer: 25,
          saleOrdersWithLines: 50,
          incompleteOrders: 0,
          awaitingPaymentOrders: 1,
          disputedOrders: 0,
        },
        {
          storeId: "wm",
          month: "2026-11",
          allOrders: 8,
          saleOrders: 8,
          saleOrdersWithCustomer: 1,
          saleOrdersWithLines: 2,
          incompleteOrders: 0,
          awaitingPaymentOrders: 0,
          disputedOrders: 0,
        },
      ],
      lineRows: [
        {
          storeId: "ls",
          month: "2026-10",
          lines: 400,
          linesWithProduct: 392,
          linesWithVariant: 390,
          linesWithCost: 1,
        },
      ],
      freshnessRows: [
        { storeId: "ls", syncType: "orders.full", lastStartedAt: new Date("2026-11-17T04:00:00Z") },
        {
          storeId: "ls",
          syncType: "customers.incremental",
          lastStartedAt: new Date("2026-11-17T05:00:00Z"),
        },
      ],
      backlogRows: [{ storeId: "ls", registeredUnlinked: 2621, linkableNow: 0, guestUnlinked: 52 }],
    });

    expect(card.computedAt).toBe("2026-12-09T15:00:00.000Z");
    expect(card.windowStart).toBe("2026-07-01T00:00:00.000Z");
    expect(card.stores.map((s) => s.storeName)).toEqual([
      "LifeSupply.ca",
      "WellmartMedical.com",
      "Balkowitsch",
    ]);

    const ls = card.stores[0]!;
    expect(ls.months.map((m) => m.month)).toEqual(["2026-11", "2026-10"]);
    const oct = ls.months[1]!;
    expect(oct).toMatchObject({
      saleOrders: 100,
      allOrders: 120,
      ordersWithLines: 100,
      lineCoverage: 1,
      customerLinkRate: 0.44,
      lines: 400,
      productLinkRate: 0.98,
      variantLinkRate: 0.975,
      costKnownRate: 0.0025,
      inFlightOrders: 5,
      disputedOrders: 7,
      incompleteOrders: 2,
    });
    // November has no line row: the line rates are unknown, not zero.
    const nov = ls.months[0]!;
    expect(nov.lines).toBe(0);
    expect(nov.productLinkRate).toBeNull();
    expect(nov.costKnownRate).toBeNull();
    expect(ls.freshness.lastSuccessfulRunByType).toEqual({
      "orders.full": "2026-11-17T04:00:00.000Z",
      "customers.incremental": "2026-11-17T05:00:00.000Z",
    });
    expect(ls.backlog).toEqual({
      storeId: "ls",
      registeredUnlinked: 2621,
      linkableNow: 0,
      guestUnlinked: 52,
    });

    // Wellmart: partial line coverage, no freshness, zero backlog defaults.
    const wm = card.stores[1]!;
    expect(wm.months[0]!.lineCoverage).toBe(0.25);
    expect(wm.months[0]!.customerLinkRate).toBe(0.125);
    expect(wm.freshness.lastSuccessfulRunByType).toEqual({});
    expect(wm.backlog.registeredUnlinked).toBe(0);

    // A store with nothing in the window still appears, with no months.
    expect(card.stores[2]!.months).toEqual([]);
  });

  it("never divides by zero", () => {
    const card = assembleScorecard({
      computedAt: now,
      windowStart: scorecardWindowStart(now),
      stores,
      orderRows: [
        {
          storeId: "ls",
          month: "2026-12",
          allOrders: 3,
          saleOrders: 0,
          saleOrdersWithCustomer: 0,
          saleOrdersWithLines: 0,
          incompleteOrders: 3,
          awaitingPaymentOrders: 0,
          disputedOrders: 0,
        },
      ],
      lineRows: [],
      freshnessRows: [],
      backlogRows: [],
    });
    const m = card.stores[0]!.months[0]!;
    expect(m.lineCoverage).toBeNull();
    expect(m.customerLinkRate).toBeNull();
    expect(m.allOrders).toBe(3);
  });
});

describe("query shape", () => {
  const since = new Date("2026-07-01T00:00:00Z");
  const flat = (sql: string) => sql.replace(/\s+/g, " ");

  it("bounds every order and line query by orderDate and applies the sale rule", () => {
    const orders = flat(orderMonthSql(since).text);
    // Retired orders (DAT-01q) are in no month.
    expect(orders).toContain(
      `WHERE o."orderDate" >= $1 AND o."deletedAt" IS NULL OFFSET 0 ) x GROUP BY 1, 2`,
    );
    expect(orders).toContain(`o.status NOT IN ('cancelled', 'refunded')`);
    expect(orders).toContain(`o."paymentStatus" NOT IN ('failed', 'refunded')`);
    expect(orders).toContain(`x.bc_status = '7'`);
    expect(orders).toContain(`x.bc_status = '13'`);
    expect(orders).toContain(`x.bc_status = '0'`);
    expect(orderMonthSql(since).values).toEqual([since]);
    // A naked timestamp column: no AT TIME ZONE, or the month would follow the session TimeZone.
    expect(orders).toContain(`date_trunc('month', o."orderDate")`);
    expect(orders).not.toContain("AT TIME ZONE");
    expect(flat(lineMonthSql(since).text)).not.toContain("AT TIME ZONE");

    const lines = flat(lineMonthSql(since).text);
    expect(lines).toContain(
      `WHERE o."orderDate" >= $1 AND o."deletedAt" IS NULL AND (o.status NOT IN`,
    );
    expect(lines).toContain(`FILTER (WHERE i."unitCost" > 0)`);
    expect(lines).not.toContain(`IS NOT NULL)::int AS "linesWithCost"`);
  });

  it("reads freshness from successful runs only, and the backlog by the relink's own key", () => {
    expect(flat(freshnessSql().text)).toContain(
      `WHERE l.status = 'success' AND c."storeId" IS NOT NULL`,
    );
    const backlog = flat(backlogSql().text);
    expect(backlog).toContain(`c."sourceId" = o.metadata -> 'bcRaw' ->> 'customer_id'`);
    expect(backlog).toContain(`c."storeId" = o."storeId"`);
    expect(backlog).toContain(`WHERE o."customerId" IS NULL`);
  });

  it("is warmed last at process start, after the product sales figures", () => {
    const instrumentation = readFileSync(join(__dirname, "../../../instrumentation.ts"), "utf8");
    const sales = instrumentation.indexOf("await warmProductSales();");
    const scorecard = instrumentation.indexOf("await warmDataQualityScorecard();");
    expect(sales).toBeGreaterThan(-1);
    expect(scorecard).toBeGreaterThan(sales);
  });

  it("runs its queries one after another and only reads", () => {
    expect(source).not.toContain("Promise.all");
    expect(source).not.toMatch(/\$executeRaw|\.update\(|\.create\(|\.delete|\.upsert\(/);
    expect(source).toContain("staleWhileRevalidate: true");
  });
});
