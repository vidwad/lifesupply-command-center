/**
 * The reconciliation dispatch carries the operator's month (DAT-01e): the
 * bounds on the event the worker reads, the label and bounds on the sync
 * log, and nothing of either when no range is given.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const createLog = vi.fn();
const send = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: {
    integrationConnection: { findMany: (...a: unknown[]) => findMany(...a) },
    integrationSyncLog: { create: (...a: unknown[]) => createLog(...a) },
  },
}));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: (...a: unknown[]) => send(...a) } }));

import { dispatchBigCommerceReconciliation } from "./bigcommerce-dispatch";

const connection = {
  id: "conn-1",
  name: "BigCommerce — LifeSupply.ca",
  storeId: "store-1",
  store: { id: "store-1", name: "LifeSupply.ca", platform: "bigcommerce", divisionId: null },
};

describe("dispatchBigCommerceReconciliation", () => {
  beforeEach(() => {
    findMany.mockReset().mockResolvedValue([connection]);
    createLog.mockReset().mockResolvedValue({ id: "log-1" });
    send.mockReset().mockResolvedValue(undefined);
  });

  it("puts the month's bounds on the event and its label on the sync log", async () => {
    const range = {
      rangeStart: new Date("2026-09-01T00:00:00.000Z"),
      rangeEnd: new Date("2026-09-30T23:59:59.999Z"),
      label: "September 2026",
    };
    const jobs = await dispatchBigCommerceReconciliation({ actorUserId: "user-1", range });
    expect(jobs).toEqual([
      expect.objectContaining({ status: "queued", syncLogId: "log-1", storeId: "store-1" }),
    ]);
    expect(createLog.mock.calls[0]?.[0]).toMatchObject({
      data: {
        syncType: "reconciliation",
        triggeredById: "user-1",
        metadata: {
          storeId: "store-1",
          rangeLabel: "September 2026",
          rangeStart: "2026-09-01T00:00:00.000Z",
          rangeEnd: "2026-09-30T23:59:59.999Z",
        },
      },
    });
    expect(send.mock.calls[0]?.[0]).toEqual({
      name: "bc/reconcile.run",
      data: {
        syncLogId: "log-1",
        connectionId: "conn-1",
        storeId: "store-1",
        triggeredById: "user-1",
        rangeStartIso: "2026-09-01T00:00:00.000Z",
        rangeEndIso: "2026-09-30T23:59:59.999Z",
      },
    });
  });

  it("sends no bounds when no range is given, so the worker keeps its 30-day default", async () => {
    await dispatchBigCommerceReconciliation({ actorUserId: "user-1" });
    const data = (send.mock.calls[0]?.[0] as { data: Record<string, unknown> }).data;
    expect(data).not.toHaveProperty("rangeStartIso");
    expect(data).not.toHaveProperty("rangeEndIso");
    const metadata = (
      createLog.mock.calls[0]?.[0] as { data: { metadata: Record<string, unknown> } }
    ).data.metadata;
    expect(metadata).toEqual({ storeId: "store-1", storeName: "LifeSupply.ca" });
  });
});
