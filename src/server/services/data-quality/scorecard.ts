/**
 * Data-quality scorecard (DAT-01b, December 9, 2026): how complete and how
 * fresh the order, line, customer and cost data is, per store and month, so
 * management can see which figures can be trusted before any report reads
 * them. Read-only; nothing here writes.
 *
 * Every rate is a ratio of counts and is null when its denominator is zero,
 * never 0, because "no lines" and "no linked lines" are different facts.
 * A cost counts as known only when it is strictly positive: the item mapper
 * stores 0 when BigCommerce sends none (gap register §2.6). Orders count
 * as sales through the shared sale rule and nothing else. Months are UTC
 * buckets until DAT-POL-5 decides the reporting timezone.
 *
 * Performance (docs/44): every order and line query is bounded by
 * `orderDate` to the window; the queries run one after another, never
 * concurrently; the whole result is shared through one TTL cache for
 * thirty minutes, served stale while the next load runs, and warmed at
 * process start after the dashboard figures. The customer-link backlog
 * query walks `orders_customerId_idx` (about two seconds on production).
 * Syncs and the relink run in other processes, so nothing here can mark
 * the entry stale; the figures trail them by up to the TTL. `orderDate`
 * is a timestamp without time zone holding UTC, so `date_trunc` on it is
 * the UTC month whatever the session's TimeZone; wrapping it in
 * AT TIME ZONE would make the bucket depend on that setting.
 */
import { Prisma } from "@prisma/client";

import { createTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import {
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
} from "@/server/services/orders/sale-rule";

export const SCORECARD_TTL_MS = 30 * 60 * 1000;
/** Months of order history shown, counting the current month. */
export const SCORECARD_MONTHS = 6;

/** One store-month row. Rates are 0..1 or null when the denominator is zero. */
export type StoreMonthQuality = {
  storeId: string;
  /** UTC month, `YYYY-MM`. */
  month: string;
  /** Orders in the month that count as sales under the sale rule. */
  saleOrders: number;
  /** Every order in the month, whatever its status. */
  allOrders: number;
  ordersWithLines: number;
  lineCoverage: number | null;
  customerLinkRate: number | null;
  /** Lines of sale orders. */
  lines: number;
  productLinkRate: number | null;
  variantLinkRate: number | null;
  costKnownRate: number | null;
  /** BigCommerce "Awaiting Payment" (status_id 7): counted as a sale in flight today (DAT-POL-2). */
  inFlightOrders: number;
  /** BigCommerce "Disputed" (status_id 13). */
  disputedOrders: number;
  /** BigCommerce "Incomplete" (status_id 0). */
  incompleteOrders: number;
};

/** When each sync type last finished successfully for a store's connection. */
export type StoreFreshness = {
  storeId: string;
  /** syncType (`orders.full`, `customers.incremental`, …) to the run's start time. */
  lastSuccessfulRunByType: Record<string, string>;
};

/** Orders stored without a customer, all time, and how many could be linked now (DAT-01a2). */
export type CustomerLinkBacklog = {
  storeId: string;
  registeredUnlinked: number;
  linkableNow: number;
  guestUnlinked: number;
};

export type StoreScorecard = {
  storeId: string;
  storeName: string;
  months: StoreMonthQuality[];
  freshness: StoreFreshness;
  backlog: CustomerLinkBacklog;
};

export type DataQualityScorecard = {
  computedAt: string;
  /** First day (UTC) of the oldest month shown. */
  windowStart: string;
  stores: StoreScorecard[];
};

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

/** `(o.status …)` as the sale rule, for a query aliasing orders as `o`. */
function saleCondition(): Prisma.Sql {
  return Prisma.sql`(o.status NOT IN (${literalList(NON_SALE_ORDER_STATUSES)}) AND o."paymentStatus" NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)}))`;
}

/** Pure: the first UTC day of the month `SCORECARD_MONTHS - 1` months before `now`'s month. */
export function scorecardWindowStart(now: Date, months = SCORECARD_MONTHS): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - (months - 1), 1));
}

/** Pure: a ratio, or null when nothing was counted. */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

export type OrderMonthRow = {
  storeId: string;
  month: string;
  allOrders: number;
  saleOrders: number;
  saleOrdersWithCustomer: number;
  saleOrdersWithLines: number;
  incompleteOrders: number;
  awaitingPaymentOrders: number;
  disputedOrders: number;
};

export type LineMonthRow = {
  storeId: string;
  month: string;
  lines: number;
  linesWithProduct: number;
  linesWithVariant: number;
  linesWithCost: number;
};

export type FreshnessRow = { storeId: string; syncType: string; lastStartedAt: Date };

export function orderMonthSql(since: Date): Prisma.Sql {
  // The inner select narrows each order to a few columns before grouping,
  // and OFFSET 0 keeps the planner from flattening it: grouping the full
  // rows sorted their JSON payloads and spilled a 4.8 MB sort to disk on
  // production (2.1 s); narrowed, it hash-aggregates in 37 kB (0.6 s),
  // December 9, 2026.
  return Prisma.sql`
    SELECT
      x."storeId" AS "storeId",
      x.month,
      count(*)::int AS "allOrders",
      count(*) FILTER (WHERE x.is_sale)::int AS "saleOrders",
      count(*) FILTER (WHERE x.is_sale AND x.has_customer)::int AS "saleOrdersWithCustomer",
      count(*) FILTER (WHERE x.is_sale AND x.has_lines)::int AS "saleOrdersWithLines",
      count(*) FILTER (WHERE x.bc_status = '0')::int AS "incompleteOrders",
      count(*) FILTER (WHERE x.bc_status = '7')::int AS "awaitingPaymentOrders",
      count(*) FILTER (WHERE x.bc_status = '13')::int AS "disputedOrders"
    FROM (
      SELECT
        o."storeId",
        to_char(date_trunc('month', o."orderDate"), 'YYYY-MM') AS month,
        ${saleCondition()} AS is_sale,
        (o."customerId" IS NOT NULL) AS has_customer,
        EXISTS (SELECT 1 FROM order_items i WHERE i."orderId" = o.id) AS has_lines,
        o.metadata -> 'bcRaw' ->> 'status_id' AS bc_status
      FROM orders o
      WHERE o."orderDate" >= ${since}
        AND o."deletedAt" IS NULL
      OFFSET 0
    ) x
    GROUP BY 1, 2
  `;
}

export function lineMonthSql(since: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      o."storeId" AS "storeId",
      to_char(date_trunc('month', o."orderDate"), 'YYYY-MM') AS month,
      count(*)::int AS lines,
      count(i."productId")::int AS "linesWithProduct",
      count(i."productVariantId")::int AS "linesWithVariant",
      count(*) FILTER (WHERE i."unitCost" > 0)::int AS "linesWithCost"
    FROM order_items i
    JOIN orders o ON o.id = i."orderId"
    WHERE o."orderDate" >= ${since}
      AND o."deletedAt" IS NULL
      AND ${saleCondition()}
    GROUP BY 1, 2
  `;
}

export function freshnessSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT c."storeId" AS "storeId", l."syncType" AS "syncType", max(l."startedAt") AS "lastStartedAt"
    FROM integration_sync_logs l
    JOIN integration_connections c ON c.id = l."integrationConnectionId"
    WHERE l.status = 'success' AND c."storeId" IS NOT NULL
    GROUP BY 1, 2
  `;
}

/** The same join the relink uses (relink-order-customers.ts), counted per store. */
export function backlogSql(): Prisma.Sql {
  return Prisma.sql`
    SELECT
      o."storeId" AS "storeId",
      count(*) FILTER (WHERE (o.metadata -> 'bcRaw' ->> 'customer_id') ~ '^[1-9][0-9]*$')::int AS "registeredUnlinked",
      count(*) FILTER (WHERE (o.metadata -> 'bcRaw' ->> 'customer_id') ~ '^[1-9][0-9]*$' AND c.id IS NOT NULL)::int AS "linkableNow",
      count(*) FILTER (WHERE o.metadata -> 'bcRaw' ->> 'customer_id' = '0')::int AS "guestUnlinked"
    FROM orders o
    LEFT JOIN customers c
      ON c."sourceSystem" = 'bigcommerce'
     AND c."sourceId" = o.metadata -> 'bcRaw' ->> 'customer_id'
     AND c."storeId" = o."storeId"
     AND c."deletedAt" IS NULL
    WHERE o."customerId" IS NULL
      AND o."sourceSystem" = 'bigcommerce'
      AND o."deletedAt" IS NULL
    GROUP BY 1
  `;
}

/** Pure: joins the query results into the scorecard shape. Stores with no orders in the window still appear. */
export function assembleScorecard(args: {
  computedAt: Date;
  windowStart: Date;
  stores: { id: string; name: string }[];
  orderRows: readonly OrderMonthRow[];
  lineRows: readonly LineMonthRow[];
  freshnessRows: readonly FreshnessRow[];
  backlogRows: readonly CustomerLinkBacklog[];
}): DataQualityScorecard {
  const lineByKey = new Map(args.lineRows.map((r) => [`${r.storeId}|${r.month}`, r]));
  const backlogByStore = new Map(args.backlogRows.map((r) => [r.storeId, r]));
  const freshnessByStore = new Map<string, Record<string, string>>();
  for (const row of args.freshnessRows) {
    const byType = freshnessByStore.get(row.storeId) ?? {};
    byType[row.syncType] = row.lastStartedAt.toISOString();
    freshnessByStore.set(row.storeId, byType);
  }

  const stores: StoreScorecard[] = args.stores.map((store) => {
    const months = args.orderRows
      .filter((r) => r.storeId === store.id)
      .sort((a, b) => (a.month < b.month ? 1 : a.month > b.month ? -1 : 0))
      .map((r): StoreMonthQuality => {
        const lines = lineByKey.get(`${r.storeId}|${r.month}`);
        return {
          storeId: r.storeId,
          month: r.month,
          saleOrders: r.saleOrders,
          allOrders: r.allOrders,
          ordersWithLines: r.saleOrdersWithLines,
          lineCoverage: rate(r.saleOrdersWithLines, r.saleOrders),
          customerLinkRate: rate(r.saleOrdersWithCustomer, r.saleOrders),
          lines: lines?.lines ?? 0,
          productLinkRate: lines ? rate(lines.linesWithProduct, lines.lines) : null,
          variantLinkRate: lines ? rate(lines.linesWithVariant, lines.lines) : null,
          costKnownRate: lines ? rate(lines.linesWithCost, lines.lines) : null,
          inFlightOrders: r.awaitingPaymentOrders,
          disputedOrders: r.disputedOrders,
          incompleteOrders: r.incompleteOrders,
        };
      });
    return {
      storeId: store.id,
      storeName: store.name,
      months,
      freshness: {
        storeId: store.id,
        lastSuccessfulRunByType: freshnessByStore.get(store.id) ?? {},
      },
      backlog: backlogByStore.get(store.id) ?? {
        storeId: store.id,
        registeredUnlinked: 0,
        linkableNow: 0,
        guestUnlinked: 0,
      },
    };
  });

  return {
    computedAt: args.computedAt.toISOString(),
    windowStart: args.windowStart.toISOString(),
    stores,
  };
}

/** The queries, one after another (docs/44), then the pure assembly. */
export async function loadDataQualityScorecard(now = new Date()): Promise<DataQualityScorecard> {
  const windowStart = scorecardWindowStart(now);
  const stores = await prisma.store.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const orderRows = await prisma.$queryRaw<OrderMonthRow[]>(orderMonthSql(windowStart));
  const lineRows = await prisma.$queryRaw<LineMonthRow[]>(lineMonthSql(windowStart));
  const freshnessRows = await prisma.$queryRaw<FreshnessRow[]>(freshnessSql());
  const backlogRows = await prisma.$queryRaw<CustomerLinkBacklog[]>(backlogSql());
  return assembleScorecard({
    computedAt: now,
    windowStart,
    stores,
    orderRows,
    lineRows,
    freshnessRows,
    backlogRows,
  });
}

const scorecardCache = createTtlCache<DataQualityScorecard>(SCORECARD_TTL_MS, {
  staleWhileRevalidate: true,
});

/** The shared scorecard; the last one is served while the next loads. */
export function getDataQualityScorecard(): Promise<DataQualityScorecard> {
  return scorecardCache.get(() => loadDataQualityScorecard());
}

/** Loads ahead of the first reader at process start. Never throws. */
export async function warmDataQualityScorecard(): Promise<void> {
  try {
    const scorecard = await getDataQualityScorecard();
    logger.info({ stores: scorecard.stores.length }, "data-quality scorecard warmed");
  } catch (err) {
    logger.warn({ err }, "data-quality scorecard could not be warmed");
  }
}
