/**
 * Replenishment candidates (MKT-01, December 2026): when a customer who has
 * bought the same product more than once is likely to buy it again, derived
 * from purchase cadence alone. Read-only; nothing here writes, sends or
 * exports.
 *
 * A purchase is a sale order (the shared sale rule: cancelled, refunded,
 * declined and fully refunded orders are not sales) by a linked customer
 * whose lines include the product. Two lines of the same product on one
 * order are one purchase, and so are two orders of it on the same UTC day:
 * a split shipment is not a cycle. Consecutive purchases form pairs; the
 * median of a customer-product's gaps is its cadence, and the next purchase
 * is expected one cadence after the last.
 *
 * Confidence is "high" with three or more purchases whose gaps spread less
 * than a quarter of the median, "medium" with three or more otherwise, and
 * "low" with exactly two (one gap, which is only a guess at a cycle).
 *
 * The product tells us nothing but its own cadence. Nothing here reads a
 * product's name, category or description, and nothing downstream may infer
 * a health condition or treatment from what was bought (docs/45 DP-7). The
 * DTO carries identifiers and dates only: no email, no name.
 *
 * Performance (docs/44): one raw query per store, bounded by `orderDate` to
 * the last 24 months, narrowed to the customer-products with at least two
 * purchases before any row leaves the database, and capped by LIMIT. There
 * is no per-customer loop against the database; the arithmetic is pure and
 * runs over the rows in memory.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";
import {
  countsAsSale,
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
  type SaleRuleInput,
} from "@/server/services/orders/sale-rule";

/** Months of order history the loader reads. */
export const REPLENISHMENT_WINDOW_MONTHS = 24;
/** The most purchase rows one load returns. Low thousands are expected. */
export const REPLENISHMENT_ROW_LIMIT = 50_000;
/** Gap spread below this share of the median reads as a steady cycle. */
export const HIGH_CONFIDENCE_SPREAD = 0.25;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ReplenishmentConfidence = "high" | "medium" | "low";

export type ReplenishmentCandidate = {
  customerId: string;
  productId: string;
  lastPurchaseAt: Date;
  /** Median of the gaps between consecutive purchases, whole days. */
  medianGapDays: number;
  /** `lastPurchaseAt` plus the median gap. */
  dueAt: Date;
  confidence: ReplenishmentConfidence;
};

/** One purchase of a product by a customer: the loader's row shape. */
export type PurchaseRow = {
  customerId: string;
  productId: string;
  orderDate: Date;
};

/** An order as the loader sees it, for fixtures and tests. */
export type PurchaseSourceOrder = SaleRuleInput & {
  customerId: string | null;
  orderDate: Date;
  items: readonly { productId: string | null }[];
};

/**
 * Pure: the same selection the SQL makes, over in-memory orders. A linked
 * customer, a sale under the shared rule, lines with a product; everything
 * else yields no row.
 */
export function purchaseRowsFromOrders(orders: readonly PurchaseSourceOrder[]): PurchaseRow[] {
  const rows: PurchaseRow[] = [];
  for (const order of orders) {
    if (!order.customerId || !countsAsSale(order)) continue;
    for (const item of order.items) {
      if (!item.productId) continue;
      rows.push({
        customerId: order.customerId,
        productId: item.productId,
        orderDate: order.orderDate,
      });
    }
  }
  return rows;
}

/** Pure: the median of a non-empty list. */
export function median(values: readonly number[]): number {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Pure: the confidence rule, from the gaps of one customer-product. */
export function confidenceFor(gaps: readonly number[], medianGap: number): ReplenishmentConfidence {
  const purchases = gaps.length + 1;
  if (purchases < 3) return "low";
  const spread = (Math.max(...gaps) - Math.min(...gaps)) / medianGap;
  return spread < HIGH_CONFIDENCE_SPREAD ? "high" : "medium";
}

function utcDay(date: Date): number {
  return Math.floor(date.getTime() / DAY_MS);
}

/**
 * Pure: candidates from purchase rows, in any order. Rows of the same
 * customer, product and UTC day collapse into one purchase; a customer-
 * product with fewer than two purchases yields nothing.
 */
export function buildReplenishmentCandidates(
  rows: readonly PurchaseRow[],
): ReplenishmentCandidate[] {
  const byPair = new Map<string, { customerId: string; productId: string; days: Set<number> }>();
  for (const row of rows) {
    const key = `${row.customerId}|${row.productId}`;
    let pair = byPair.get(key);
    if (!pair) {
      pair = { customerId: row.customerId, productId: row.productId, days: new Set() };
      byPair.set(key, pair);
    }
    pair.days.add(utcDay(row.orderDate));
  }

  const candidates: ReplenishmentCandidate[] = [];
  for (const pair of byPair.values()) {
    if (pair.days.size < 2) continue;
    const days = [...pair.days].sort((a, b) => a - b);
    const gaps: number[] = [];
    for (let i = 1; i < days.length; i += 1) gaps.push(days[i]! - days[i - 1]!);
    const medianGapDays = Math.round(median(gaps));
    if (medianGapDays <= 0) continue;
    const lastPurchaseAt = new Date(days[days.length - 1]! * DAY_MS);
    candidates.push({
      customerId: pair.customerId,
      productId: pair.productId,
      lastPurchaseAt,
      medianGapDays,
      dueAt: new Date(lastPurchaseAt.getTime() + medianGapDays * DAY_MS),
      confidence: confidenceFor(gaps, medianGapDays),
    });
  }
  return candidates.sort(
    (a, b) =>
      a.dueAt.getTime() - b.dueAt.getTime() ||
      a.customerId.localeCompare(b.customerId) ||
      a.productId.localeCompare(b.productId),
  );
}

/** Pure: the first instant of the window, `months` before `now`. */
export function replenishmentWindowStart(now: Date, months = REPLENISHMENT_WINDOW_MONTHS): Date {
  const start = new Date(now.getTime());
  start.setUTCMonth(start.getUTCMonth() - months);
  return start;
}

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

/**
 * The single query: distinct (customer, product, order date) purchases of
 * sale orders in the store and window, kept only where the customer bought
 * the product at least twice, ordered so each customer-product's purchases
 * are contiguous. OFFSET 0 fences the distinct set so the window count runs
 * over it rather than over the joined rows.
 */
export function purchaseRowsSql(args: { storeId: string; since: Date; limit: number }): Prisma.Sql {
  return Prisma.sql`
    SELECT r."customerId", r."productId", r."orderDate"
    FROM (
      SELECT
        p."customerId",
        p."productId",
        p."orderDate",
        count(*) OVER (PARTITION BY p."customerId", p."productId") AS purchases
      FROM (
        SELECT DISTINCT
          o."customerId" AS "customerId",
          i."productId" AS "productId",
          o."orderDate" AS "orderDate"
        FROM orders o
        JOIN order_items i ON i."orderId" = o.id
        WHERE o."storeId" = ${args.storeId}
          AND o."orderDate" >= ${args.since}
          AND o."customerId" IS NOT NULL
          AND o."deletedAt" IS NULL
          AND i."productId" IS NOT NULL
          AND COALESCE(o."sourceSystem", '') <> 'seed'
          AND o.status NOT IN (${literalList(NON_SALE_ORDER_STATUSES)})
          AND o."paymentStatus" NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)})
        OFFSET 0
      ) p
    ) r
    WHERE r.purchases >= 2
    ORDER BY r."customerId", r."productId", r."orderDate"
    LIMIT ${args.limit}
  `;
}

export type ReplenishmentLoad = {
  candidates: ReplenishmentCandidate[];
  /** First instant of order history read. */
  windowStart: Date;
  /** Rows the query returned; equal to the limit means the window was cut. */
  rowCount: number;
  rowLimit: number;
};

/** One bounded read for a store, then the pure build. */
export async function loadReplenishmentCandidates(args: {
  storeId: string;
  now?: Date;
  limit?: number;
}): Promise<ReplenishmentLoad> {
  const now = args.now ?? new Date();
  const limit = args.limit ?? REPLENISHMENT_ROW_LIMIT;
  const windowStart = replenishmentWindowStart(now);
  const rows = await prisma.$queryRaw<PurchaseRow[]>(
    purchaseRowsSql({ storeId: args.storeId, since: windowStart, limit }),
  );
  return {
    candidates: buildReplenishmentCandidates(rows),
    windowStart,
    rowCount: rows.length,
    rowLimit: limit,
  };
}
