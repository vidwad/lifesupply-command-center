/**
 * The nightly schedule (DAT-01c): the running-run guard, the cron times, the
 * dispatch it makes and its registration in the worker.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const dispatch = vi.fn();
const audit = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: { integrationSyncLog: { findMany: (...a: unknown[]) => findMany(...a) } },
}));
vi.mock("@/server/audit", () => ({ writeAudit: (...a: unknown[]) => audit(...a) }));
vi.mock("./bigcommerce-dispatch", () => ({
  dispatchBigCommerceSync: (...a: unknown[]) => dispatch(...a),
}));

import { dispatchScheduledIncremental, NIGHTLY_CRONS, runningSkips } from "./scheduled-sync";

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
      afterData: { entity: "customers", mode: "incremental" },
    });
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
});
