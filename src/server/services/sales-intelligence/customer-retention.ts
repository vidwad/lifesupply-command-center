/**
 * New and returning customers, and first-order cohorts (MI-03c, docs/49 §23).
 * Reads only.
 *
 * A customer is a store's customer row: a registered account, or a guest
 * checkout identified by its email (the order sync keys guests that way). A
 * customer is **new** in a period when their first sale order falls in it,
 * and **returning** when it fell before. The first order is the customer's
 * `firstOrderAt`, which the order sync recomputes from the Order table under
 * the shared sale rule at the end of every run; a customer it has not yet
 * reached is counted as "first order not known", never guessed. Orders with
 * no linked customer are their own row, and seed customers are left out.
 *
 * Sales are net sales (docs/49 §5a, D-1) through the same expressions as
 * ./net-sales, with the share of orders measured, so a group's total is never
 * presented as whole when some of its orders lacked figures.
 *
 * Cohorts group customers by the month of their first sale order and count
 * how many ordered again within 90, 180 and 365 days. A window is only
 * counted once it has fully elapsed before `knownThrough` (the earlier of now
 * and the last order sync); until then it is null, not a low rate.
 *
 * Orders are chosen by the shared sale rule first (`REVENUE_ORDER_WHERE`),
 * then only their stored figures are read, so the rule is never restated
 * here in SQL.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { ORDER_NET_SQL, orderMeasurableSql, REFUND_SHARE_SQL } from "./net-sales";
import { REVENUE_ORDER_WHERE } from "./policy";

export type CustomerGroup = "new" | "returning" | "unknown_first_order" | "unlinked";

export type GroupFigures = {
  /** Distinct customers (0 for unlinked orders, which have none). */
  customers: number;
  /** Of them, guest checkouts identified by email. */
  guests: number;
  orders: number;
  ordersMeasured: number;
  /** Net sales over the measured orders, after refunds. */
  netSales: number;
};

export type PeriodCustomers = {
  orderCount: number;
  groups: Record<CustomerGroup, GroupFigures>;
  /** Sale orders of seed customers in the period, left out of every group. */
  seedOrders: number;
};

const GUEST = "bigcommerce_guest";
const SEED = "seed";

const emptyGroup = (): GroupFigures => ({
  customers: 0,
  guests: 0,
  orders: 0,
  ordersMeasured: 0,
  netSales: 0,
});

type GroupRow = {
  grp: string;
  customers: bigint | number;
  guests: bigint | number;
  orders: bigint | number;
  measured: bigint | number;
  net: Prisma.Decimal | number | null;
};

/** Inclusive-start, exclusive-end window over `Order.orderDate`. */
export async function getPeriodCustomers(
  range: { from: Date; to: Date },
  scope: { storeId: string; currency: string },
): Promise<PeriodCustomers> {
  const ids = (
    await prisma.order.findMany({
      where: {
        storeId: scope.storeId,
        orderDate: { gte: range.from, lt: range.to },
        ...REVENUE_ORDER_WHERE,
      },
      select: { id: true },
    })
  ).map((o) => o.id);
  const groups: Record<CustomerGroup, GroupFigures> = {
    new: emptyGroup(),
    returning: emptyGroup(),
    unknown_first_order: emptyGroup(),
    unlinked: emptyGroup(),
  };
  if (ids.length === 0) return { orderCount: 0, groups, seedOrders: 0 };

  const rows = await prisma.$queryRaw<GroupRow[]>(Prisma.sql`
    WITH figures AS (
      SELECT
        o."customerId" AS cid,
        c."firstOrderAt" AS first,
        c."sourceSystem" AS src,
        ${ORDER_NET_SQL} AS net,
        o."refundedTotal" AS refunded,
        o."grandTotal" AS grand,
        ${orderMeasurableSql(scope.currency)} AS measurable
      FROM orders o
      LEFT JOIN customers c ON c.id = o."customerId"
      WHERE o.id = ANY(${ids}::text[])
        AND o."deletedAt" IS NULL
    ),
    grouped AS (
      SELECT *,
        CASE
          WHEN cid IS NULL THEN 'unlinked'
          WHEN COALESCE(src, '') = ${SEED} THEN 'seed'
          WHEN first IS NULL THEN 'unknown_first_order'
          WHEN first >= ${range.from} THEN 'new'
          ELSE 'returning'
        END AS grp,
        (measurable AND net >= 0) AS ok
      FROM figures
    )
    SELECT
      grp,
      count(DISTINCT cid) AS customers,
      count(DISTINCT cid) FILTER (WHERE src = ${GUEST}) AS guests,
      count(*) AS orders,
      count(*) FILTER (WHERE ok) AS measured,
      sum(net - ${REFUND_SHARE_SQL}) FILTER (WHERE ok) AS net
    FROM grouped
    GROUP BY grp
  `);
  let seedOrders = 0;
  for (const r of rows) {
    if (r.grp === SEED) {
      seedOrders = Number(r.orders);
      continue;
    }
    if (!Object.hasOwn(groups, r.grp)) continue;
    groups[r.grp as CustomerGroup] = {
      customers: r.grp === "unlinked" ? 0 : Number(r.customers),
      guests: r.grp === "unlinked" ? 0 : Number(r.guests),
      orders: Number(r.orders),
      ordersMeasured: Number(r.measured),
      netSales: round2(Number(r.net ?? 0)),
    };
  }
  return { orderCount: ids.length, groups, seedOrders };
}

export const REPEAT_WINDOWS = [90, 180, 365] as const;

/**
 * Cohort months shown: 24, so the 365-day window has passed for the older
 * half (with 12 it would never have passed for any month shown).
 */
export const COHORT_MONTHS = 24;
export type RepeatWindow = (typeof REPEAT_WINDOWS)[number];

export type CohortRow = {
  /** First-order month, YYYY-MM (UTC). */
  month: string;
  customers: number;
  /** Customers who ordered again within N days of their first order; null until the window has elapsed. */
  repeat: Record<RepeatWindow, number | null>;
  /** Their sale orders to date, first order included. */
  orders: number;
  ordersMeasured: number;
  /** Net sales of those orders to date, after refunds, over the measured orders. */
  netSales: number;
};

type CohortSqlRow = {
  month: string;
  customers: bigint | number;
  r90: bigint | number;
  r180: bigint | number;
  r365: bigint | number;
  orders: bigint | number;
  measured: bigint | number;
  net: Prisma.Decimal | number | null;
};

const DAY_MS = 86_400_000;

/** The first day of the UTC month `offset` months from `d`'s month. */
const monthStart = (d: Date, offset = 0) =>
  new Date(Date.UTC(d.getUTCFullYear(), d.getUTCMonth() + offset, 1));

/**
 * Cohorts for the `months` complete UTC months before `now`'s month, oldest
 * first. Months with no new customers are listed with zeros: a month whose
 * orders are synced and which had no first orders had none.
 */
export async function getFirstOrderCohorts(scope: {
  storeId: string;
  currency: string;
  now: Date;
  knownThrough: Date;
  months?: number;
}): Promise<CohortRow[]> {
  const months = scope.months ?? COHORT_MONTHS;
  const start = monthStart(scope.now, -months);
  const end = monthStart(scope.now);
  const ids = (
    await prisma.order.findMany({
      where: {
        storeId: scope.storeId,
        orderDate: { gte: start },
        customerId: { not: null },
        ...REVENUE_ORDER_WHERE,
      },
      select: { id: true },
    })
  ).map((o) => o.id);

  const rows = ids.length
    ? await prisma.$queryRaw<CohortSqlRow[]>(Prisma.sql`
        WITH cust AS (
          SELECT c.id, c."firstOrderAt" AS first, date_trunc('month', c."firstOrderAt") AS m
          FROM customers c
          WHERE c."storeId" = ${scope.storeId}
            AND c."firstOrderAt" >= ${start}
            AND c."firstOrderAt" < ${end}
            AND COALESCE(c."sourceSystem", '') <> ${SEED}
        ),
        ord AS (
          SELECT
            o."customerId" AS cid,
            o."orderDate" AS d,
            ${ORDER_NET_SQL} AS net,
            o."refundedTotal" AS refunded,
            o."grandTotal" AS grand,
            ${orderMeasurableSql(scope.currency)} AS measurable
          FROM orders o
          WHERE o.id = ANY(${ids}::text[])
            AND o."deletedAt" IS NULL
        ),
        per AS (
          SELECT
            cust.id,
            cust.m,
            COALESCE(bool_or(ord.d > cust.first AND ord.d <= cust.first + interval '90 days'), false) AS r90,
            COALESCE(bool_or(ord.d > cust.first AND ord.d <= cust.first + interval '180 days'), false) AS r180,
            COALESCE(bool_or(ord.d > cust.first AND ord.d <= cust.first + interval '365 days'), false) AS r365,
            count(ord.cid) AS orders,
            count(ord.cid) FILTER (WHERE ord.measurable AND ord.net >= 0) AS measured,
            sum(ord.net - ${REFUND_SHARE_SQL}) FILTER (WHERE ord.measurable AND ord.net >= 0) AS net
          FROM cust
          LEFT JOIN ord ON ord.cid = cust.id
          GROUP BY cust.id, cust.m
        )
        SELECT
          to_char(m, 'YYYY-MM') AS month,
          count(*) AS customers,
          count(*) FILTER (WHERE r90) AS r90,
          count(*) FILTER (WHERE r180) AS r180,
          count(*) FILTER (WHERE r365) AS r365,
          sum(orders) AS orders,
          sum(measured) AS measured,
          sum(net) AS net
        FROM per
        GROUP BY m
        ORDER BY m
      `)
    : [];
  const byMonth = new Map(rows.map((r) => [r.month, r]));
  const out: CohortRow[] = [];
  for (let i = 0; i < months; i += 1) {
    const from = monthStart(start, i);
    const next = monthStart(start, i + 1);
    const month = from.toISOString().slice(0, 7);
    const r = byMonth.get(month);
    // A customer who first bought on the month's last day needs N more days.
    const elapsed = (n: number) => next.getTime() + n * DAY_MS <= scope.knownThrough.getTime();
    out.push({
      month,
      customers: Number(r?.customers ?? 0),
      repeat: {
        90: elapsed(90) ? Number(r?.r90 ?? 0) : null,
        180: elapsed(180) ? Number(r?.r180 ?? 0) : null,
        365: elapsed(365) ? Number(r?.r365 ?? 0) : null,
      },
      orders: Number(r?.orders ?? 0),
      ordersMeasured: Number(r?.measured ?? 0),
      netSales: round2(Number(r?.net ?? 0)),
    });
  }
  return out;
}

const round2 = (n: number): number => Math.round(n * 100) / 100;
