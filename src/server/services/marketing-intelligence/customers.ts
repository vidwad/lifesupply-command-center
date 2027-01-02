/**
 * The Customers view (MI-03c, docs/49 §23): new and returning customers in
 * the period, their net sales, and first-order cohorts with repeat rates.
 * Reads only, from the synced store orders (`sales-intelligence/
 * customer-retention`); shaped here into figures with their coverage.
 *
 * Nothing is shown as whole when it is not: when the last order sync started
 * before the period ends every figure is withheld (the period's later orders
 * are not held); when some buyers' first order is not yet known the counts
 * carry that coverage; net sales follow D-1's 95% rule; a repeat window that
 * has not elapsed is "not yet known", not a low rate.
 *
 * Shared through a keyed TTL cache: the reads are the same for every viewer,
 * and the two queries run one after the other (docs/44).
 */
import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import {
  actual,
  estimate,
  missing,
  notConnected,
  type Figure,
} from "@/server/services/product-intelligence/metrics";
import {
  getFirstOrderCohorts,
  getPeriodCustomers,
  REPEAT_WINDOWS,
  type CohortRow,
  type GroupFigures,
  type PeriodCustomers,
  type RepeatWindow,
} from "@/server/services/sales-intelligence/customer-retention";

import { MIN_SALES_COVERAGE, NET_SALES_NOTE } from "./overview";

export type CustomerRetentionRead = {
  period: PeriodCustomers;
  cohorts: CohortRow[];
  knownThrough: Date;
};

const cache = createKeyedTtlCache<CustomerRetentionRead>(15 * 60_000, {
  maxEntries: 24,
  staleWhileRevalidate: true,
});

/**
 * The period's customer split and the cohorts of the 24 complete months
 * before `now`'s month, for one store.
 */
export function readCustomerRetention(input: {
  storeId: string;
  from: string;
  to: string;
  currency: string;
  now: Date;
  ordersSyncedAt: Date;
}): Promise<CustomerRetentionRead> {
  const knownThrough = new Date(Math.min(input.now.getTime(), input.ordersSyncedAt.getTime()));
  const key = [
    input.storeId,
    input.from,
    input.to,
    input.currency,
    input.now.toISOString().slice(0, 7),
    knownThrough.toISOString().slice(0, 13),
  ].join("|");
  return cache.get(key, async () => {
    const period = await getPeriodCustomers(
      {
        from: new Date(input.from + "T00:00:00Z"),
        to: new Date(Date.parse(input.to + "T00:00:00Z") + 86_400_000),
      },
      { storeId: input.storeId, currency: input.currency },
    );
    const cohorts = await getFirstOrderCohorts({
      storeId: input.storeId,
      currency: input.currency,
      now: input.now,
      knownThrough,
    });
    return { period, cohorts, knownThrough };
  });
}

export type CustomerFigures = {
  buyers: Figure;
  newCustomers: Figure;
  returningCustomers: Figure;
  returningShare: Figure;
  newNetSales: Figure;
  returningNetSales: Figure;
  newNetPerCustomer: Figure;
  returningNetPerCustomer: Figure;
  /** Plain-language notes for the card: unknown first orders, unlinked and seed orders. */
  notes: string[];
};

const FIRST_ORDER_NOTE =
  "First order from the customer's sale orders, recomputed at the end of every order sync";

/** Net sales of a group, or withheld when under D-1's coverage rule. */
function groupNet(g: GroupFigures): Figure {
  if (g.orders === 0) return actual(0, [NET_SALES_NOTE]);
  const coverage = g.ordersMeasured / g.orders;
  if (coverage < MIN_SALES_COVERAGE) {
    return missing(`Net sales measured for ${Math.floor(coverage * 1000) / 10}% of these orders`);
  }
  return estimate(g.netSales, [NET_SALES_NOTE], coverage);
}

function perCustomer(net: Figure, customers: number): Figure {
  if (net.kind === "unavailable") return net;
  if (customers === 0) return missing("No customers in the group");
  return { ...net, value: Math.round((net.value / customers) * 100) / 100 };
}

/**
 * Pure: the period's figures. `stale` is the reason to withhold everything
 * (orders synced only to before the period ends), or null.
 */
export function customerFigures(read: PeriodCustomers, stale: string | null): CustomerFigures {
  if (stale) {
    const off = missing(stale);
    return {
      buyers: off,
      newCustomers: off,
      returningCustomers: off,
      returningShare: off,
      newNetSales: off,
      returningNetSales: off,
      newNetPerCustomer: off,
      returningNetPerCustomer: off,
      notes: [],
    };
  }
  const { new: fresh, returning, unknown_first_order: unknown, unlinked } = read.groups;
  const known = fresh.customers + returning.customers;
  const all = known + unknown.customers;
  // Buyers whose first order is not known yet could be new or returning: the
  // counts are marked with the share known.
  const coverage = all === 0 ? 1 : known / all;
  const notes: string[] = [];
  if (unknown.customers > 0) {
    notes.push(
      `${unknown.customers} buyer${unknown.customers === 1 ? "" : "s"} not yet placed as new or returning (first order not recomputed yet)`,
    );
  }
  if (unlinked.orders > 0) {
    notes.push(
      `${unlinked.orders} sale order${unlinked.orders === 1 ? "" : "s"} with no linked customer, left out`,
    );
  }
  if (read.seedOrders > 0) {
    notes.push(
      `${read.seedOrders} order${read.seedOrders === 1 ? "" : "s"} of seed customers left out`,
    );
  }
  const guests = fresh.guests + returning.guests;
  if (guests > 0) {
    notes.push(
      `Includes ${guests} guest-checkout buyer${guests === 1 ? "" : "s"}, identified by email`,
    );
  }
  const newNetSales = groupNet(fresh);
  const returningNetSales = groupNet(returning);
  return {
    buyers: actual(all, [FIRST_ORDER_NOTE]),
    newCustomers: actual(fresh.customers, [FIRST_ORDER_NOTE], coverage),
    returningCustomers: actual(returning.customers, [FIRST_ORDER_NOTE], coverage),
    returningShare:
      known === 0
        ? missing("No buyers placed as new or returning")
        : actual(returning.customers / known, [FIRST_ORDER_NOTE], coverage),
    newNetSales,
    returningNetSales,
    newNetPerCustomer: perCustomer(newNetSales, fresh.customers),
    returningNetPerCustomer: perCustomer(returningNetSales, returning.customers),
    notes,
  };
}

export type CohortDisplay = {
  month: string;
  customers: number;
  repeat: Record<RepeatWindow, { share: number; count: number } | null>;
  /** Net sales per customer to date, or the reason it is withheld. */
  netPerCustomer: { value: number; coverage: number } | { withheld: string };
};

/** Pure: cohort rows for the table. */
export function cohortDisplay(rows: readonly CohortRow[]): CohortDisplay[] {
  return rows.map((r) => {
    const repeat = Object.fromEntries(
      REPEAT_WINDOWS.map((n) => {
        const count = r.repeat[n];
        return [
          n,
          count == null || r.customers === 0 ? null : { count, share: count / r.customers },
        ];
      }),
    ) as CohortDisplay["repeat"];
    const coverage = r.orders === 0 ? 1 : r.ordersMeasured / r.orders;
    const netPerCustomer =
      r.customers === 0
        ? { withheld: "No new customers" }
        : coverage < MIN_SALES_COVERAGE
          ? { withheld: `Net sales measured for ${Math.floor(coverage * 1000) / 10}% of orders` }
          : { value: Math.round((r.netSales / r.customers) * 100) / 100, coverage };
    return { month: r.month, customers: r.customers, repeat, netPerCustomer };
  });
}

/** The reason every figure is withheld, or null. */
export function customersStaleReason(
  ordersSyncedAt: Date | null,
  periodEnd: Date,
): { kind: "not_synced"; figure: Figure } | { kind: "stale"; reason: string } | null {
  if (!ordersSyncedAt)
    return { kind: "not_synced", figure: notConnected("No successful order sync") };
  if (ordersSyncedAt.getTime() < periodEnd.getTime()) {
    return {
      kind: "stale",
      reason: `Orders are synced only to ${ordersSyncedAt.toISOString().slice(0, 16).replace("T", " ")} UTC, before the period ends`,
    };
  }
  return null;
}
