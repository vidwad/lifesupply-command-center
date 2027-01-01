/**
 * Net sales for a period (docs/49 §5a, D-1, decided January 1, 2027). Reads
 * only.
 *
 * Net sales for an order = the store's total excluding tax, less shipping,
 * handling and gift wrapping excluding tax. BigCommerce's total is already
 * after coupon and manual discounts, so both are deducted. Refunds are then
 * deducted, each reduced to the order's net-sales share of its grand total,
 * because a refund carries tax and shipping pro rata.
 *
 * The figures come from the order's stored store record (the order sync
 * keeps BigCommerce's own payload), because the order columns hold shipping
 * including tax and only the manual discount. An order whose record lacks a
 * total is left out and counted, so the caller can show coverage rather than
 * a short figure presented as whole.
 *
 * Orders are chosen by the shared sale rule first (`REVENUE_ORDER_WHERE`),
 * then only their stored figures are read, so the rule is never restated
 * here in SQL.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { REVENUE_ORDER_WHERE } from "./policy";

export type NetSales = {
  /** Orders under the sale rule in the period. */
  orderCount: number;
  /** Orders whose stored record carried the figures; the rest are left out. */
  ordersMeasured: number;
  /** Net sales over the measured orders, after discounts and refunds, excluding tax and shipping. */
  netSales: number;
  /** The measured orders' refunds, reduced to their net-sales share. */
  refundsDeducted: number;
  /** Share of the period's orders measured, 0 to 1 (1 when there are no orders). */
  coverage: number;
};

type Row = { measured: bigint; net: Prisma.Decimal | null; refunds: Prisma.Decimal | null };

/** Inclusive-start, exclusive-end window over `Order.orderDate` (as `SalesRange` in ./index). */
type Range = { from: Date; to: Date };
type Scope = { storeId?: string; divisionId?: string };

export async function getNetSales(range: Range, scope: Scope = {}): Promise<NetSales> {
  const where: Prisma.OrderWhereInput = {
    orderDate: { gte: range.from, lt: range.to },
    ...REVENUE_ORDER_WHERE,
  };
  if (scope.storeId) where.storeId = scope.storeId;
  if (scope.divisionId) where.divisionId = scope.divisionId;

  const ids = (await prisma.order.findMany({ where, select: { id: true } })).map((o) => o.id);
  if (ids.length === 0) {
    return { orderCount: 0, ordersMeasured: 0, netSales: 0, refundsDeducted: 0, coverage: 1 };
  }

  const rows = await prisma.$queryRaw<Row[]>(Prisma.sql`
    WITH figures AS (
      SELECT
        NULLIF(o.metadata->'bcRaw'->>'total_ex_tax', '')::numeric
          - COALESCE(NULLIF(o.metadata->'bcRaw'->>'shipping_cost_ex_tax', '')::numeric, 0)
          - COALESCE(NULLIF(o.metadata->'bcRaw'->>'handling_cost_ex_tax', '')::numeric, 0)
          - COALESCE(NULLIF(o.metadata->'bcRaw'->>'wrapping_cost_ex_tax', '')::numeric, 0) AS net,
        o."refundedTotal" AS refunded,
        o."grandTotal" AS grand
      FROM orders o
      WHERE o.id = ANY(${ids}::text[])
        AND o."deletedAt" IS NULL
        AND NULLIF(o.metadata->'bcRaw'->>'total_ex_tax', '') IS NOT NULL
    )
    SELECT
      count(*) AS measured,
      sum(net) AS net,
      sum(CASE WHEN refunded > 0 AND grand > 0 THEN refunded * GREATEST(net, 0) / grand ELSE 0 END)
        AS refunds
    FROM figures
  `);
  const row = rows[0];
  const measured = Number(row?.measured ?? 0);
  const net = Number(row?.net ?? 0);
  const refunds = Number(row?.refunds ?? 0);
  return {
    orderCount: ids.length,
    ordersMeasured: measured,
    netSales: round2(net - refunds),
    refundsDeducted: round2(refunds),
    coverage: measured / ids.length,
  };
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
