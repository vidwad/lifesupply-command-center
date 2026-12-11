/**
 * The database read behind ANL-01b's purchase reconciliation. Read-only:
 * two bounded SELECTs, nothing written.
 *
 *  1. The facts of the orders a list of GA4 transaction ids names, in one
 *     store: one statement, served by the store-scoped unique key
 *     `(storeId, sourceSystem, sourceId)`, with Σ `lineSubtotal` joined from
 *     `order_items` by `orderId`. Bounded by the id list (at most
 *     `MAX_TRANSACTION_IDS`).
 *  2. The store's orders of the period (id, channel, `order_source`) for the
 *     coverage decomposition, served by `(storeId, orderDate)`.
 *
 * Both read live orders only: an order retired because the store no longer
 * has it (DAT-01q) is not an order a GA4 purchase can be matched to.
 *
 * The period is half-open, `[start, end)`, in UTC until DAT-POL-5 sets the
 * store-local day; the caller labels it.
 */
import { Prisma, type OrderStatus, type PaymentStatus } from "@prisma/client";

import { prisma } from "@/server/db/client";
import type { OrderFacts, PeriodOrder } from "@/server/services/analytics/purchase-reconciliation";

const SOURCE_SYSTEM_BIGCOMMERCE = "bigcommerce";

/** A larger list is a sign the caller is not reconciling one store-period. */
export const MAX_TRANSACTION_IDS = 1500;

type FactsRow = {
  sourceId: string;
  status: OrderStatus;
  paymentStatus: PaymentStatus;
  channelId: number | null;
  orderSource: string | null;
  currency: string;
  taxTotal: Prisma.Decimal;
  discountTotal: Prisma.Decimal;
  couponDiscount: string | null;
  statusId: string | null;
  itemsSubtotal: Prisma.Decimal | null;
  inPeriod: boolean;
};

export async function readOrderFacts(input: {
  storeId: string;
  transactionIds: readonly string[];
  start: Date;
  end: Date;
}): Promise<OrderFacts[]> {
  const ids = [...new Set(input.transactionIds)];
  if (ids.length === 0) return [];
  if (ids.length > MAX_TRANSACTION_IDS) {
    throw new Error(
      `${ids.length} transaction ids exceed ${MAX_TRANSACTION_IDS}; reconcile one store and period at a time.`,
    );
  }
  const rows = await prisma.$queryRaw<FactsRow[]>(Prisma.sql`
    SELECT o."sourceId", o.status, o."paymentStatus", o."channelId", o.currency, o."taxTotal", o."discountTotal",
           o.metadata->'bcRaw'->>'coupon_discount' AS "couponDiscount",
           o.metadata->'bcRaw'->>'status_id' AS "statusId",
           o.metadata->'bcRaw'->>'order_source' AS "orderSource",
           (o."orderDate" >= ${input.start} AND o."orderDate" < ${input.end}) AS "inPeriod",
           (SELECT SUM(i."lineSubtotal") FROM order_items i WHERE i."orderId" = o.id) AS "itemsSubtotal"
    FROM orders o
    WHERE o."storeId" = ${input.storeId}
      AND o."sourceSystem" = ${SOURCE_SYSTEM_BIGCOMMERCE}
      AND o."sourceId" = ANY(${ids})
      AND o."deletedAt" IS NULL
  `);
  return rows.map((r) => ({
    sourceId: r.sourceId,
    status: r.status,
    paymentStatus: r.paymentStatus,
    channelId: r.channelId,
    orderSource: r.orderSource,
    currency: r.currency,
    statusId: toStatusId(r.statusId),
    taxTotal: r.taxTotal.toString(),
    discountTotal: orderDiscount(r.discountTotal.toString(), r.couponDiscount),
    itemsSubtotal: r.itemsSubtotal === null ? null : r.itemsSubtotal.toString(),
    inPeriod: r.inPeriod,
  }));
}

/**
 * The order-level discount GA4 `value` may already be net of: BigCommerce
 * `discount_amount` (stored as `discountTotal`) plus `coupon_discount`, which
 * the mapper does not store. Production September to October 2026: every
 * coupon order carried its coupon only in `coupon_discount` (review N3).
 */
export function orderDiscount(discountTotal: string, couponDiscount: string | null): string {
  const coupon = Number(couponDiscount ?? "0");
  const total = Number(discountTotal) + (Number.isFinite(coupon) ? coupon : 0);
  return total.toFixed(2);
}

/** The stored payload's `status_id` (text from the jsonb path) as a number. */
export function toStatusId(raw: string | null): number | null {
  if (raw === null || raw === "") return null;
  const n = Number(raw);
  return Number.isInteger(n) ? n : null;
}

export async function readPeriodOrders(input: {
  storeId: string;
  start: Date;
  end: Date;
}): Promise<PeriodOrder[]> {
  const rows = await prisma.$queryRaw<
    (Omit<PeriodOrder, "statusId"> & { statusId: string | null })[]
  >(Prisma.sql`
    SELECT o."sourceId", o."channelId", o.metadata->'bcRaw'->>'order_source' AS "orderSource",
           o.metadata->'bcRaw'->>'status_id' AS "statusId"
    FROM orders o
    WHERE o."storeId" = ${input.storeId}
      AND o."orderDate" >= ${input.start} AND o."orderDate" < ${input.end}
      AND o."sourceSystem" = ${SOURCE_SYSTEM_BIGCOMMERCE}
      AND o."sourceId" IS NOT NULL
      AND o."deletedAt" IS NULL
  `);
  return rows.map((r) => ({ ...r, statusId: toStatusId(r.statusId) }));
}
