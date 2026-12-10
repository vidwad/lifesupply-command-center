/**
 * Resolution baseline for service exceptions (OPS-01b, December 2026): per
 * store and per UTC calendar week, how many service-exception tasks were
 * created, how many were resolved, how long resolution took (median and
 * p90 hours from the task's creation to its `completedAt`), how many were
 * still open at the week's end, and what share of the week's new tasks were
 * a repeat contact (the order already had such a task). Read-only apart from
 * the cache; nothing here writes.
 *
 * The population is tasks with sourceType `service_exception`, which only
 * "Assign action" on the worklist creates, so the measure is of the OPS-01
 * flow and nothing else. No such task existed before OPS-01a shipped on
 * December 10, 2026, so the baseline starts from the first week with data
 * and the page hides the empty weeks before it.
 *
 * Definitions (all UTC until DAT-POL-5):
 *   week        — Monday 00:00 to the next Monday 00:00, labelled by the Monday;
 *                 the current, partial week is the last row;
 *   created     — tasks whose `createdAt` falls in the week;
 *   resolved    — tasks whose `completedAt` falls in the week (status completed);
 *                 the median and p90 are over that cohort, by completion week,
 *                 so a week's figures are settled once the week ends;
 *   backlog     — tasks created before the week's end and not completed by
 *                 then; a task the Tasks page cancelled is left out of every
 *                 week, because the schema does not date the cancellation;
 *   repeat      — a task created in the week whose order already had an
 *                 earlier service-exception task in the rows read.
 *
 * One statement joins each task to its order for the store and reads the
 * tasks created in the window plus every task still in an active status,
 * whatever its age, so the backlog and the open count stay true once the
 * flow is older than twelve weeks (lead's decision, December 2026). It is
 * read newest first under a row limit, so hitting the cap drops the oldest
 * weeks, not the newest; the arithmetic sorts the rows oldest first again
 * before the repeat detection. Tasks has no index on `sourceType` or
 * `createdAt`, so this is a scan of the tasks table (13 rows on production
 * on December 10, 2026; the lead's EXPLAIN measured 0.2 ms). The result is
 * shared per store for thirty minutes, served stale while the next load
 * runs, marked stale when a resolution is recorded, and not warmed at start.
 */
import { Prisma } from "@prisma/client";

import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";

export const RESOLUTION_METRICS_TTL_MS = 30 * 60 * 1000;
export const RESOLUTION_METRICS_CACHE_ENTRIES = 8;
/** Weeks shown, counting the current partial week. */
export const RESOLUTION_METRICS_WEEKS = 12;
/** Tasks read, oldest first; the worklist creates at most a few hundred a week. */
export const RESOLUTION_METRICS_ROW_LIMIT = 5000;

const HOUR_MS = 60 * 60 * 1000;
const DAY_MS = 24 * HOUR_MS;
const WEEK_MS = 7 * DAY_MS;

/** The statuses the tasks service treats as active; a task in any other status has left the backlog. */
const ACTIVE_TASK_STATUSES: ReadonlySet<string> = new Set([
  "open",
  "in_progress",
  "blocked",
  "awaiting_approval",
]);

/** One task as the statement returns it. */
export type ResolutionTaskRow = {
  id: string;
  orderId: string;
  storeId: string;
  status: string;
  createdAt: Date;
  completedAt: Date | null;
  /** `metadata.resolution.code` when "Record resolution" closed it; null for any other completion. */
  resolutionCode: string | null;
};

export type WeekResolutionMetrics = {
  /** The Monday, `YYYY-MM-DD` (UTC). */
  weekStart: string;
  /** True for the last row, whose week has not ended. */
  partial: boolean;
  created: number;
  resolved: number;
  /** Hours from creation to completion over the tasks resolved in the week; null when none. */
  medianHours: number | null;
  p90Hours: number | null;
  /** Tasks created by the week's end and not completed by then. */
  backlogAtWeekEnd: number;
  /** Tasks created in the week whose order already had a service-exception task. */
  repeatCreated: number;
  /** `repeatCreated / created`, or null when nothing was created. */
  repeatContactShare: number | null;
};

export type ResolutionSummary = {
  created: number;
  resolved: number;
  /** Tasks in an active status now. */
  openNow: number;
  medianHours: number | null;
  p90Hours: number | null;
  /** Distinct orders with at least one task, and those with more than one. */
  orders: number;
  ordersWithRepeat: number;
  repeatContactShare: number | null;
  /** Resolved tasks by resolution code; "unrecorded" when completed elsewhere. */
  byCode: Record<string, number>;
};

export type StoreResolutionMetrics = {
  storeId: string;
  weeks: WeekResolutionMetrics[];
  summary: ResolutionSummary;
};

export type ResolutionMetrics = {
  computedAt: string;
  /** First instant of the oldest week shown. */
  windowStart: string;
  storeId: string | null;
  rowCount: number;
  rowLimitReached: boolean;
  /** Every week in the window, oldest first, over all rows read. */
  total: StoreResolutionMetrics;
  /** The same per store, stores in id order. */
  stores: StoreResolutionMetrics[];
  /** Index into `weeks` of the first week with a created task, or null when there is none. */
  firstWeekWithData: number | null;
};

/** Pure: Monday 00:00 UTC of the week holding `at`. */
export function utcWeekStart(at: Date): Date {
  const day = at.getUTCDay(); // 0 Sunday … 6 Saturday
  const sinceMonday = (day + 6) % 7;
  return new Date(Date.UTC(at.getUTCFullYear(), at.getUTCMonth(), at.getUTCDate() - sinceMonday));
}

/** Pure: the Monday `weeks - 1` weeks before the current week's Monday. */
export function resolutionMetricsWindowStart(now: Date, weeks = RESOLUTION_METRICS_WEEKS): Date {
  return new Date(utcWeekStart(now).getTime() - (weeks - 1) * WEEK_MS);
}

/** Pure: the median of a list (mean of the two middle values when even), or null when empty. */
export function median(values: readonly number[]): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  return sorted.length % 2 === 1 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

/** Pure: nearest-rank percentile (the smallest value at or above `p` of the list), or null when empty. */
export function percentile(values: readonly number[], p: number): number | null {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const rank = Math.max(1, Math.ceil(p * sorted.length));
  return sorted[rank - 1]!;
}

const round1 = (value: number | null): number | null =>
  value == null ? null : Math.round(value * 10) / 10;

const hoursBetween = (from: Date, to: Date): number => (to.getTime() - from.getTime()) / HOUR_MS;

/** The statuses the tasks service treats as active, as a quoted SQL list. Our own constants. */
const ACTIVE_TASK_STATUS_LIST = Prisma.raw(
  [...ACTIVE_TASK_STATUSES].map((status) => `'${status}'`).join(", "),
);

/**
 * The one statement: service-exception tasks created in the window, plus
 * any still active whatever their age, newest first under the limit, each
 * with its order's store. The order join is a primary-key lookup per task;
 * no customer column is read.
 */
export function resolutionTasksSql(args: {
  since: Date;
  storeId?: string | null;
  limit: number;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT
      t.id,
      t."relatedEntityId" AS "orderId",
      o."storeId",
      t.status::text AS status,
      t."createdAt",
      t."completedAt",
      t.metadata -> 'resolution' ->> 'code' AS "resolutionCode"
    FROM tasks t
    JOIN orders o ON o.id = t."relatedEntityId"
    WHERE t."sourceType" = 'service_exception'
      AND t."relatedEntityType" = 'Order'
      AND (t."createdAt" >= ${args.since} OR t.status IN (${ACTIVE_TASK_STATUS_LIST}))
      ${args.storeId ? Prisma.sql`AND o."storeId" = ${args.storeId}` : Prisma.empty}
    ORDER BY t."createdAt" DESC, t.id DESC
    LIMIT ${args.limit}
  `;
}

/** Pure: the rows oldest first, whatever order they arrived in. */
function oldestFirst(rows: readonly ResolutionTaskRow[]): ResolutionTaskRow[] {
  return [...rows].sort(
    (a, b) => a.createdAt.getTime() - b.createdAt.getTime() || a.id.localeCompare(b.id),
  );
}

type Week = { start: Date; end: Date };

function weekBuckets(windowStart: Date, now: Date): Week[] {
  const weeks: Week[] = [];
  const lastStart = utcWeekStart(now).getTime();
  for (let start = windowStart.getTime(); start <= lastStart; start += WEEK_MS) {
    weeks.push({ start: new Date(start), end: new Date(start + WEEK_MS) });
  }
  return weeks;
}

/** Pure: the figures for one set of rows (one store, or every store). */
export function computeStoreMetrics(args: {
  storeId: string;
  rows: readonly ResolutionTaskRow[];
  weeks: readonly Week[];
  now: Date;
}): StoreResolutionMetrics {
  // Rows arrive oldest first; a task is a repeat when its order was seen before it.
  const seenOrders = new Set<string>();
  const repeatTaskIds = new Set<string>();
  const tasksPerOrder = new Map<string, number>();
  for (const row of args.rows) {
    if (seenOrders.has(row.orderId)) repeatTaskIds.add(row.id);
    seenOrders.add(row.orderId);
    tasksPerOrder.set(row.orderId, (tasksPerOrder.get(row.orderId) ?? 0) + 1);
  }

  const completed = (row: ResolutionTaskRow): row is ResolutionTaskRow & { completedAt: Date } =>
    row.status === "completed" && row.completedAt != null;

  const weeks = args.weeks.map<WeekResolutionMetrics>((week, index) => {
    const inWeek = (at: Date) => at >= week.start && at < week.end;
    const createdRows = args.rows.filter((row) => inWeek(row.createdAt));
    const resolvedRows = args.rows.filter((row) => completed(row) && inWeek(row.completedAt));
    const hours = resolvedRows.map((row) => hoursBetween(row.createdAt, row.completedAt!));
    const backlog = args.rows.filter(
      (row) =>
        row.createdAt < week.end &&
        row.status !== "cancelled" &&
        !(completed(row) && row.completedAt < week.end),
    ).length;
    const repeatCreated = createdRows.filter((row) => repeatTaskIds.has(row.id)).length;
    return {
      weekStart: week.start.toISOString().slice(0, 10),
      partial: index === args.weeks.length - 1 && week.end > args.now,
      created: createdRows.length,
      resolved: resolvedRows.length,
      medianHours: round1(median(hours)),
      p90Hours: round1(percentile(hours, 0.9)),
      backlogAtWeekEnd: backlog,
      repeatCreated,
      repeatContactShare: createdRows.length > 0 ? repeatCreated / createdRows.length : null,
    };
  });

  const completedRows = args.rows.filter(completed);
  const allHours = completedRows.map((row) => hoursBetween(row.createdAt, row.completedAt));
  const byCode: Record<string, number> = {};
  for (const row of completedRows) {
    const code = row.resolutionCode ?? "unrecorded";
    byCode[code] = (byCode[code] ?? 0) + 1;
  }
  const ordersWithRepeat = [...tasksPerOrder.values()].filter((count) => count > 1).length;

  return {
    storeId: args.storeId,
    weeks,
    summary: {
      created: args.rows.length,
      resolved: completedRows.length,
      openNow: args.rows.filter((row) => ACTIVE_TASK_STATUSES.has(row.status)).length,
      medianHours: round1(median(allHours)),
      p90Hours: round1(percentile(allHours, 0.9)),
      orders: tasksPerOrder.size,
      ordersWithRepeat,
      repeatContactShare: tasksPerOrder.size > 0 ? ordersWithRepeat / tasksPerOrder.size : null,
      byCode,
    },
  };
}

/** Pure: buckets the rows into weeks, for every store together and each store alone. */
export function assembleResolutionMetrics(args: {
  rows: readonly ResolutionTaskRow[];
  now: Date;
  windowStart: Date;
  storeId: string | null;
  rowLimit: number;
}): ResolutionMetrics {
  const weeks = weekBuckets(args.windowStart, args.now);
  // The statement reads newest first so the cap drops old weeks; the arithmetic wants oldest first.
  const rows = oldestFirst(args.rows);
  const total = computeStoreMetrics({ storeId: "all", rows, weeks, now: args.now });

  const byStore = new Map<string, ResolutionTaskRow[]>();
  for (const row of rows) {
    const list = byStore.get(row.storeId);
    if (list) list.push(row);
    else byStore.set(row.storeId, [row]);
  }
  const stores = [...byStore.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([storeId, rows]) => computeStoreMetrics({ storeId, rows, weeks, now: args.now }));

  const firstIndex = total.weeks.findIndex((week) => week.created > 0);

  return {
    computedAt: args.now.toISOString(),
    windowStart: args.windowStart.toISOString(),
    storeId: args.storeId,
    rowCount: args.rows.length,
    rowLimitReached: args.rows.length >= args.rowLimit,
    total,
    stores,
    firstWeekWithData: firstIndex === -1 ? null : firstIndex,
  };
}

/** The statement, then the pure assembly. */
export async function loadResolutionMetrics(
  storeId: string | null,
  now = new Date(),
): Promise<ResolutionMetrics> {
  const windowStart = resolutionMetricsWindowStart(now);
  const rows = await prisma.$queryRaw<ResolutionTaskRow[]>(
    resolutionTasksSql({ since: windowStart, storeId, limit: RESOLUTION_METRICS_ROW_LIMIT }),
  );
  return assembleResolutionMetrics({
    rows,
    now,
    windowStart,
    storeId,
    rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
  });
}

const metricsCache = createKeyedTtlCache<ResolutionMetrics>(RESOLUTION_METRICS_TTL_MS, {
  staleWhileRevalidate: true,
  maxEntries: RESOLUTION_METRICS_CACHE_ENTRIES,
});

/** The shared baseline for a store (or every store); the last one is served while the next loads. Not warmed. */
export function getResolutionMetrics(storeId?: string | null): Promise<ResolutionMetrics> {
  const key = storeId ?? null;
  return metricsCache.get(key ?? "all", () => loadResolutionMetrics(key));
}

/** A resolution was recorded: the next reader starts a refresh. */
export function expireResolutionMetrics(): void {
  metricsCache.expire();
}
