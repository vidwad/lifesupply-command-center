/**
 * Store sales for the Executive Summary: the last thirty complete days
 * against the thirty before, day by day, and by product category.
 *
 * These figures come from the orders synced from the stores, counted by the
 * one sale rule (services/orders/sale-rule.ts): a cancelled, declined or
 * fully refunded order is not a sale, and a partly refunded one counts at its
 * gross total, as in the Monthly Commercial Pack. As there, seed rows are
 * left out, and amounts in different currencies are never added together:
 * the currency with the most orders is shown and any other is named. They
 * are store activity, not accounting: nothing here is reconciled to
 * QuickBooks, and no profit or margin is derived, because supplier costs are
 * not verified.
 *
 * Days are UTC days, and the windows end yesterday: today is left out, so
 * that thirty whole days are compared with thirty whole days. The load is
 * three small reads, run one after the other inside the dashboard's shared,
 * cached load, never per request.
 */
import { prisma } from "@/server/db/client";
import { SALE_ORDER_WHERE } from "@/server/services/orders/sale-rule";

import type { Prisma } from "@prisma/client";

export const STORE_SALES_WINDOW_DAYS = 30;
/** Categories shown by name; the rest are summed as one row. */
export const CATEGORY_MIX_SIZE = 8;
/** The row for every category past those named. Not a category's own name. */
export const OTHER_CATEGORIES_LABEL = "All other categories";

const DAY_MS = 24 * 60 * 60 * 1000;

export type StoreSalesKpi = { current: number; previous: number; deltaPct: number | null };

export type StoreSalesSummary = {
  windowDays: number;
  /** First and last day of the current window, as YYYY-MM-DD (UTC). */
  from: string;
  to: string;
  /** The currency every amount here is in; null when there are no orders. */
  currency: string | null;
  /** Currencies with sale orders in the windows that are NOT in the figures. */
  otherCurrencies: string[];
  sales: StoreSalesKpi;
  orders: StoreSalesKpi;
  averageOrder: StoreSalesKpi;
  daily: { date: string; sales: number; orders: number }[];
  /**
   * Product lines (before tax and shipping) by each listing's primary store
   * category, for the current window, largest first.
   */
  categoryMix: { name: string; sales: number; share: number }[];
};

/** What a role without financial context is given in place of the figures. */
export const EMPTY_STORE_SALES_KPI: StoreSalesKpi = { current: 0, previous: 0, deltaPct: null };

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

/**
 * The two windows: thirty complete UTC days ending yesterday, and the thirty
 * before. `end` is the first instant of today, which is in neither.
 */
export function storeSalesWindows(now: Date): {
  previousStart: Date;
  currentStart: Date;
  end: Date;
} {
  const end = startOfUtcDay(now);
  const currentStart = new Date(end.getTime() - STORE_SALES_WINDOW_DAYS * DAY_MS);
  const previousStart = new Date(currentStart.getTime() - STORE_SALES_WINDOW_DAYS * DAY_MS);
  return { previousStart, currentStart, end };
}

/**
 * The currency the figures are stated in: the one with the most sale orders
 * across both windows (ties go to the alphabetically first, so the choice is
 * stable). Pure.
 */
export function primaryCurrency(
  orders: readonly { orderDate: Date; currency: string }[],
  now: Date,
): { currency: string | null; others: string[] } {
  const { previousStart, end } = storeSalesWindows(now);
  const counts = new Map<string, number>();
  for (const order of orders) {
    const at = order.orderDate.getTime();
    if (at < previousStart.getTime() || at >= end.getTime()) continue;
    counts.set(order.currency, (counts.get(order.currency) ?? 0) + 1);
  }
  const ranked = [...counts.entries()].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]));
  return {
    currency: ranked[0]?.[0] ?? null,
    others: ranked
      .slice(1)
      .map(([code]) => code)
      .sort(),
  };
}

/**
 * Pure: turns sale orders and category totals into the summary. Orders
 * outside the two windows, or in another currency than the one stated, are
 * ignored, so the caller's filter can be loose.
 */
export function summariseStoreSales(args: {
  now: Date;
  orders: readonly { orderDate: Date; grandTotal: number; currency: string }[];
  /** Category totals for the current window, already in the stated currency. */
  categories: readonly { name: string | null; sales: number }[];
}): StoreSalesSummary {
  const { previousStart, currentStart, end } = storeSalesWindows(args.now);
  const { currency, others } = primaryCurrency(args.orders, args.now);

  const daily = new Map<string, { sales: number; orders: number }>();
  for (let i = 0; i < STORE_SALES_WINDOW_DAYS; i += 1) {
    daily.set(dayOf(new Date(currentStart.getTime() + i * DAY_MS)), { sales: 0, orders: 0 });
  }
  const totals = { current: { sales: 0, orders: 0 }, previous: { sales: 0, orders: 0 } };
  for (const order of args.orders) {
    const at = order.orderDate.getTime();
    if (at < previousStart.getTime() || at >= end.getTime()) continue;
    if (order.currency !== currency) continue;
    const isCurrent = at >= currentStart.getTime();
    const bucket = isCurrent ? totals.current : totals.previous;
    bucket.sales += order.grandTotal;
    bucket.orders += 1;
    const day = isCurrent ? daily.get(dayOf(order.orderDate)) : undefined;
    if (day) {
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
  const mix = [
    ...named,
    ...(rest > 0 ? ([[OTHER_CATEGORIES_LABEL, rest]] as [string, number][]) : []),
  ].map(([name, sales]) => ({
    name,
    sales,
    share: categoryTotal > 0 ? sales / categoryTotal : 0,
  }));

  const average = (bucket: { sales: number; orders: number }) =>
    bucket.orders > 0 ? bucket.sales / bucket.orders : 0;
  const round = (value: number) => Math.round(value * 100) / 100;
  return {
    windowDays: STORE_SALES_WINDOW_DAYS,
    from: dayOf(currentStart),
    to: dayOf(new Date(end.getTime() - DAY_MS)),
    currency,
    otherCurrencies: others,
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

/** Sale orders in a date range that did not come from the seed. */
export function storeSaleOrdersWhere(from: Date, before: Date): Prisma.OrderWhereInput {
  return {
    ...SALE_ORDER_WHERE,
    orderDate: { gte: from, lt: before },
    OR: [{ sourceSystem: null }, { sourceSystem: { not: "seed" } }],
  };
}

export async function loadStoreSales(now: Date): Promise<StoreSalesSummary> {
  const { previousStart, currentStart, end } = storeSalesWindows(now);
  const orders = await prisma.order.findMany({
    where: storeSaleOrdersWhere(previousStart, end),
    select: { orderDate: true, grandTotal: true, currency: true },
  });
  const { currency } = primaryCurrency(orders, now);
  const lines =
    currency == null
      ? []
      : await prisma.orderItem.groupBy({
          by: ["productId"],
          where: {
            productId: { not: null },
            order: { ...storeSaleOrdersWhere(currentStart, end), currency },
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
      currency: order.currency,
    })),
    categories: lines.map((line) => ({
      name: (line.productId && categoryOf.get(line.productId)) || null,
      sales: Number(line._sum.lineSubtotal ?? 0),
    })),
  });
}
