/**
 * Pure assembly of the pack from query rows (RPT-01b). Rates are null, never
 * 0, when the denominator is zero; money is rounded to cents; a figure with
 * no source is `missing`.
 */
import { evaluateOrderDelay } from "@/server/services/operations/delay-rules";

import {
  figure,
  PACK_DECISIONS,
  type CommercialPack,
  type ComparisonSales,
  type PackPeriod,
  type SalesSection,
  type StorePack,
} from "./contract";
import type {
  CategoryMixRow,
  CustomersRow,
  LinesRow,
  OpenOrderRow,
  OrdersRow,
  PaymentMethodRow,
  TopProductRow,
} from "./queries";

export const cents = (n: number): number => Math.round(n * 100) / 100;
export const rate = (num: number, den: number): number | null => (den > 0 ? num / den : null);

/** The currency statement for a month: one currency, "mixed", or the default when no sale order exists. */
export function currencyOf(currencies: string | null, fallback = "CAD"): string {
  if (!currencies) return fallback;
  const set = new Set(
    currencies
      .split(",")
      .map((c) => c.trim())
      .filter(Boolean),
  );
  if (set.size === 0) return fallback;
  return set.size === 1 ? [...set][0]! : "mixed";
}

export function salesSection(o: OrdersRow, methods: readonly PaymentMethodRow[]): SalesSection {
  const gross = cents(o.grossSales);
  const partialRefunds = cents(o.partialRefunds);
  return {
    orders: figure.measured(o.saleOrders),
    grossSales: figure.measured(gross),
    productSales: figure.measured(
      cents(o.productSales),
      undefined,
      o.subtotalFallbackOrders > 0
        ? `${o.subtotalFallbackOrders} orders used the ex-tax subtotal because the store sent no inclusive figure`
        : undefined,
    ),
    discounts: figure.measured(cents(o.discounts)),
    shipping: figure.measured(cents(o.shipping)),
    tax: figure.measured(cents(o.tax)),
    partialRefunds: figure.measured(partialRefunds),
    netSales: figure.derived(
      cents(gross - partialRefunds),
      "gross sales minus partial refunds on sale orders",
    ),
    averageOrderValue: figure.derived(o.saleOrders > 0 ? cents(gross / o.saleOrders) : null),
    paymentMethods: methods.map((m) => ({
      method: m.method ?? "unknown",
      orders: m.orders,
      grossSales: cents(m.grossSales),
    })),
  };
}

export function comparisonSales(period: PackPeriod, o: OrdersRow | null): ComparisonSales | null {
  if (
    !o ||
    (o.saleOrders === 0 && o.fullyRefundedCount === 0 && o.cancelledOrDeclinedCount === 0)
  ) {
    return null;
  }
  const s = salesSection(o, []);
  return {
    period: { ...period, currency: currencyOf(o.currencies, period.currency) },
    orders: s.orders,
    grossSales: s.grossSales,
    productSales: s.productSales,
    partialRefunds: s.partialRefunds,
    netSales: s.netSales,
    averageOrderValue: s.averageOrderValue,
  };
}

export function delayedCount(open: readonly OpenOrderRow[], now: Date): number {
  let delayed = 0;
  for (const row of open) {
    const verdict = evaluateOrderDelay({
      status: row.status,
      orderDate: row.orderDate,
      shipmentDates: row.shipmentDates,
      now,
    });
    if (verdict.delayed) delayed += 1;
  }
  return delayed;
}

export type StoreRows = {
  storeId: string;
  storeName: string;
  period: PackPeriod;
  orders: OrdersRow;
  paymentMethods: PaymentMethodRow[];
  lines: LinesRow;
  topProducts: TopProductRow[];
  categoryMix: CategoryMixRow[];
  customers: CustomersRow;
  openOrders: OpenOrderRow[];
  freshness: Record<string, string>;
  ordersWithoutCustomerAllTime: number;
  prior: { period: PackPeriod; orders: OrdersRow | null };
  lastYear: { period: PackPeriod; orders: OrdersRow | null };
};

export function assembleStorePack(rows: StoreRows, now: Date): StorePack {
  const o = rows.orders;
  const l = rows.lines;
  const c = rows.customers;
  const period = {
    ...rows.period,
    // A month with no sale order shows the default currency; stated on the page.
    currency: currencyOf(o.currencies, rows.period.currency),
  };
  const linkRate = rate(o.saleOrdersWithCustomer, o.saleOrders);
  const lineCoverage = rate(o.saleOrdersWithLines, o.saleOrders);
  const walked = rows.categoryMix.filter((r) => r.category !== null);
  const walkedSales = walked.reduce((n, r) => n + r.lineSalesExTax, 0);
  const allSales = rows.categoryMix.reduce((n, r) => n + r.lineSalesExTax, 0);

  return {
    storeId: rows.storeId,
    storeName: rows.storeName,
    period,
    sales: salesSection(o, rows.paymentMethods),
    excluded: {
      fullyRefunded: {
        count: figure.measured(o.fullyRefundedCount),
        value: figure.measured(cents(o.fullyRefundedValue)),
      },
      cancelledOrDeclined: {
        count: figure.measured(o.cancelledOrDeclinedCount),
        value: figure.measured(cents(o.cancelledOrDeclinedValue)),
      },
      otherNonSale: {
        count: figure.measured(
          o.allOrders - o.saleOrders - o.fullyRefundedCount - o.cancelledOrDeclinedCount,
          undefined,
          "non-sale orders in neither row above, e.g. a refunded status with a partial amount",
        ),
      },
      allOrders: figure.measured(o.allOrders, undefined, "sales plus the excluded rows"),
    },
    lines: {
      units: figure.measured(l.units, lineCoverage),
      lineSalesExTax: figure.measured(cents(l.lineSalesExTax), lineCoverage),
      lineSalesIncTax: figure.measured(cents(l.lineSalesIncTax), lineCoverage),
      headerLineGap: figure.measured(
        cents(o.productSalesOrdersWithLines - l.lineSalesIncTax),
        lineCoverage,
        "header subtotal of orders with lines minus their inc-tax line total",
      ),
    },
    customers: {
      buying: figure.measured(c.buying, linkRate),
      noCustomer: figure.measured(o.saleOrders - o.saleOrdersWithCustomer),
      newCustomers: figure.estimated(
        c.newCustomers,
        linkRate,
        "over linked customers; unlinked earlier orders make a returning customer read as new",
      ),
      returningCustomers: figure.estimated(
        c.returningCustomers,
        linkRate,
        c.unknownFirstOrder > 0
          ? `over linked customers; ${c.unknownFirstOrder} buyers have no first-order date yet and are in neither row`
          : "over linked customers",
      ),
      guestShare: figure.measured(rate(c.guests, c.buying), linkRate, "share of distinct buyers"),
      customerType: figure.missing("every customer is customerType = unknown"),
    },
    products: {
      top: rows.topProducts.map((p) => ({ ...p, lineSalesExTax: cents(p.lineSalesExTax) })),
      categoryMix: walked.map((r) => ({
        category: r.category!,
        lineSalesExTax: cents(r.lineSalesExTax),
        share: walkedSales > 0 ? r.lineSalesExTax / walkedSales : 0,
      })),
      categoryCoverage: rate(walkedSales, allSales),
    },
    margin: {
      grossMargin: figure.missing("no cost source; DAT-POL-6"),
      directCosts: figure.missing("no source"),
    },
    operations: {
      asAt: now.toISOString(),
      openExceptions: figure.measured(o.openExceptions, undefined, "as at generation"),
      delayedOrders: figure.measured(
        delayedCount(rows.openOrders, now),
        undefined,
        "as at generation",
      ),
      awaitingPayment: figure.measured(
        o.awaitingPaymentCount,
        undefined,
        `value ${cents(o.awaitingPaymentValue)}`,
      ),
      disputed: figure.measured(o.disputedCount, undefined, `value ${cents(o.disputedValue)}`),
      incomplete: figure.measured(
        o.incompleteCount,
        undefined,
        `value ${cents(o.incompleteValue)}`,
      ),
    },
    external: {
      marketing: figure.missing("Mailchimp not connected"),
      traffic: figure.missing("GA4 not connected; ANL-01"),
      accounting: figure.missing("QuickBooks not connected; order figures are never a substitute"),
    },
    coverage: {
      lineCoverage,
      customerLinkRate: linkRate,
      costKnownRate: rate(l.linesWithCost, l.lines),
      lastSuccessfulRunByType: rows.freshness,
      ordersWithoutCustomer: rows.ordersWithoutCustomerAllTime,
      subtotalFallbackOrders: o.subtotalFallbackOrders,
    },
    comparisons: {
      priorMonth: comparisonSales(rows.prior.period, rows.prior.orders),
      sameMonthLastYear: comparisonSales(rows.lastYear.period, rows.lastYear.orders),
    },
  };
}

/** Sums the stores' sales sections when they share one currency. */
export function consolidate(stores: readonly StorePack[]): CommercialPack["consolidated"] {
  const currencies = new Set(stores.map((s) => s.period.currency));
  if (currencies.size > 1 || currencies.has("mixed")) return { currency: "mixed" };
  const sum = (pick: (s: StorePack) => number | null) =>
    cents(stores.reduce((n, s) => n + (pick(s) ?? 0), 0));
  const orders = stores.reduce((n, s) => n + (s.sales.orders.value ?? 0), 0);
  const gross = sum((s) => s.sales.grossSales.value);
  const partial = sum((s) => s.sales.partialRefunds.value);
  const methods = new Map<string, { orders: number; grossSales: number }>();
  for (const s of stores) {
    for (const m of s.sales.paymentMethods) {
      const cur = methods.get(m.method) ?? { orders: 0, grossSales: 0 };
      methods.set(m.method, {
        orders: cur.orders + m.orders,
        grossSales: cur.grossSales + m.grossSales,
      });
    }
  }
  return {
    orders: figure.measured(orders),
    grossSales: figure.measured(gross),
    productSales: figure.measured(sum((s) => s.sales.productSales.value)),
    discounts: figure.measured(sum((s) => s.sales.discounts.value)),
    shipping: figure.measured(sum((s) => s.sales.shipping.value)),
    tax: figure.measured(sum((s) => s.sales.tax.value)),
    partialRefunds: figure.measured(partial),
    netSales: figure.derived(
      cents(gross - partial),
      "gross sales minus partial refunds on sale orders",
    ),
    averageOrderValue: figure.derived(orders > 0 ? cents(gross / orders) : null),
    paymentMethods: [...methods.entries()]
      .map(([method, v]) => ({ method, orders: v.orders, grossSales: cents(v.grossSales) }))
      .sort((a, b) => b.grossSales - a.grossSales),
  };
}

export function assemblePack(args: {
  period: PackPeriod;
  stores: StorePack[];
  now: Date;
}): CommercialPack {
  return {
    generatedAt: args.now.toISOString(),
    period: args.period,
    stores: args.stores,
    consolidated: consolidate(args.stores),
    decisions: PACK_DECISIONS,
  };
}
