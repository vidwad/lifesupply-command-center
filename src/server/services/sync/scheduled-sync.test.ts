/**
 * The nightly schedule (DAT-01c): the running-run guard, the cron times, the
 * dispatch it makes and its registration in the worker.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const count = vi.fn();
const dispatch = vi.fn();
const audit = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: {
    integrationSyncLog: {
      findMany: (...a: unknown[]) => findMany(...a),
      count: (...a: unknown[]) => count(...a),
    },
  },
}));
vi.mock("@/server/audit", () => ({ writeAudit: (...a: unknown[]) => audit(...a) }));
vi.mock("./bigcommerce-dispatch", () => ({
  dispatchBigCommerceSync: (...a: unknown[]) => dispatch(...a),
}));

import {
  customersRunStillRunning,
  dispatchScheduledIncremental,
  NIGHTLY_CRONS,
  ORDERS_WAIT_FOR_CUSTOMERS,
  RUNNING_GUARD_HOURS,
  runningSkips,
} from "./scheduled-sync";
import { STUCK_SYNC_THRESHOLD_MS } from "./stuck-syncs";

const now = new Date("2026-12-11T07:40:00Z");

describe("runningSkips", () => {
  it("skips a store whose run of the same entity started within six hours and is still running", () => {
    const skips = runningSkips(
      "customers",
      [
        {
          integrationConnectionId: "c1",
          syncType: "customers.full",
          startedAt: new Date("2026-12-11T05:00:00Z"),
        },
        {
          integrationConnectionId: "c2",
          syncType: "customers.incremental",
          startedAt: new Date("2026-12-10T20:00:00Z"),
        },
        {
          integrationConnectionId: "c3",
          syncType: "orders.full",
          startedAt: new Date("2026-12-11T07:00:00Z"),
        },
      ],
      now,
    );
    expect([...skips.keys()]).toEqual(["c1"]);
    expect(skips.get("c1")).toMatch(/customers\.full run started .* is still marked running/);
  });
});

describe("NIGHTLY_CRONS", () => {
  it("runs products, then customers, then orders, half an hour apart, away from 03:15 and the six-hourly sweep", () => {
    expect(NIGHTLY_CRONS).toEqual({
      products: "10 7 * * *",
      customers: "40 7 * * *",
      orders: "10 8 * * *",
    });
    for (const cron of Object.values(NIGHTLY_CRONS)) {
      const [minute, hour] = cron.split(" ").map(Number);
      expect(minute).not.toBe(0);
      expect(hour === 3 && minute === 15).toBe(false);
    }
  });
});

describe("dispatchScheduledIncremental", () => {
  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([
      {
        integrationConnectionId: "c1",
        syncType: "customers.full",
        startedAt: new Date("2026-12-11T05:00:00Z"),
      },
    ]);
    dispatch.mockReset().mockResolvedValue([
      {
        status: "skipped",
        syncLogId: null,
        connectionId: "c1",
        connectionName: "LS",
        storeId: "s1",
        storeName: "LS",
        reason: "running",
      },
      {
        status: "queued",
        syncLogId: "log-2",
        connectionId: "c2",
        connectionName: "WM",
        storeId: "s2",
        storeName: "WM",
      },
    ]);
    audit.mockReset().mockResolvedValue(undefined);
  });

  it("dispatches an incremental with no actor, skipping running stores, and audits the result", async () => {
    const jobs = await dispatchScheduledIncremental("customers", now);
    expect(jobs).toHaveLength(2);
    expect(findMany.mock.calls[0]![0]).toMatchObject({
      where: { status: "running", syncType: { in: ["customers.full", "customers.incremental"] } },
    });
    const args = dispatch.mock.calls[0]![0] as {
      entity: string;
      mode: string;
      actorUserId: string | null;
      skipConnections: Map<string, string>;
    };
    expect(args).toMatchObject({ entity: "customers", mode: "incremental", actorUserId: null });
    expect([...args.skipConnections.keys()]).toEqual(["c1"]);
    expect(audit.mock.calls[0]![0]).toMatchObject({
      actorUserId: null,
      action: "sync.bigcommerce.scheduled_dispatch",
      afterData: { entity: "customers", mode: "incremental", note: null },
    });
  });

  it("records the orders wait in the audit row", async () => {
    await dispatchScheduledIncremental(
      "orders",
      now,
      "waited 20 minutes for tonight's customers run",
    );
    expect(audit.mock.calls[0]![0]).toMatchObject({
      afterData: { entity: "orders", note: "waited 20 minutes for tonight's customers run" },
    });
  });
});

describe("the orders wait for tonight's customers run", () => {
  it("asks whether any customers run is still running inside the guard window", async () => {
    count.mockReset().mockResolvedValue(1);
    await expect(customersRunStillRunning(now)).resolves.toBe(true);
    const where = (count.mock.calls[0]![0] as { where: Record<string, unknown> }).where;
    expect(where).toMatchObject({
      status: "running",
      syncType: { in: ["customers.full", "customers.incremental"] },
      startedAt: { gte: new Date(now.getTime() - STUCK_SYNC_THRESHOLD_MS) },
    });
    count.mockResolvedValue(0);
    await expect(customersRunStillRunning(now)).resolves.toBe(false);
  });

  it("is bounded so orders still run the same night", () => {
    const minutes = ORDERS_WAIT_FOR_CUSTOMERS.checks * ORDERS_WAIT_FOR_CUSTOMERS.intervalMinutes;
    expect(minutes).toBeGreaterThan(0);
    expect(minutes).toBeLessThanOrEqual(90);
  });

  it("uses the stuck-sync threshold as its guard window", () => {
    expect(RUNNING_GUARD_HOURS * 3_600_000).toBe(STUCK_SYNC_THRESHOLD_MS);
  });
});

describe("registration", () => {
  it("the worker serves the three nightly functions", () => {
    const worker = readFileSync(join(__dirname, "../../../worker.ts"), "utf8");
    for (const name of [
      "nightlyProductsIncremental",
      "nightlyCustomersIncremental",
      "nightlyOrdersIncremental",
    ]) {
      expect(worker).toContain(name);
    }
  });

  it("the crons never retry: a retry would skip its own half-dispatched store", () => {
    const source = readFileSync(
      join(__dirname, "../../inngest/functions/bigcommerce/nightly-incrementals.ts"),
      "utf8",
    );
    expect(source.match(/retries: 0/g)).toHaveLength(3);
  });
});
