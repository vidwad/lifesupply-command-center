/**
 * Retiring orders the store no longer has (DAT-01q, December 11, 2026; the
 * owner's decision DAT-POL-9: "Please retire them.").
 *
 * THE ONLY MODULE THAT SETS `deletedAt` ON AN ORDER. A retired order keeps its
 * row, its line items, its shipments and its customer link; it leaves every
 * list, count and figure (`LIVE_ORDER_WHERE` and `o."deletedAt" IS NULL`),
 * the sale rule included. Nothing is ever hard-deleted. The order sync clears
 * the mark if the store ever returns the order again (order-mapper.ts), the
 * same rule as a retired product, so the mark never outlives its evidence.
 *
 * AN ORDER IS RETIRED ONLY ON TWO PIECES OF THE STORE'S OWN WORD, BOTH NOW:
 *   1. it is absent from the store's latest successful full orders walk: a
 *      live BigCommerce row last written before that walk began (the walk
 *      upserts every order its list returns, and a success has no failed
 *      record); and
 *   2. a single-order read of `/v2/orders/{id}` from its own store, made in
 *      this run, answers 404 (`gone`). Every other answer, `different_order`,
 *      `listed`, `archived`, `incomplete` or `unreadable`, never retires.
 * The write itself repeats condition 1 (`updatedAt` before the walk, still
 * live), so a row the sync touched between the read and the write is left.
 *
 * Guards on the walk mirror the catalogue's (catalog-retirement.ts): no walk,
 * a walk with failed records or without a recorded count, or a candidate set
 * larger than a fifth of the store's live orders refuses the whole run.
 *
 * A POSITIVE CONTROL comes before any 404 is believed: the store must return
 * its newest order the walk wrote, with the stored creation time. A wrong
 * store hash, endpoint or path change that answers 404 for every id fails the
 * control and refuses the whole store.
 *
 * Every retirement is audited as `order.retired_from_store` the moment its
 * write succeeds: one row per order up to a cap, and one summary row for the
 * rest. The summary row and the lifetime recompute of every customer linked
 * to a retired order (`customers/lifetime-metrics.ts`, store by store) run
 * even when a later step throws, and the error is then rethrown, because a
 * retired row is no longer a candidate and a re-run could not repair it.
 * Audit rows carry ids, dates and the store's answer, never customer details
 * or amounts.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { MAX_RETIREMENT_SHARE } from "@/server/integrations/bigcommerce/sync/catalog-retirement";
import { logger } from "@/server/logger";
import { recomputeCustomerLifetimeMetrics } from "@/server/services/customers/lifetime-metrics";
import {
  classifyReading,
  SAME_ORDER_TOLERANCE_MS,
  summarise,
  type StoreAnswer,
  type StoreReading,
  type StoreSurvey,
  type SurveyedCandidate,
} from "@/server/services/data-quality/unreturned-orders";
import {
  countUnreturnedCandidates,
  latestFullOrderWalk,
  latestWalkedOrder,
  selectUnreturnedCandidates,
  storeOrderReader,
  type FullOrderWalk,
  type StoreOrderReader,
} from "@/server/services/data-quality/unreturned-orders-reads";

import { countsAsSale, LIVE_ORDER_WHERE } from "./sale-rule";

export type OrderRetirementNotice = "unreturned_order_404";

/** Per-order audit rows are written up to this many; the rest share one summary row. */
export const ORDER_RETIREMENT_AUDIT_ROW_CAP = 100;

/** Pure: the one store answer that retires an order. */
export function retiresOnAnswer(answer: StoreAnswer): boolean {
  return answer === "gone";
}

/**
 * Pure: whether the store's answer for the positive control (an order the
 * walk returned) proves the reads reach the right store. Only a 200 whose
 * creation time matches the stored order date does; anything else is a
 * reason to believe no 404 from this store.
 */
export function controlRefusal(reading: StoreReading, storedOrderDate: Date): string | null {
  if (reading.kind === "not_found")
    return "the store answered 404 for an order its own walk returned, so its 404s prove nothing (wrong store, hash or endpoint?)";
  if (reading.kind === "failed")
    return `the store could not be read for an order its own walk returned (${String(reading.status)})`;
  if (!reading.createdAt)
    return "the store returned the control order without a creation time, so it cannot be matched";
  if (Math.abs(reading.createdAt.getTime() - storedOrderDate.getTime()) > SAME_ORDER_TOLERANCE_MS)
    return "the store returned a different order under the control order's id (wrong store?)";
  return null;
}

export type OrderRetirementDecision = { retire: true } | { retire: false; reason: string };

/** Pure: whether the walk is evidence enough to retire any of its candidates. */
export function orderRetirementDecision(args: {
  walk: FullOrderWalk | null;
  liveCount: number;
  candidateCount: number;
}): OrderRetirementDecision {
  const { walk, liveCount, candidateCount } = args;
  if (!walk) {
    return { retire: false, reason: "No successful full orders walk is on record for the store." };
  }
  if (walk.recordsFailed > 0) {
    return {
      retire: false,
      reason: `The walk failed to store ${walk.recordsFailed} order(s), so absence proves nothing.`,
    };
  }
  if (walk.ordersScanned === null || walk.ordersScanned === 0) {
    return {
      retire: false,
      reason: "The walk recorded no orders returned; an empty store is not believed.",
    };
  }
  if (candidateCount === 0) return { retire: true };
  if (liveCount > 0 && candidateCount / liveCount > MAX_RETIREMENT_SHARE) {
    return {
      retire: false,
      reason:
        `${candidateCount} of ${liveCount} live orders are absent from the walk, more than ` +
        `${Math.round(MAX_RETIREMENT_SHARE * 100)}%; refusing until a person has looked.`,
    };
  }
  return { retire: true };
}

export type OrderRetirementRun = {
  storeId: string;
  applied: boolean;
  walk: { syncLogId: string; startedAt: Date } | null;
  /** Why nothing was retired, when the run refused. Null when it proceeded. */
  refused: string | null;
  /** Every candidate with the store's answer now; when refused, unread (`unreadable`). */
  survey: StoreSurvey;
  /** Candidates the store answered 404 to: retired, or retirable on a dry run. */
  gone: number;
  /** Of those, the ones that count as sales under the sale rule before retirement. */
  goneSales: number;
  /** Rows whose `deletedAt` this run set. 0 on a dry run. */
  retired: number;
  /** Answered 404 but changed since the walk began, between read and write; left live. */
  leftChanged: number;
  /** Open Exception rows naming a gone order; left as they are, for a person to close. */
  openExceptions: number;
  /** Customers whose lifetime figures changed in the recompute. 0 on a dry run. */
  customersRecomputed: number;
};

/**
 * One store's run. On a dry run it reads the store for every candidate and
 * reports what would be retired; with `apply` it retires each order the store
 * answers 404 to, immediately after that order's read.
 */
export async function retireUnreturnedOrders(args: {
  storeId: string;
  apply: boolean;
  limit?: number | null;
  actorUserId?: string | null;
  /** For tests: answers in place of the store. Default: the store's own API. */
  readOrder?: StoreOrderReader;
}): Promise<OrderRetirementRun> {
  const walk = await latestFullOrderWalk(args.storeId);
  const refuse = (
    refused: string,
    unread: readonly Omit<SurveyedCandidate, "answer">[] = [],
  ): OrderRetirementRun => ({
    storeId: args.storeId,
    applied: false,
    walk: walk ? { syncLogId: walk.syncLogId, startedAt: walk.startedAt } : null,
    refused,
    survey: summarise(unread.map((c) => ({ ...c, answer: "unreadable" as const }))),
    gone: 0,
    goneSales: 0,
    retired: 0,
    leftChanged: 0,
    openExceptions: 0,
    customersRecomputed: 0,
  });
  if (!walk) return refuse("No successful full orders walk is on record for the store.");

  const otherStoreIds = (await prisma.store.findMany({ select: { id: true } }))
    .map((s) => s.id)
    .filter((id) => id !== args.storeId);
  const candidates = await selectUnreturnedCandidates({
    storeId: args.storeId,
    walkStartedAt: walk.startedAt,
    otherStoreIds,
    limit: args.limit,
  });
  const liveCount = await prisma.order.count({
    where: { storeId: args.storeId, sourceSystem: "bigcommerce", ...LIVE_ORDER_WHERE },
  });
  // The guard weighs every candidate, not just the ones a --limit takes.
  const candidateCount =
    args.limit != null && candidates.length === args.limit
      ? await countUnreturnedCandidates(args.storeId, walk.startedAt)
      : candidates.length;
  const decision = orderRetirementDecision({ walk, liveCount, candidateCount });
  if (!decision.retire) return refuse(decision.reason, candidates);

  let read = args.readOrder;
  if (!read && candidates.length > 0) {
    const reader = await storeOrderReader(args.storeId);
    if (!reader.ok) return refuse(`The store cannot be read: ${reader.reason}`, candidates);
    read = reader.read;
  }

  // The positive control (F2 of the PR #335 review): before any 404 is
  // believed, the store must return an order its own walk returned.
  if (candidates.length > 0) {
    const control = await latestWalkedOrder(args.storeId, walk.startedAt);
    if (!control)
      return refuse(
        "Positive control failed: no order written by the walk to check the store against.",
        candidates,
      );
    const failure = controlRefusal(await read!(control.sourceId), control.orderDate);
    if (failure)
      return refuse(
        `Positive control failed on order ${control.sourceId}: ${failure}.`,
        candidates,
      );
  }

  const surveyed: SurveyedCandidate[] = [];
  const retired: RetiredOrder[] = [];
  const goneIds: string[] = [];
  let goneSales = 0;
  let leftChanged = 0;
  const retiredAt = new Date();
  const audit = auditContext(walk, retiredAt, args);
  let customersRecomputed = 0;
  try {
    for (const candidate of candidates) {
      const reading = await read!(candidate.sourceId);
      const answer = classifyReading(reading, candidate.orderDate);
      const row: SurveyedCandidate = { ...candidate, answer };
      surveyed.push(row);
      if (!retiresOnAnswer(answer)) continue;
      goneIds.push(candidate.id);
      const sale = countsAsSale(candidate);
      if (sale) goneSales += 1;
      if (!args.apply) continue;
      // Condition 1 again, at the write: still live, and still not written
      // since the walk began. A sync that touched the row in between wins.
      const { count } = await prisma.order.updateMany({
        where: {
          id: candidate.id,
          storeId: args.storeId,
          deletedAt: null,
          updatedAt: { lt: walk.startedAt },
        },
        data: { deletedAt: retiredAt },
      });
      if (count !== 1) {
        leftChanged += 1;
        continue;
      }
      const order: RetiredOrder = { ...row, customerId: candidate.customerId, sale };
      retired.push(order);
      // Audited the moment it is retired, so a later failure cannot leave a
      // retired order without its row (F1 of the PR #335 review).
      if (retired.length <= ORDER_RETIREMENT_AUDIT_ROW_CAP) await auditRetirement(order, audit);
    }
  } finally {
    // Whatever happened above, every order already retired is accounted for:
    // the overflow summary row and the linked customers' recompute. When this
    // block runs on an error, that error is rethrown once it finishes.
    if (retired.length > 0) {
      await auditOverflow(retired.slice(ORDER_RETIREMENT_AUDIT_ROW_CAP), audit);
      customersRecomputed = await recomputeLinkedCustomers(retired);
      logger.info(
        { storeId: args.storeId, retired: retired.length, leftChanged, customersRecomputed },
        "orders retired: the store no longer has them",
      );
    }
  }

  const openExceptions =
    goneIds.length === 0
      ? 0
      : await prisma.exception.count({
          where: {
            entityType: "order",
            entityId: { in: goneIds },
            status: { in: ["open", "investigating", "blocked"] },
          },
        });

  return {
    storeId: args.storeId,
    applied: args.apply && retired.length > 0,
    walk: { syncLogId: walk.syncLogId, startedAt: walk.startedAt },
    refused: null,
    survey: summarise(surveyed),
    gone: goneIds.length,
    goneSales,
    retired: retired.length,
    leftChanged,
    openExceptions,
    customersRecomputed,
  };
}

type RetiredOrder = SurveyedCandidate & { customerId: string | null; sale: boolean };

type AuditContext = {
  actorUserId: string | null;
  storeId: string;
  common: {
    noticedBy: OrderRetirementNotice;
    retiredAt: string;
    storeId: string;
    walkSyncLogId: string;
    walkStartedAt: string;
  };
};

function auditContext(
  walk: FullOrderWalk,
  retiredAt: Date,
  args: { storeId: string; actorUserId?: string | null },
): AuditContext {
  return {
    actorUserId: args.actorUserId ?? null,
    storeId: args.storeId,
    common: {
      noticedBy: "unreturned_order_404",
      retiredAt: retiredAt.toISOString(),
      storeId: args.storeId,
      walkSyncLogId: walk.syncLogId,
      walkStartedAt: walk.startedAt.toISOString(),
    },
  };
}

/** One order's audit row, written right after its retirement. `writeAudit` never throws. */
async function auditRetirement(order: RetiredOrder, ctx: AuditContext): Promise<void> {
  await writeAudit({
    actorUserId: ctx.actorUserId,
    action: "order.retired_from_store",
    entityType: "Order",
    entityId: order.id,
    beforeData: { deletedAt: null },
    afterData: {
      ...ctx.common,
      bigCommerceOrderId: order.sourceId,
      orderDate: order.orderDate.toISOString(),
      storeAnswer: order.answer,
      countedAsSale: order.sale,
      copyOfOtherStore: order.copyOfOtherStore,
    },
  });
}

/** One summary row for the orders retired beyond the per-order cap. */
async function auditOverflow(rest: readonly RetiredOrder[], ctx: AuditContext): Promise<void> {
  if (rest.length === 0) return;
  await writeAudit({
    actorUserId: ctx.actorUserId,
    action: "order.retired_from_store",
    entityType: "Store",
    entityId: ctx.storeId,
    afterData: {
      ...ctx.common,
      summaryOf: rest.length,
      orders: rest.map((order) => ({ id: order.id, bigCommerceOrderId: order.sourceId })),
    },
  });
}

/**
 * The shared recompute, once for each store whose customers are linked to a
 * retired order. A customer without a store (none are expected) falls back
 * to the all-stores recompute, so no linked customer is missed.
 */
async function recomputeLinkedCustomers(
  retired: readonly { customerId: string | null }[],
): Promise<number> {
  const customerIds = [
    ...new Set(retired.map((o) => o.customerId).filter((id): id is string => id !== null)),
  ];
  if (customerIds.length === 0) return 0;
  const customers = await prisma.customer.findMany({
    where: { id: { in: customerIds } },
    select: { storeId: true },
  });
  if (customers.some((c) => c.storeId === null)) return recomputeCustomerLifetimeMetrics();
  let changed = 0;
  for (const storeId of new Set(customers.map((c) => c.storeId as string))) {
    changed += await recomputeCustomerLifetimeMetrics({ storeId });
  }
  return changed;
}
