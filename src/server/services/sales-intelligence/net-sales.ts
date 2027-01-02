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
 * including tax and only the manual discount.
 *
 * An order is left out and counted as unmeasured, so the caller shows
 * coverage rather than a short figure presented as whole, when its record
 * lacks a total, when its transaction currency is not the one asked for, or
 * when its net comes out below zero (a shipping promotion recorded as a
 * discount while the shipping line keeps its full rate).
 *
 * Refunds are an estimate: spreading each refund evenly over product, tax and
 * shipping can overstate or understate a given order's deduction; each
 * order's refund is capped at its grand total. A refund reduces the period of
 * the order's date, not the refund's date. Exact item-level refunds come with
 * the product grain (MI-03).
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

/**
 * An order's net sales before refunds, from its stored store record (alias
 * `o` for orders): total excluding tax, less shipping, handling and wrapping
 * excluding tax. Shared with the customer split (./customer-retention) so the
 * definition lives once.
 */
export const ORDER_NET_SQL = Prisma.sql`(
  NULLIF(o.metadata->'bcRaw'->>'total_ex_tax', '')::numeric
    - COALESCE(NULLIF(o.metadata->'bcRaw'->>'shipping_cost_ex_tax', '')::numeric, 0)
    - COALESCE(NULLIF(o.metadata->'bcRaw'->>'handling_cost_ex_tax', '')::numeric, 0)
    - COALESCE(NULLIF(o.metadata->'bcRaw'->>'wrapping_cost_ex_tax', '')::numeric, 0)
)`;

/** Whether an order's record carries a total in the currency asked for (alias `o`). */
export const orderMeasurableSql = (currency: string): Prisma.Sql => Prisma.sql`(
  NULLIF(o.metadata->'bcRaw'->>'total_ex_tax', '') IS NOT NULL
  AND upper(COALESCE(NULLIF(o.metadata->'bcRaw'->>'default_currency_code', ''), o.currency))
    = upper(${currency})
)`;

/**
 * A refund reduced to the order's net-sales share of its grand total, capped
 * at the grand total, over columns named `net`, `refunded` and `grand`.
 */
export const REFUND_SHARE_SQL = Prisma.sql`(CASE WHEN refunded > 0 AND grand > 0 THEN LEAST(refunded, grand) * net / grand ELSE 0 END)`;

type Row = { measured: bigint; net: Prisma.Decimal | null; refunds: Prisma.Decimal | null };

/** Inclusive-start, exclusive-end window over `Order.orderDate` (as `SalesRange` in ./index). */
type Range = { from: Date; to: Date };
type Scope = { storeId?: string; divisionId?: string };

export async function getNetSales(
  range: Range,
  scope: Scope & { currency: string },
): Promise<NetSales> {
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
        ${ORDER_NET_SQL} AS net,
        o."refundedTotal" AS refunded,
        o."grandTotal" AS grand
      FROM orders o
      WHERE o.id = ANY(${ids}::text[])
        AND o."deletedAt" IS NULL
        AND ${orderMeasurableSql(scope.currency)}
    )
    SELECT
      count(*) AS measured,
      sum(net) AS net,
      sum(${REFUND_SHARE_SQL}) AS refunds
    FROM figures
    WHERE net >= 0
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
