/**
 * Store sales for the Executive Summary: the last thirty days against the
 * thirty before, day by day, and by product category.
 *
 * These figures come from the orders synced from the stores, counted by the
 * one sale rule (services/orders/sale-rule.ts): a cancelled, declined or
 * fully refunded order is not a sale, and a partly refunded one counts at its
 * gross total, as in the Monthly Commercial Pack. They are store activity,
 * not accounting: nothing here is reconciled to QuickBooks, and no profit or
 * margin is derived, because supplier costs are not verified.
 *
 * Days are UTC days. The load is two reads, run one after the other inside
 * the dashboard's shared, cached load, never per request.
 */
import { prisma } from "@/server/db/client";
import { SALE_ORDER_WHERE } from "@/server/services/orders/sale-rule";

export const STORE_SALES_WINDOW_DAYS = 30;
/** Categories shown by name; the rest are summed as "Other". */
export const CATEGORY_MIX_SIZE = 5;

const DAY_MS = 24 * 60 * 60 * 1000;

export type StoreSalesKpi = { current: number; previous: number; deltaPct: number | null };

export type StoreSalesSummary = {
  windowDays: number;
  /** First and last day of the current window, as YYYY-MM-DD (UTC). */
  from: string;
  to: string;
  sales: StoreSalesKpi;
  orders: StoreSalesKpi;
  averageOrder: StoreSalesKpi;
  daily: { date: string; sales: number; orders: number }[];
  /** Line subtotals by category for the current window, largest first. */
  categoryMix: { name: string; sales: number; share: number }[];
};

const dayOf = (at: Date): string => at.toISOString().slice(0, 10);

const startOfUtcDay = (at: Date): Date =>
  new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate()));

function kpi(current: number, previous: number): StoreSalesKpi {
  return {
    current,
    previous,
    // No change is stated against nothing: a first month has no comparison.
    deltaPct: previous > 0 ? (current - previous) / previous : null,
  };
}

/** The first instant of the earlier window and of the current one. */
export function storeSalesWindows(now: Date): { previousStart: Date; currentStart: Date } {
  const today = startOfUtcDay(now);
  const currentStart = new Date(today.getTime() - (STORE_SALES_WINDOW_DAYS - 1) * DAY_MS);
  const previousStart = new Date(currentStart.getTime() - STORE_SALES_WINDOW_DAYS * DAY_MS);
  return { previousStart, currentStart };
}

/**
 * Pure: turns sale orders and category totals into the summary. Orders
 * outside the two windows are ignored, so the caller's filter can be loose.
 */
export function summariseStoreSales(args: {
  now: Date;
  orders: readonly { orderDate: Date; grandTotal: number }[];
  categories: readonly { name: string | null; sales: number }[];
}): StoreSalesSummary {
  const { previousStart, currentStart } = storeSalesWindows(args.now);
  const end = startOfUtcDay(args.now).getTime() + DAY_MS;

  const daily = new Map<string, { sales: number; orders: number }>();
  for (let i = 0; i < STORE_SALES_WINDOW_DAYS; i += 1) {
    daily.set(dayOf(new Date(currentStart.getTime() + i * DAY_MS)), { sales: 0, orders: 0 });
  }
  const totals = { current: { sales: 0, orders: 0 }, previous: { sales: 0, orders: 0 } };
  for (const order of args.orders) {
    const at = order.orderDate.getTime();
    if (at < previousStart.getTime() || at >= end) continue;
    const bucket = at >= currentStart.getTime() ? totals.current : totals.previous;
    bucket.sales += order.grandTotal;
    bucket.orders += 1;
    const day = daily.get(dayOf(order.orderDate));
    if (day && bucket === totals.current) {
      day.sales += order.grandTotal;
      day.orders += 1;
    }
  }

  const byName = new Map<string, number>();
  for (const row of args.categories) {
    if (!(row.sales > 0)) continue;
    const name = row.name?.trim() || "Uncategorised";
    byName.set(name, (byName.get(name) ?? 0) + row.sales);
  }
  const ranked = [...byName.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  const categoryTotal = ranked.reduce((sum, [, sales]) => sum + sales, 0);
  const named = ranked.slice(0, CATEGORY_MIX_SIZE);
  const rest = ranked.slice(CATEGORY_MIX_SIZE).reduce((sum, [, sales]) => sum + sales, 0);
  const mix = [...named, ...(rest > 0 ? ([["Other", rest]] as [string, number][]) : [])].map(
    ([name, sales]) => ({ name, sales, share: categoryTotal > 0 ? sales / categoryTotal : 0 }),
  );

  const average = (bucket: { sales: number; orders: number }) =>
    bucket.orders > 0 ? bucket.sales / bucket.orders : 0;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    windowDays: STORE_SALES_WINDOW_DAYS,
    from: dayOf(currentStart),
    to: dayOf(new Date(end - DAY_MS)),
    sales: kpi(round(totals.current.sales), round(totals.previous.sales)),
    orders: kpi(totals.current.orders, totals.previous.orders),
    averageOrder: kpi(round(average(totals.current)), round(average(totals.previous))),
    daily: [...daily.entries()].map(([date, day]) => ({
      date,
      sales: round(day.sales),
      orders: day.orders,
    })),
    categoryMix: mix.map((row) => ({ ...row, sales: round(row.sales) })),
  };
}

export async function loadStoreSales(now: Date): Promise<StoreSalesSummary> {
  const { previousStart, currentStart } = storeSalesWindows(now);
  const orders = await prisma.order.findMany({
    where: { ...SALE_ORDER_WHERE, orderDate: { gte: previousStart } },
    select: { orderDate: true, grandTotal: true },
  });
  const lines = await prisma.orderItem.groupBy({
    by: ["productId"],
    where: {
      productId: { not: null },
      order: { ...SALE_ORDER_WHERE, orderDate: { gte: currentStart } },
    },
    _sum: { lineSubtotal: true },
  });
  const ids = lines.flatMap((line) => (line.productId == null ? [] : [line.productId]));
  const products =
    ids.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: ids } },
          select: { id: true, category: { select: { name: true } } },
        });
  const categoryOf = new Map(products.map((product) => [product.id, product.category?.name]));
  return summariseStoreSales({
    now,
    orders: orders.map((order) => ({
      orderDate: order.orderDate,
      grandTotal: Number(order.grandTotal),
    })),
    categories: lines.map((line) => ({
      name: (line.productId && categoryOf.get(line.productId)) || null,
      sales: Number(line._sum.lineSubtotal ?? 0),
    })),
  });
}
