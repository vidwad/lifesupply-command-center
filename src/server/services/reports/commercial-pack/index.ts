/**
 * The monthly commercial pack, read on request (RPT-01b, December 10, 2026).
 *
 * One store-month is nine bounded queries run one after another (docs/44
 * §4.4): the month's orders, payment methods, lines, top products, category
 * mix, customers and open orders, then the prior month's and the same month
 * last year's orders for the comparison columns. Freshness and the all-time
 * customer backlog come from the data-quality scorecard's shared cache,
 * read once per pack, not per store. The result is held per
 * store-month in a keyed TTL cache for thirty minutes, served stale while
 * the next load runs, and is not warmed at process start: the pack is read
 * rarely. Nothing here writes; the Report row and the export are RPT-01c.
 *
 * The timezone is a parameter. Every caller passes "UTC" until DAT-POL-5 is
 * decided; the page says so.
 */
import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import { getDataQualityScorecard } from "@/server/services/data-quality/scorecard";

import { assemblePack, assembleStorePack, type StoreRows } from "./assemble";
import type { CommercialPack, PackTimezone, StorePack } from "./contract";
import { packPeriod, shiftMonth } from "./period";
import { reconciliationCheck, type StoredReconciliationReport } from "./reconciliation-check";
import {
  categoryMixSql,
  customersSql,
  linesSql,
  openOrdersSql,
  ordersSql,
  paymentMethodsSql,
  topProductsSql,
  type CategoryMixRow,
  type CustomersRow,
  type LinesRow,
  type OpenOrderRow,
  type OrdersRow,
  type PaymentMethodRow,
  type TopProductRow,
} from "./queries";

export * from "./contract";
export { packPeriod, shiftMonth } from "./period";
export { reconciliationCheck } from "./reconciliation-check";

export const PACK_TTL_MS = 30 * 60 * 1000;
/** Store-months held at once; a stream of one-off months cannot grow the process. */
export const PACK_MAX_ENTRIES = 24;

const storeCache = createKeyedTtlCache<StorePack>(PACK_TTL_MS, {
  staleWhileRevalidate: true,
  maxEntries: PACK_MAX_ENTRIES,
});

async function ordersFor(storeId: string, start: Date, end: Date): Promise<OrdersRow | null> {
  const rows = await prisma.$queryRaw<OrdersRow[]>(ordersSql(storeId, start, end));
  return rows[0] ?? null;
}

/** Loads one store's pack for one month; the queries run in sequence. */
export async function loadStorePack(args: {
  storeId: string;
  storeName: string;
  month: string;
  timezone: PackTimezone;
  now: Date;
  /** From the data-quality scorecard, read once per pack. */
  freshness: Record<string, string>;
  ordersWithoutCustomerAllTime: number;
}): Promise<StorePack | null> {
  const period = packPeriod(args.month, args.timezone, args.now);
  if (!period) return null;
  const start = new Date(period.rangeStart);
  const end = new Date(period.rangeEnd);

  const orders = (await ordersFor(args.storeId, start, end)) ?? emptyOrders();
  const paymentMethods = await prisma.$queryRaw<PaymentMethodRow[]>(
    paymentMethodsSql(args.storeId, start, end),
  );
  const lines =
    (await prisma.$queryRaw<LinesRow[]>(linesSql(args.storeId, start, end)))[0] ?? emptyLines();
  const topProducts = await prisma.$queryRaw<TopProductRow[]>(
    topProductsSql(args.storeId, start, end),
  );
  const categoryMix = await prisma.$queryRaw<CategoryMixRow[]>(
    categoryMixSql(args.storeId, start, end),
  );
  const customers =
    (await prisma.$queryRaw<CustomersRow[]>(customersSql(args.storeId, start, end)))[0] ??
    emptyCustomers();
  const openOrders = await prisma.$queryRaw<OpenOrderRow[]>(
    openOrdersSql(args.storeId, start, end),
  );
  const priorPeriod = packPeriod(shiftMonth(args.month, -1), args.timezone, args.now)!;
  const prior = await ordersFor(
    args.storeId,
    new Date(priorPeriod.rangeStart),
    new Date(priorPeriod.rangeEnd),
  );
  const lastYearPeriod = packPeriod(shiftMonth(args.month, -12), args.timezone, args.now)!;
  const lastYear = await ordersFor(
    args.storeId,
    new Date(lastYearPeriod.rangeStart),
    new Date(lastYearPeriod.rangeEnd),
  );

  const rows: StoreRows = {
    storeId: args.storeId,
    storeName: args.storeName,
    period,
    orders,
    paymentMethods,
    lines,
    topProducts,
    categoryMix,
    customers,
    openOrders,
    freshness: args.freshness,
    ordersWithoutCustomerAllTime: args.ordersWithoutCustomerAllTime,
    prior: { period: priorPeriod, orders: prior },
    lastYear: { period: lastYearPeriod, orders: lastYear },
  };
  return assembleStorePack(rows, args.now);
}

/** The pack for every store, store by store, each from the shared cache. */
export async function getCommercialPack(args: {
  month: string;
  timezone: PackTimezone;
  storeId?: string;
  now?: Date;
}): Promise<CommercialPack | null> {
  const now = args.now ?? new Date();
  const period = packPeriod(args.month, args.timezone, now);
  if (!period) return null;
  const stores = await prisma.store.findMany({
    where: args.storeId ? { id: args.storeId } : {},
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const scorecard = await getDataQualityScorecard();
  const packs: StorePack[] = [];
  for (const store of stores) {
    const quality = scorecard.stores.find((s) => s.storeId === store.id);
    const key = `${store.id}|${args.month}|${args.timezone}`;
    const pack = await storeCache.get(key, async () => {
      const loaded = await loadStorePack({
        storeId: store.id,
        storeName: store.name,
        month: args.month,
        timezone: args.timezone,
        now,
        freshness: quality?.freshness.lastSuccessfulRunByType ?? {},
        ordersWithoutCustomerAllTime:
          (quality?.backlog.registeredUnlinked ?? 0) + (quality?.backlog.guestUnlinked ?? 0),
      });
      if (!loaded) throw new Error(`No period for ${args.month}`);
      return loaded;
    });
    // Read on every request, outside the pack cache, so a reconciliation run
    // a minute ago shows at once (RPT-01d). `reconciliation_reports` holds a
    // handful of rows per store, served by (storeId, createdAt).
    const report = await latestReconciliationReport(store.id, period);
    packs.push({ ...pack, reconciliation: reconciliationCheck(pack, report) });
  }
  return assemblePack({ period, stores: packs, now });
}

/**
 * The newest successful reconciliation report covering exactly this month
 * for the store: the reconciliation stores the month's last millisecond as
 * its end, the pack the next month's first instant.
 */
export async function latestReconciliationReport(
  storeId: string,
  period: { rangeStart: string; rangeEnd: string },
): Promise<StoredReconciliationReport | null> {
  const start = new Date(period.rangeStart);
  const end = new Date(period.rangeEnd);
  return prisma.reconciliationReport.findFirst({
    where: {
      storeId,
      rangeStart: start,
      rangeEnd: { gte: new Date(end.getTime() - 1000), lt: end },
      status: { in: ["ok", "discrepancies"] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true, createdAt: true, rangeStart: true, rangeEnd: true, metrics: true },
  });
}

function emptyOrders(): OrdersRow {
  return {
    allOrders: 0,
    saleOrders: 0,
    grossSales: 0,
    productSales: 0,
    discounts: 0,
    shipping: 0,
    tax: 0,
    partialRefunds: 0,
    saleOrdersWithCustomer: 0,
    saleOrdersWithLines: 0,
    productSalesOrdersWithLines: 0,
    subtotalFallbackOrders: 0,
    currencies: null,
    fullyRefundedCount: 0,
    fullyRefundedValue: 0,
    cancelledOrDeclinedCount: 0,
    cancelledOrDeclinedValue: 0,
    awaitingPaymentCount: 0,
    awaitingPaymentValue: 0,
    disputedCount: 0,
    disputedValue: 0,
    incompleteCount: 0,
    incompleteValue: 0,
    openExceptions: 0,
  };
}

function emptyLines(): LinesRow {
  return {
    lines: 0,
    units: 0,
    lineSalesExTax: 0,
    lineSalesIncTax: 0,
    linesWithProduct: 0,
    linesWithCost: 0,
  };
}

function emptyCustomers(): CustomersRow {
  return { buying: 0, guests: 0, newCustomers: 0, returningCustomers: 0, unknownFirstOrder: 0 };
}
