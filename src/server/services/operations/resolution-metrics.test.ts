/**
 * OPS-01b resolution baseline: the pure arithmetic on fixtures (week
 * bucketing, median and p90, backlog at week end, repeat contact, the
 * per-store split) and the shape of the one statement.
 */
import { describe, expect, it } from "vitest";

import {
  assembleResolutionMetrics,
  median,
  percentile,
  RESOLUTION_METRICS_ROW_LIMIT,
  RESOLUTION_METRICS_WEEKS,
  resolutionMetricsWindowStart,
  resolutionTasksSql,
  type ResolutionTaskRow,
  utcWeekStart,
} from "./resolution-metrics";

// A Thursday. The current week is Monday 2026-12-07 to Monday 2026-12-14.
const NOW = new Date("2026-12-10T15:00:00.000Z");
const H = 60 * 60 * 1000;

function task(
  id: string,
  orderId: string,
  storeId: string,
  createdAt: string,
  completedAfterHours: number | null,
  extra: Partial<ResolutionTaskRow> = {},
): ResolutionTaskRow {
  const created = new Date(createdAt);
  return {
    id,
    orderId,
    storeId,
    status: completedAfterHours == null ? "open" : "completed",
    createdAt: created,
    completedAt:
      completedAfterHours == null ? null : new Date(created.getTime() + completedAfterHours * H),
    resolutionCode: completedAfterHours == null ? null : "shipped",
    ...extra,
  };
}

describe("utcWeekStart and the window", () => {
  it("returns Monday 00:00 UTC for every day of the week", () => {
    expect(utcWeekStart(new Date("2026-12-07T00:00:00.000Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    ); // Monday
    expect(utcWeekStart(new Date("2026-12-10T15:00:00.000Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    ); // Thursday
    expect(utcWeekStart(new Date("2026-12-13T23:59:59.000Z")).toISOString()).toBe(
      "2026-12-07T00:00:00.000Z",
    ); // Sunday
    expect(utcWeekStart(new Date("2026-12-14T00:00:00.000Z")).toISOString()).toBe(
      "2026-12-14T00:00:00.000Z",
    ); // next Monday
  });

  it("starts the window 11 weeks before the current Monday", () => {
    expect(resolutionMetricsWindowStart(NOW).toISOString()).toBe("2026-09-21T00:00:00.000Z");
    expect(RESOLUTION_METRICS_WEEKS).toBe(12);
  });
});

describe("median and percentile", () => {
  it("are null for an empty list", () => {
    expect(median([])).toBeNull();
    expect(percentile([], 0.9)).toBeNull();
  });

  it("median averages the middle pair; p90 is nearest-rank", () => {
    expect(median([5])).toBe(5);
    expect(median([3, 1])).toBe(2);
    expect(median([9, 1, 5])).toBe(5);
    expect(median([1, 2, 3, 4])).toBe(2.5);
    expect(percentile([1, 2, 3, 4, 5, 6, 7, 8, 9, 10], 0.9)).toBe(9);
    expect(percentile([10, 20], 0.9)).toBe(20);
    expect(percentile([7], 0.9)).toBe(7);
  });
});

describe("assembleResolutionMetrics", () => {
  const windowStart = resolutionMetricsWindowStart(NOW);

  it("yields twelve weeks, the last partial, and no data when there are no rows", () => {
    const metrics = assembleResolutionMetrics({
      rows: [],
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    expect(metrics.total.weeks).toHaveLength(12);
    expect(metrics.total.weeks[0]!.weekStart).toBe("2026-09-21");
    expect(metrics.total.weeks[11]!.weekStart).toBe("2026-12-07");
    expect(metrics.total.weeks[11]!.partial).toBe(true);
    expect(metrics.total.weeks[10]!.partial).toBe(false);
    expect(metrics.firstWeekWithData).toBeNull();
    expect(metrics.stores).toEqual([]);
    expect(metrics.rowLimitReached).toBe(false);
    expect(metrics.total.summary).toEqual({
      created: 0,
      resolved: 0,
      openNow: 0,
      medianHours: null,
      p90Hours: null,
      orders: 0,
      ordersWithRepeat: 0,
      repeatContactShare: null,
      byCode: {},
    });
  });

  it("buckets created and resolved by UTC week, with hours by completion week", () => {
    const rows = [
      // Week of Nov 30: three created; two resolved the same week (4 h, 20 h), one resolved next week (200 h).
      task("t1", "o1", "ca", "2026-11-30T08:00:00.000Z", 4),
      task("t2", "o2", "ca", "2026-12-01T08:00:00.000Z", 20),
      task("t3", "o3", "ca", "2026-12-02T08:00:00.000Z", 200),
      // Week of Dec 7: one created, still open.
      task("t4", "o4", "ca", "2026-12-08T08:00:00.000Z", null),
    ];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    const weeks = metrics.total.weeks;
    const nov30 = weeks.find((w) => w.weekStart === "2026-11-30")!;
    const dec7 = weeks.find((w) => w.weekStart === "2026-12-07")!;

    expect(nov30).toEqual({
      weekStart: "2026-11-30",
      partial: false,
      created: 3,
      resolved: 2,
      medianHours: 12,
      p90Hours: 20,
      backlogAtWeekEnd: 1,
      repeatCreated: 0,
      repeatContactShare: 0,
    });
    expect(dec7).toEqual({
      weekStart: "2026-12-07",
      partial: true,
      created: 1,
      resolved: 1,
      medianHours: 200,
      p90Hours: 200,
      backlogAtWeekEnd: 1,
      repeatCreated: 0,
      repeatContactShare: 0,
    });
    expect(metrics.firstWeekWithData).toBe(10);
    expect(weeks.slice(0, 10).every((w) => w.created === 0 && w.backlogAtWeekEnd === 0)).toBe(true);
    expect(metrics.total.summary).toMatchObject({
      created: 4,
      resolved: 3,
      openNow: 1,
      medianHours: 20,
      p90Hours: 200,
      byCode: { shipped: 3 },
    });
  });

  it("counts the backlog at each week's end from creation and completion times", () => {
    const rows = [
      // Created in week A, completed in week C: in the backlog at the end of A and B, not C.
      task("t1", "o1", "ca", "2026-11-16T08:00:00.000Z", 15 * 24),
      // Created in week B, never completed: in the backlog from B on.
      task("t2", "o2", "ca", "2026-11-24T08:00:00.000Z", null),
      // Created in week B and cancelled on the Tasks page: never in the backlog.
      task("t3", "o3", "ca", "2026-11-25T08:00:00.000Z", null, { status: "cancelled" }),
      // Created in week B, in progress: in the backlog.
      task("t4", "o4", "ca", "2026-11-26T08:00:00.000Z", null, { status: "in_progress" }),
    ];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    const backlog = Object.fromEntries(
      metrics.total.weeks.map((w) => [w.weekStart, w.backlogAtWeekEnd]),
    );
    expect(backlog["2026-11-09"]).toBe(0);
    expect(backlog["2026-11-16"]).toBe(1);
    expect(backlog["2026-11-23"]).toBe(3);
    expect(backlog["2026-11-30"]).toBe(2);
    expect(backlog["2026-12-07"]).toBe(2);
    expect(metrics.total.summary.openNow).toBe(2);
    expect(metrics.total.summary.resolved).toBe(1);
    expect(metrics.total.summary.created).toBe(4);
  });

  it("marks a task a repeat contact when its order already had one, and counts such orders", () => {
    const rows = [
      task("t1", "o1", "ca", "2026-11-30T08:00:00.000Z", 2),
      task("t2", "o1", "ca", "2026-12-08T08:00:00.000Z", null), // second task on o1
      task("t3", "o2", "ca", "2026-12-08T09:00:00.000Z", null),
      task("t4", "o1", "ca", "2026-12-09T08:00:00.000Z", null), // third task on o1
    ];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    const nov30 = metrics.total.weeks.find((w) => w.weekStart === "2026-11-30")!;
    const dec7 = metrics.total.weeks.find((w) => w.weekStart === "2026-12-07")!;
    expect(nov30.repeatCreated).toBe(0);
    expect(nov30.repeatContactShare).toBe(0);
    expect(dec7.created).toBe(3);
    expect(dec7.repeatCreated).toBe(2);
    expect(dec7.repeatContactShare).toBeCloseTo(2 / 3);
    expect(metrics.total.summary).toMatchObject({
      orders: 2,
      ordersWithRepeat: 1,
      repeatContactShare: 0.5,
    });
  });

  it("splits the same rows per store in id order and counts a completion without a code as unrecorded", () => {
    const rows = [
      task("t1", "o1", "wm", "2026-12-01T08:00:00.000Z", 10, { resolutionCode: null }),
      task("t2", "o2", "ca", "2026-12-01T09:00:00.000Z", 30),
      task("t3", "o3", "ca", "2026-12-08T09:00:00.000Z", null),
    ];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: 3,
    });
    expect(metrics.rowLimitReached).toBe(true);
    expect(metrics.stores.map((s) => s.storeId)).toEqual(["ca", "wm"]);
    expect(metrics.stores[0]!.summary).toMatchObject({
      created: 2,
      resolved: 1,
      openNow: 1,
      medianHours: 30,
      byCode: { shipped: 1 },
    });
    expect(metrics.stores[1]!.summary).toMatchObject({
      created: 1,
      resolved: 1,
      openNow: 0,
      medianHours: 10,
      byCode: { unrecorded: 1 },
    });
    expect(metrics.total.summary.byCode).toEqual({ shipped: 1, unrecorded: 1 });
    expect(metrics.total.summary.medianHours).toBe(20);
    expect(metrics.stores[0]!.weeks).toHaveLength(12);
  });

  it("rounds hours to one decimal", () => {
    const rows = [task("t1", "o1", "ca", "2026-12-01T08:00:00.000Z", 1.26)];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    expect(metrics.total.summary.medianHours).toBe(1.3);
  });

  it("sorts the rows oldest first before the repeat detection, whatever order the statement returned", () => {
    // The statement returns newest first; the first task on o1 must still be the non-repeat.
    const newestFirst = [
      task("t3", "o1", "ca", "2026-12-09T08:00:00.000Z", null),
      task("t2", "o2", "ca", "2026-12-08T09:00:00.000Z", null),
      task("t1", "o1", "ca", "2026-11-30T08:00:00.000Z", 2),
    ];
    const metrics = assembleResolutionMetrics({
      rows: newestFirst,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    const nov30 = metrics.total.weeks.find((w) => w.weekStart === "2026-11-30")!;
    const dec7 = metrics.total.weeks.find((w) => w.weekStart === "2026-12-07")!;
    expect(nov30.repeatCreated).toBe(0);
    expect(dec7.repeatCreated).toBe(1);
    expect(metrics.total.summary.ordersWithRepeat).toBe(1);
  });

  it("counts an open task created before the window in every week's backlog", () => {
    const rows = [task("t0", "o0", "ca", "2026-06-01T08:00:00.000Z", null)];
    const metrics = assembleResolutionMetrics({
      rows,
      now: NOW,
      windowStart,
      storeId: null,
      rowLimit: RESOLUTION_METRICS_ROW_LIMIT,
    });
    expect(metrics.total.weeks.every((w) => w.backlogAtWeekEnd === 1 && w.created === 0)).toBe(
      true,
    );
    expect(metrics.total.summary.openNow).toBe(1);
    expect(metrics.firstWeekWithData).toBeNull();
  });
});

describe("resolutionTasksSql", () => {
  const since = new Date("2026-09-21T00:00:00.000Z");

  it("reads the window plus every still-active task, newest first under a limit, Assign-action tasks on orders only, and no customer column", () => {
    const sql = resolutionTasksSql({ since, storeId: null, limit: 5000 });
    const text = sql.text.replace(/\s+/g, " ");
    expect(text).toContain(`t."sourceType" = 'service_exception'`);
    expect(text).toContain(`t."relatedEntityType" = 'Order'`);
    // Pinned (lead's decision): an open task older than the window stays in the backlog.
    expect(text).toContain(
      `AND (t."createdAt" >= $1 OR t.status IN ('open', 'in_progress', 'blocked', 'awaiting_approval'))`,
    );
    expect(text).toMatch(/LIMIT \$2/);
    expect(sql.values).toEqual([since, 5000]);
    expect(text).toContain(`JOIN orders o ON o.id = t."relatedEntityId"`);
    expect(text).toContain(`t.metadata -> 'resolution' ->> 'code' AS "resolutionCode"`);
    // Newest first, so hitting the cap drops the oldest weeks, not the newest.
    expect(text).toMatch(/ORDER BY t\."createdAt" DESC, t\.id DESC/);
    expect(text).not.toMatch(
      /customers|"customerId"|email|firstName|lastName|billing|title|description/,
    );
    expect(text.match(/FROM tasks/g)).toHaveLength(1);
  });

  it("adds the store filter as a parameter", () => {
    const sql = resolutionTasksSql({ since, storeId: "store_ca", limit: 5000 });
    expect(sql.text).toMatch(/AND o\."storeId" = \$2/);
    expect(sql.values).toEqual([since, "store_ca", 5000]);
  });
});
