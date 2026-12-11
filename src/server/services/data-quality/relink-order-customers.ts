/**
 * Relink orders stored without a customer to the customers that exist now
 * (DAT-01a2, December 9, 2026).
 *
 * WHY THIS EXISTS. Until PR #291 the three BigCommerce syncs shared one
 * watermark, so the customers incremental looked back only hours and most
 * registered accounts behind recent orders were never fetched. The order
 * sync, finding no Customer row for the order's `customer_id`, stored the
 * order with `customerId = null` (its "customer-not-synced" case). A later
 * customers full sync creates those accounts, but the order incremental only
 * revisits orders BigCommerce has modified since, so the old orders would
 * stay unlinked. This module closes that gap from the data already stored:
 * every synced order keeps its raw payload in `metadata.bcRaw`, and the
 * payload's `customer_id` plus the order's store identify the customer.
 *
 * WHAT IT TOUCHES. Only `orders.customerId` (and `updatedAt`) on rows whose
 * `customerId` is null, and only to the registered customer with the same
 * store, `sourceSystem = 'bigcommerce'` and `sourceId = customer_id`, exactly
 * the key the order sync uses. Guest orders (`customer_id = 0`) are reported,
 * never relinked here: the sync creates guest customers at sync time, so an
 * unlinked guest order is one without a billing email and nothing can link
 * it. A customer row soft-deleted here is treated as missing, which the sync
 * does not do; the safer reading for a repair. No BigCommerce read or write
 * happens. After the update the lifetime figures of every customer in the
 * affected stores are recomputed through the shared module, the same
 * statement every order sync runs at its end, so they agree with the Order
 * table.
 */
import { Prisma, type PrismaClient } from "@prisma/client";

import { prisma } from "@/server/db/client";
import { recomputeCustomerLifetimeMetrics } from "@/server/services/customers/lifetime-metrics";

/** The sync's identity for registered customers and for synced orders. */
export const BIGCOMMERCE_SOURCE_SYSTEM = "bigcommerce";

/** One unlinked order as the planning query returns it. Counts only leave this module. */
export type UnlinkedOrderRow = {
  orderId: string;
  storeId: string;
  /** `metadata.bcRaw.customer_id` as text; null when the payload is missing. */
  bcCustomerId: string | null;
  /** The registered customer with that id in the same store, if one exists now. */
  customerId: string | null;
};

export type RelinkPlan = {
  /** Orders that can be linked now: a registered customer row exists. */
  linkable: { orderId: string; customerId: string; storeId: string }[];
  /** Registered orders whose customer still is not here (the full sync has not caught them). */
  registeredStillMissing: number;
  /** Guest orders (customer_id 0): the sync could not link them at sync time; left alone. */
  guest: number;
  /** Orders whose stored payload has no usable customer_id. */
  noPayload: number;
  /** Linkable orders per store, for the report and the audit row. */
  linkableByStore: Record<string, number>;
};

/** Pure: sorts the unlinked orders into what can be done and what cannot. */
export function planRelink(rows: readonly UnlinkedOrderRow[]): RelinkPlan {
  const plan: RelinkPlan = {
    linkable: [],
    registeredStillMissing: 0,
    guest: 0,
    noPayload: 0,
    linkableByStore: {},
  };
  for (const row of rows) {
    const bcId = row.bcCustomerId == null ? NaN : Number(row.bcCustomerId);
    if (!Number.isFinite(bcId)) {
      plan.noPayload += 1;
      continue;
    }
    if (bcId <= 0) {
      plan.guest += 1;
      continue;
    }
    if (row.customerId) {
      plan.linkable.push({
        orderId: row.orderId,
        customerId: row.customerId,
        storeId: row.storeId,
      });
      plan.linkableByStore[row.storeId] = (plan.linkableByStore[row.storeId] ?? 0) + 1;
    } else {
      plan.registeredStillMissing += 1;
    }
  }
  return plan;
}

/**
 * The planning query: every synced order without a customer, with the
 * registered customer its payload names when that customer exists in the
 * same store. Bounded to a store when one is given. The join uses the
 * customers' (storeId, sourceSystem, sourceId) unique index (DAT-01j).
 */
export function unlinkedOrdersSql(storeId?: string): Prisma.Sql {
  const storeClause = storeId ? Prisma.sql`AND o."storeId" = ${storeId}` : Prisma.empty;
  return Prisma.sql`
    SELECT
      o.id AS "orderId",
      o."storeId" AS "storeId",
      o.metadata -> 'bcRaw' ->> 'customer_id' AS "bcCustomerId",
      c.id AS "customerId"
    FROM orders o
    LEFT JOIN customers c
      ON c."sourceSystem" = ${BIGCOMMERCE_SOURCE_SYSTEM}
     AND c."sourceId" = o.metadata -> 'bcRaw' ->> 'customer_id'
     AND c."storeId" = o."storeId"
     AND c."deletedAt" IS NULL
    WHERE o."customerId" IS NULL
      AND o."sourceSystem" = ${BIGCOMMERCE_SOURCE_SYSTEM}
      AND o."deletedAt" IS NULL
      ${storeClause}
  `;
}

/**
 * The write: sets each planned order's customer, and only where the order is
 * still unlinked, so a concurrent order sync that linked it first wins.
 * Returns how many rows changed. Batched so the statement stays small.
 */
export async function applyRelink(
  linkable: readonly { orderId: string; customerId: string }[],
  db: Pick<PrismaClient, "$executeRaw"> = prisma,
): Promise<number> {
  const BATCH = 500;
  let changed = 0;
  for (let i = 0; i < linkable.length; i += BATCH) {
    const batch = linkable.slice(i, i + BATCH);
    const values = Prisma.join(batch.map((row) => Prisma.sql`(${row.orderId}, ${row.customerId})`));
    changed += await db.$executeRaw(Prisma.sql`
      UPDATE orders o
      SET "customerId" = v.customer_id, "updatedAt" = NOW()
      FROM (VALUES ${values}) AS v(order_id, customer_id)
      WHERE o.id = v.order_id
        AND o."customerId" IS NULL
        AND o."deletedAt" IS NULL
    `);
  }
  return changed;
}

export type RelinkResult = {
  plan: RelinkPlan;
  /** Orders whose customerId was written; 0 on a dry run. */
  ordersRelinked: number;
  /** Customers whose lifetime figures changed in the recompute; 0 on a dry run. */
  customersRecomputed: number;
  applied: boolean;
};

/**
 * Plans, and with `apply` writes, the relink for one store or every store.
 * The recompute runs per affected store so each statement stays bounded.
 */
export async function relinkOrderCustomers(args: {
  storeId?: string;
  apply: boolean;
}): Promise<RelinkResult> {
  const rows = await prisma.$queryRaw<UnlinkedOrderRow[]>(unlinkedOrdersSql(args.storeId));
  const plan = planRelink(rows);
  if (!args.apply || plan.linkable.length === 0) {
    return { plan, ordersRelinked: 0, customersRecomputed: 0, applied: false };
  }
  const ordersRelinked = await applyRelink(plan.linkable);
  let customersRecomputed = 0;
  for (const storeId of Object.keys(plan.linkableByStore)) {
    customersRecomputed += await recomputeCustomerLifetimeMetrics({ storeId });
  }
  return { plan, ordersRelinked, customersRecomputed, applied: true };
}
