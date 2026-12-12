/**
 * The replenishment arithmetic is pure (MKT-01 WP-01, WP-02); the loader's
 * one query is asserted by shape: bounded by store and orderDate, the sale
 * rule applied, narrowed before rows leave the database, capped, read-only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { OrderStatus, PaymentStatus } from "@prisma/client";
import { describe, expect, it } from "vitest";

import {
  buildReplenishmentCandidates,
  confidenceFor,
  median,
  purchaseRowsFromOrders,
  purchaseRowsSql,
  replenishmentWindowStart,
  REPLENISHMENT_ROW_LIMIT,
  REPLENISHMENT_WINDOW_MONTHS,
  type PurchaseRow,
  type PurchaseSourceOrder,
} from "./replenishment";

const source = readFileSync(join(__dirname, "replenishment.ts"), "utf8").replace(/\r\n/g, "\n");

const DAY = 86_400_000;
const t0 = Date.UTC(2026, 0, 1);
const at = (days: number) => new Date(t0 + days * DAY);
const row = (customerId: string, productId: string, days: number): PurchaseRow => ({
  customerId,
  productId,
  orderDate: at(days),
});

describe("median", () => {
  it("takes the middle value, or the mean of the two middle values", () => {
    expect(median([110, 100, 120])).toBe(110);
    expect(median([100, 120])).toBe(110);
    expect(median([7])).toBe(7);
  });
});

describe("confidenceFor", () => {
  it("is low with one gap, high with a tight spread, medium otherwise", () => {
    expect(confidenceFor([90], 90)).toBe("low");
    // Spread 20 / 110 = 18% < 25%.
    expect(confidenceFor([100, 110, 120], 110)).toBe("high");
    // Spread 60 / 100 = 60%.
    expect(confidenceFor([70, 100, 130], 100)).toBe("medium");
    // Exactly a quarter is not under a quarter.
    expect(confidenceFor([90, 100, 115], 100)).toBe("medium");
  });
});

describe("buildReplenishmentCandidates", () => {
  it("WP-01: three purchases 100, 110 and 120 days apart give a 110-day median and dueAt = last + 110", () => {
    const rows = [
      row("c1", "p1", 0),
      row("c1", "p1", 100),
      row("c1", "p1", 210),
      row("c1", "p1", 330),
    ];
    const [candidate, ...rest] = buildReplenishmentCandidates(rows);
    expect(rest).toEqual([]);
    expect(candidate).toEqual({
      customerId: "c1",
      productId: "p1",
      lastPurchaseAt: at(330),
      medianGapDays: 110,
      dueAt: at(440),
      confidence: "high",
    });
  });

  it("needs two purchases of the same product by the same customer", () => {
    expect(buildReplenishmentCandidates([row("c1", "p1", 0)])).toEqual([]);
    // Different products, different customers: no pair.
    expect(
      buildReplenishmentCandidates([row("c1", "p1", 0), row("c1", "p2", 50), row("c2", "p1", 60)]),
    ).toEqual([]);
    const [two] = buildReplenishmentCandidates([row("c1", "p1", 0), row("c1", "p1", 45)]);
    expect(two).toMatchObject({ medianGapDays: 45, confidence: "low", dueAt: at(90) });
  });

  it("collapses the same product bought twice in one order or on one UTC day into one purchase", () => {
    // Two lines on one order, then a split shipment the same afternoon: one purchase.
    const sameDay = [
      row("c1", "p1", 0),
      row("c1", "p1", 0),
      { customerId: "c1", productId: "p1", orderDate: new Date(t0 + 15 * 3_600_000) },
    ];
    expect(buildReplenishmentCandidates(sameDay)).toEqual([]);
    const [one] = buildReplenishmentCandidates([...sameDay, row("c1", "p1", 30)]);
    expect(one).toMatchObject({ medianGapDays: 30, confidence: "low" });
  });

  it("rounds a fractional median to whole days and orders by due date", () => {
    const rows = [
      row("c2", "p1", 0),
      row("c2", "p1", 31),
      row("c2", "p1", 61), // gaps 31, 30 -> median 30.5 -> 31
      row("c1", "p1", 0),
      row("c1", "p1", 20),
    ];
    const candidates = buildReplenishmentCandidates(rows);
    expect(candidates.map((c) => [c.customerId, c.medianGapDays])).toEqual([
      ["c1", 20],
      ["c2", 31],
    ]);
    expect(candidates[1]!.dueAt).toEqual(at(92));
  });

  it("carries nothing but identifiers, dates, a gap and a confidence", () => {
    const [candidate] = buildReplenishmentCandidates([row("c1", "p1", 0), row("c1", "p1", 10)]);
    expect(Object.keys(candidate!).sort()).toEqual([
      "confidence",
      "customerId",
      "dueAt",
      "lastPurchaseAt",
      "medianGapDays",
      "productId",
    ]);
  });
});

describe("purchaseRowsFromOrders", () => {
  const sale = (
    days: number,
    overrides: Partial<PurchaseSourceOrder> = {},
  ): PurchaseSourceOrder => ({
    customerId: "c1",
    status: OrderStatus.completed,
    paymentStatus: PaymentStatus.paid,
    orderDate: at(days),
    items: [{ productId: "p1" }],
    ...overrides,
  });

  it("WP-02: a cancelled or refunded order in the sequence creates no pair", () => {
    const orders = [
      sale(0),
      sale(50, { status: OrderStatus.cancelled }),
      sale(60, { paymentStatus: PaymentStatus.refunded }),
      sale(70, { status: OrderStatus.refunded }),
      sale(80, { paymentStatus: PaymentStatus.failed }),
      sale(100),
    ];
    const rows = purchaseRowsFromOrders(orders);
    expect(rows.map((r) => r.orderDate)).toEqual([at(0), at(100)]);
    const [candidate] = buildReplenishmentCandidates(rows);
    // The gap is 100 days between the two sales, not 50 to the cancelled order.
    expect(candidate).toMatchObject({ medianGapDays: 100, confidence: "low", dueAt: at(200) });
  });

  it("keeps a sale awaiting payment, and drops guest orders and lines without a product", () => {
    expect(
      purchaseRowsFromOrders([sale(0, { paymentStatus: PaymentStatus.pending })]),
    ).toHaveLength(1);
    expect(purchaseRowsFromOrders([sale(0, { customerId: null })])).toEqual([]);
    expect(purchaseRowsFromOrders([sale(0, { items: [{ productId: null }] })])).toEqual([]);
  });
});

describe("replenishmentWindowStart", () => {
  it("is 24 months before now", () => {
    expect(REPLENISHMENT_WINDOW_MONTHS).toBe(24);
    expect(replenishmentWindowStart(new Date("2026-12-09T15:00:00Z")).toISOString()).toBe(
      "2024-12-09T15:00:00.000Z",
    );
  });
});

describe("query shape", () => {
  const since = new Date("2024-12-09T15:00:00Z");
  const flat = (sql: string) => sql.replace(/\s+/g, " ");

  it("is bounded by store and orderDate, applies the sale rule, narrows to repeat pairs and is capped", () => {
    const query = purchaseRowsSql({ storeId: "store-1", since, limit: REPLENISHMENT_ROW_LIMIT });
    const text = flat(query.text);
    expect(text).toContain(`WHERE o."storeId" = $1 AND o."orderDate" >= $2`);
    expect(text).toContain(
      `AND o."customerId" IS NOT NULL AND o."deletedAt" IS NULL AND i."productId" IS NOT NULL`,
    );
    // Seed rows never count (release review of PR #300).
    expect(text).toContain(`AND COALESCE(o."sourceSystem", '') <> 'seed'`);
    expect(text).toContain(`o.status NOT IN ('cancelled', 'refunded')`);
    expect(text).toContain(`o."paymentStatus" NOT IN ('failed', 'refunded')`);
    // Distinct purchases are fenced, counted per customer-product, and filtered before leaving.
    expect(text).toContain(`SELECT DISTINCT o."customerId"`);
    expect(text).toContain(`OFFSET 0 ) p`);
    expect(text).toContain(
      `count(*) OVER (PARTITION BY p."customerId", p."productId") AS purchases`,
    );
    expect(text).toContain(`WHERE r.purchases >= 2`);
    expect(text).toContain(`LIMIT $3`);
    expect(query.values).toEqual(["store-1", since, REPLENISHMENT_ROW_LIMIT]);
    // Identifiers and dates only: no email, name or product text leaves the database.
    expect(text).not.toMatch(/email|firstName|lastName|companyName|productName|\bname\b/i);
  });

  it("runs one read-only query, never a per-customer loop, and does not cache or warm itself", () => {
    expect(source.match(/\$queryRaw/g)).toHaveLength(1);
    expect(source).not.toMatch(/\$executeRaw|\.update\(|\.create\(|\.delete|\.upsert\(|findMany/);
    expect(source).not.toContain("Promise.all");
    expect(source).not.toMatch(/mailchimp|fetch\(/i);
  });
});
