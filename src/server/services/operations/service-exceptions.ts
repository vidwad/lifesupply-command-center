/**
 * Service-exception worklist (OPS-01a, December 2026): the orders that need a
 * service action now, each with the accountable next action, how long it has
 * been outstanding, whether a task already owns it and whether it has been
 * touched before. Read-only apart from the cache; nothing here writes.
 *
 * The rows come from one bounded statement over the last
 * `SERVICE_EXCEPTIONS_WINDOW_DAYS` of order dates (optionally one store), and
 * the delay rules in `delay-rules.ts` are applied in code, so the ops queue,
 * the sweep and this worklist agree on what "delayed" means. An order is in
 * the worklist when at least one of these holds:
 *
 *   exception — Order.exceptionStatus is flagged or in_review (a human or the
 *               sweep flagged it), whatever the order status;
 *   delayed   — the delay rules say delayed (unshipped 7 d, in review 2 d,
 *               shipped 14 d without delivery);
 *   aged      — the delay rules warn (unshipped 3 d) but do not yet delay;
 *   supplier  — an active order whose supplier workflow failed;
 *   payment   — an active order whose payment failed (a dispute, a declined
 *               card on an order still open) or a received order awaiting
 *               payment for `PAYMENT_REVIEW_DAYS`.
 *
 * Cancelled, refunded, delivered and completed orders are never listed
 * unless flagged. A BigCommerce "Incomplete" checkout (status_id 0) is an
 * abandoned cart, not a service case, and is left out unless flagged, both
 * in the statement (so carts cannot fill the LIMIT ahead of real cases) and
 * again in code (docs/42 records the open decision on those rows). Awaiting-payment orders
 * are not sales under the sale rule's payment axis only when the payment
 * failed; `isSale` carries the rule's answer so the page can say so.
 *
 * No customer name, email or address leaves this module: the order number
 * is the key and the order page holds the rest.
 *
 * Performance (docs/44): the statement is bounded by `orderDate` (index
 * `orders_storeId_orderDate_idx` or `orders_orderDate_idx`), the per-order
 * subqueries walk `order_shipments_orderId_sourceSystem_sourceId_key`,
 * `tasks_relatedEntityType_relatedEntityId_idx` and
 * `exceptions_entityType_entityId_idx`, and the result is shared per store
 * for thirty minutes, served stale while the next load runs. It is not
 * warmed at start; the first reader after a deploy pays the load.
 */
import { Prisma, type OrderStatus, type PaymentStatus } from "@prisma/client";

import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import { countsAsSale } from "@/server/services/orders/sale-rule";

import { DELAY_THRESHOLDS, evaluateOrderDelay, type DelayKind } from "./delay-rules";

export const SERVICE_EXCEPTIONS_TTL_MS = 30 * 60 * 1000;
/** One entry per store plus one for "all stores". */
export const SERVICE_EXCEPTIONS_CACHE_ENTRIES = 8;
/** Orders older than this are the archive's problem, not the worklist's. */
export const SERVICE_EXCEPTIONS_WINDOW_DAYS = 120;
/** Oldest first, so a backlog larger than this still shows its oldest rows. */
export const SERVICE_EXCEPTIONS_ROW_LIMIT = 500;
/** A received order awaiting payment this long goes to payment review. */
export const PAYMENT_REVIEW_DAYS = DELAY_THRESHOLDS.UNSHIPPED_WARN_DAYS;

const DAY_MS = 24 * 60 * 60 * 1000;

/** Order statuses still in flight; every other status is terminal. */
export const ACTIVE_ORDER_STATUSES: readonly OrderStatus[] = [
  "received",
  "processing",
  "awaiting_supplier",
  "in_supplier_queue",
  "awaiting_human_review",
  "shipped",
];

/** Order statuses where the supplier, not the store, holds the next step. */
const SUPPLIER_SIDE_STATUSES: ReadonlySet<string> = new Set([
  "awaiting_supplier",
  "in_supplier_queue",
]);
const SUPPLIER_SIDE_WORKFLOWS: ReadonlySet<string> = new Set([
  "pending_assignment",
  "assigned",
  "awaiting_confirmation",
]);

export type ServiceExceptionKind = "exception" | "delayed" | "aged" | "supplier" | "payment";

/** The fixed vocabulary of next actions; the task title and the audit record use it. */
export const NEXT_ACTIONS = [
  "confirm shipment",
  "contact supplier",
  "review payment",
  "confirm delivery",
  "complete review",
  "resolve exception",
] as const;
export type NextAction = (typeof NEXT_ACTIONS)[number];

/** Worklist order: the customer-visible kinds first, then the internal ones. */
const KIND_RANK: Record<ServiceExceptionKind, number> = {
  delayed: 0,
  supplier: 1,
  exception: 2,
  payment: 3,
  aged: 4,
};

export type ServiceExceptionShipment = {
  shippedAt: string | null;
  carrier: string | null;
  trackingNumber: string | null;
};

/** One order as the statement returns it. Enum columns are cast to text. */
export type ServiceExceptionOrderRow = {
  id: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  supplierStatus: string;
  orderDate: Date;
  /** When the synced record last changed: the "as of" timestamp of every status fact. */
  updatedAt: Date;
  exceptionStatus: string;
  exceptionReason: string | null;
  /** BigCommerce status_id from the raw payload, or null for orders from elsewhere. */
  bcStatusId: string | null;
  /** Every shipment, oldest first; `shippedAt` is an ISO string built in SQL, or null. */
  shipments: ServiceExceptionShipment[] | null;
  /** Tasks ever linked to the order, any status. */
  taskCount: number;
  /** The newest active service-exception task on the order, else the newest active task of any kind. */
  openTaskId: string | null;
  /** That task's sourceType (`service_exception` for one Assign action created), or null. */
  openTaskSourceType: string | null;
  /** Exception rows ever raised on the order, any state. */
  exceptionCount: number;
};

export type ServiceExceptionEntry = {
  orderId: string;
  orderNumber: string;
  storeId: string;
  storeName: string;
  status: string;
  paymentStatus: string;
  fulfillmentStatus: string;
  supplierStatus: string;
  /** ISO timestamps; the page formats them. */
  orderDate: string;
  recordAsOf: string;
  shipments: ServiceExceptionShipment[];
  lastShippedAt: string | null;
  exceptionStatus: string;
  exceptionReason: string | null;
  /** The shared sale rule's answer for this order. */
  isSale: boolean;
  /** Calendar days the order has been waiting on its current clock. */
  daysOutstanding: number;
  delayKind: DelayKind;
  delayReason: string | null;
  /** Every reason the order is listed, in rank order. */
  kinds: ServiceExceptionKind[];
  /** The reason that decided the next action. */
  primaryKind: ServiceExceptionKind;
  nextAction: NextAction;
  openTaskId: string | null;
  /** `service_exception` when Assign action created the open task; the page offers Record resolution only then. */
  openTaskSourceType: string | null;
  taskCount: number;
  exceptionCount: number;
  /** A task other than the open one was raised, or more than one exception: someone has been here before. */
  repeatContact: boolean;
};

export type ServiceExceptionWorklist = {
  computedAt: string;
  windowStart: string;
  storeId: string | null;
  /** Rows the statement returned before classification. */
  rowCount: number;
  rowLimitReached: boolean;
  entries: ServiceExceptionEntry[];
  counts: {
    byKind: Record<ServiceExceptionKind, number>;
    byAction: Record<NextAction, number>;
    repeatContact: number;
    withOpenTask: number;
    nonSale: number;
  };
};

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

const ACTIVE_TASK_STATUSES = ["open", "in_progress", "blocked", "awaiting_approval"] as const;

/**
 * The one statement. Either the window (and optionally a store), or one
 * order by id for the "assign action" path, which re-reads the live row
 * rather than trusting the form. Retired orders (DAT-01q) are in neither:
 * the store no longer has them, so there is no service action to take.
 */
export function serviceExceptionOrdersSql(
  args: { since: Date; storeId?: string | null; limit: number } | { orderId: string },
): Prisma.Sql {
  const where =
    "orderId" in args
      ? Prisma.sql`o.id = ${args.orderId}`
      : Prisma.sql`o."orderDate" >= ${args.since}
      ${args.storeId ? Prisma.sql`AND o."storeId" = ${args.storeId}` : Prisma.empty}
      AND (
        o.status IN (${literalList(ACTIVE_ORDER_STATUSES)})
        OR o."exceptionStatus" IN ('flagged', 'in_review')
      )
      AND NOT (
        (o.metadata -> 'bcRaw' ->> 'status_id') = '0'
        AND o."exceptionStatus" NOT IN ('flagged', 'in_review')
      )`;
  const limit = "orderId" in args ? 1 : args.limit;
  return Prisma.sql`
    SELECT
      o.id,
      o."orderNumber",
      o."storeId",
      s.name AS "storeName",
      o.status::text AS status,
      o."paymentStatus"::text AS "paymentStatus",
      o."fulfillmentStatus"::text AS "fulfillmentStatus",
      o."supplierStatus"::text AS "supplierStatus",
      o."orderDate",
      o."updatedAt",
      o."exceptionStatus"::text AS "exceptionStatus",
      o."exceptionReason",
      o.metadata -> 'bcRaw' ->> 'status_id' AS "bcStatusId",
      sh.shipments,
      t."taskCount",
      ot."openTaskId",
      ot."openTaskSourceType",
      (SELECT count(*)::int FROM exceptions e
        WHERE e."entityType" = 'order' AND e."entityId" = o.id) AS "exceptionCount"
    FROM orders o
    JOIN stores s ON s.id = o."storeId"
    LEFT JOIN LATERAL (
      SELECT json_agg(json_build_object(
          'shippedAt', to_char(x."shippedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"'),
          'carrier', x.carrier,
          'trackingNumber', x."trackingNumber"
        ) ORDER BY x."shippedAt" NULLS LAST, x.id) AS shipments
      FROM order_shipments x WHERE x."orderId" = o.id
    ) sh ON true
    LEFT JOIN LATERAL (
      SELECT count(*)::int AS "taskCount"
      FROM tasks x WHERE x."relatedEntityType" = 'Order' AND x."relatedEntityId" = o.id
    ) t ON true
    LEFT JOIN LATERAL (
      SELECT y.id AS "openTaskId", y."sourceType" AS "openTaskSourceType"
      FROM tasks y
      WHERE y."relatedEntityType" = 'Order' AND y."relatedEntityId" = o.id
        AND y.status IN (${literalList(ACTIVE_TASK_STATUSES)})
      ORDER BY (y."sourceType" = 'service_exception') DESC NULLS LAST, y."createdAt" DESC
      LIMIT 1
    ) ot ON true
    WHERE o."deletedAt" IS NULL
      AND ${where}
    ORDER BY o."orderDate" ASC, o.id ASC
    LIMIT ${limit}
  `;
}

/** Pure: the first instant of the window, `days` before `now`. */
export function serviceExceptionsWindowStart(
  now: Date,
  days = SERVICE_EXCEPTIONS_WINDOW_DAYS,
): Date {
  return new Date(now.getTime() - days * DAY_MS);
}

/**
 * Pure: the entry for one row, or null when the order needs no service
 * action. The rules are listed in the module comment; the next action is
 * the first of these that applies:
 *
 *   1. supplier workflow failed            → contact supplier
 *   2. payment failed on an active order   → review payment
 *   3. delayed, delivery clock             → confirm delivery
 *   4. delayed, review clock               → complete review
 *   5. awaiting payment ≥ PAYMENT_REVIEW_DAYS → review payment (nothing
 *                                            ships before it is paid)
 *   6. delayed or aged, unshipped          → contact supplier when the
 *                                            supplier holds it, else confirm shipment
 *   7. flagged or in review                → resolve exception
 */
export function classifyServiceException(
  row: ServiceExceptionOrderRow,
  now: Date,
): ServiceExceptionEntry | null {
  const active = ACTIVE_ORDER_STATUSES.includes(row.status as OrderStatus);
  const flagged = row.exceptionStatus === "flagged" || row.exceptionStatus === "in_review";
  const incompleteCheckout = row.bcStatusId === "0";
  if (incompleteCheckout && !flagged) return null;

  const shipments = row.shipments ?? [];
  const shipmentDates = shipments.map((s) => (s.shippedAt ? new Date(s.shippedAt) : null));
  const lastShippedAt = shipmentDates
    .filter((d): d is Date => d != null)
    .reduce<Date | null>((a, b) => (a && a.getTime() >= b.getTime() ? a : b), null);
  const delay = evaluateOrderDelay({
    status: row.status,
    orderDate: row.orderDate,
    shipmentDates,
    now,
  });
  const daysSinceOrder = Math.max(
    0,
    Math.floor((now.getTime() - row.orderDate.getTime()) / DAY_MS),
  );

  const supplierFailed = active && row.supplierStatus === "failed";
  const paymentFailed = active && row.paymentStatus === "failed";
  const awaitingPayment =
    row.status === "received" &&
    row.paymentStatus === "pending" &&
    daysSinceOrder >= PAYMENT_REVIEW_DAYS;

  const kinds: ServiceExceptionKind[] = [];
  if (delay.delayed) kinds.push("delayed");
  if (supplierFailed) kinds.push("supplier");
  if (flagged) kinds.push("exception");
  if (paymentFailed || awaitingPayment) kinds.push("payment");
  if (!delay.delayed && delay.warning) kinds.push("aged");
  if (kinds.length === 0) return null;
  kinds.sort((a, b) => KIND_RANK[a] - KIND_RANK[b]);

  const supplierSide =
    SUPPLIER_SIDE_STATUSES.has(row.status) || SUPPLIER_SIDE_WORKFLOWS.has(row.supplierStatus);

  let nextAction: NextAction;
  let primaryKind: ServiceExceptionKind;
  if (supplierFailed) {
    nextAction = "contact supplier";
    primaryKind = "supplier";
  } else if (paymentFailed) {
    nextAction = "review payment";
    primaryKind = "payment";
  } else if (delay.delayed && delay.kind === "delivery") {
    nextAction = "confirm delivery";
    primaryKind = "delayed";
  } else if (delay.delayed && delay.kind === "in_review") {
    nextAction = "complete review";
    primaryKind = "delayed";
  } else if (awaitingPayment) {
    nextAction = "review payment";
    primaryKind = "payment";
  } else if ((delay.delayed || delay.warning) && delay.kind === "unshipped") {
    nextAction = supplierSide ? "contact supplier" : "confirm shipment";
    primaryKind = delay.delayed ? "delayed" : "aged";
  } else {
    nextAction = "resolve exception";
    primaryKind = "exception";
  }

  return {
    orderId: row.id,
    orderNumber: row.orderNumber,
    storeId: row.storeId,
    storeName: row.storeName,
    status: row.status,
    paymentStatus: row.paymentStatus,
    fulfillmentStatus: row.fulfillmentStatus,
    supplierStatus: row.supplierStatus,
    orderDate: row.orderDate.toISOString(),
    recordAsOf: row.updatedAt.toISOString(),
    shipments,
    lastShippedAt: lastShippedAt ? lastShippedAt.toISOString() : null,
    exceptionStatus: row.exceptionStatus,
    exceptionReason: row.exceptionReason,
    isSale: countsAsSale({
      status: row.status as OrderStatus,
      paymentStatus: row.paymentStatus as PaymentStatus,
    }),
    daysOutstanding: delay.kind === "none" ? daysSinceOrder : delay.daysOutstanding,
    delayKind: delay.kind,
    delayReason: delay.reason,
    kinds,
    primaryKind,
    nextAction,
    openTaskId: row.openTaskId,
    openTaskSourceType: row.openTaskSourceType,
    taskCount: row.taskCount,
    exceptionCount: row.exceptionCount,
    // The open task is this case's own; a repeat is a task besides it, or a second exception.
    repeatContact: row.taskCount - (row.openTaskId ? 1 : 0) > 0 || row.exceptionCount > 1,
  };
}

function emptyCounts(): ServiceExceptionWorklist["counts"] {
  return {
    byKind: { exception: 0, delayed: 0, aged: 0, supplier: 0, payment: 0 },
    byAction: Object.fromEntries(NEXT_ACTIONS.map((a) => [a, 0])) as Record<NextAction, number>,
    repeatContact: 0,
    withOpenTask: 0,
    nonSale: 0,
  };
}

/** Pure: classifies, ranks and counts the rows. */
export function assembleServiceExceptionWorklist(args: {
  rows: readonly ServiceExceptionOrderRow[];
  now: Date;
  windowStart: Date;
  storeId: string | null;
  rowLimit: number;
}): ServiceExceptionWorklist {
  const entries = args.rows
    .map((row) => classifyServiceException(row, args.now))
    .filter((entry): entry is ServiceExceptionEntry => entry != null)
    .sort(
      (a, b) =>
        KIND_RANK[a.primaryKind] - KIND_RANK[b.primaryKind] ||
        b.daysOutstanding - a.daysOutstanding ||
        a.orderNumber.localeCompare(b.orderNumber),
    );

  const counts = emptyCounts();
  for (const entry of entries) {
    for (const kind of entry.kinds) counts.byKind[kind] += 1;
    counts.byAction[entry.nextAction] += 1;
    if (entry.repeatContact) counts.repeatContact += 1;
    if (entry.openTaskId) counts.withOpenTask += 1;
    if (!entry.isSale) counts.nonSale += 1;
  }

  return {
    computedAt: args.now.toISOString(),
    windowStart: args.windowStart.toISOString(),
    storeId: args.storeId,
    rowCount: args.rows.length,
    rowLimitReached: args.rows.length >= args.rowLimit,
    entries,
    counts,
  };
}

/** The statement, then the pure assembly. */
export async function loadServiceExceptionWorklist(
  storeId: string | null,
  now = new Date(),
): Promise<ServiceExceptionWorklist> {
  const windowStart = serviceExceptionsWindowStart(now);
  const rows = await prisma.$queryRaw<ServiceExceptionOrderRow[]>(
    serviceExceptionOrdersSql({
      since: windowStart,
      storeId,
      limit: SERVICE_EXCEPTIONS_ROW_LIMIT,
    }),
  );
  return assembleServiceExceptionWorklist({
    rows,
    now,
    windowStart,
    storeId,
    rowLimit: SERVICE_EXCEPTIONS_ROW_LIMIT,
  });
}

/**
 * The live entry for one order, whatever its date, or null when it needs no
 * service action now. The assign-action path reads this rather than the
 * cached worklist or the form.
 */
export async function loadServiceExceptionEntry(
  orderId: string,
  now = new Date(),
): Promise<ServiceExceptionEntry | null> {
  const rows = await prisma.$queryRaw<ServiceExceptionOrderRow[]>(
    serviceExceptionOrdersSql({ orderId }),
  );
  const row = rows[0];
  return row ? classifyServiceException(row, now) : null;
}

const worklistCache = createKeyedTtlCache<ServiceExceptionWorklist>(SERVICE_EXCEPTIONS_TTL_MS, {
  staleWhileRevalidate: true,
  maxEntries: SERVICE_EXCEPTIONS_CACHE_ENTRIES,
});

const cacheKey = (storeId: string | null) => storeId ?? "all";

/** The shared worklist for a store (or every store); the last one is served while the next loads. Not warmed. */
export function getServiceExceptionWorklist(
  storeId?: string | null,
): Promise<ServiceExceptionWorklist> {
  const key = storeId ?? null;
  return worklistCache.get(cacheKey(key), () => loadServiceExceptionWorklist(key));
}

/** A task was created for a listed order: the next reader starts a refresh. */
export function expireServiceExceptionWorklist(): void {
  worklistCache.expire();
}
