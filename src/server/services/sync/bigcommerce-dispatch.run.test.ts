/**
 * dispatchBigCommerceSync against mocked Prisma and Inngest (DAT-01c): a
 * connection the schedule skips gets no sync-log row and no event, and an
 * event that fails to send closes its row as failed instead of leaving it
 * running.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();
const create = vi.fn();
const update = vi.fn();
const send = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: {
    integrationConnection: { findMany: (...a: unknown[]) => findMany(...a) },
    integrationSyncLog: {
      create: (...a: unknown[]) => create(...a),
      update: (...a: unknown[]) => update(...a),
    },
  },
}));
vi.mock("@/server/inngest/client", () => ({
  inngest: { send: (...a: unknown[]) => send(...a) },
}));

import { dispatchBigCommerceSync } from "./bigcommerce-dispatch";

const connection = (id: string, storeId: string) => ({
  id,
  name: `Conn ${id}`,
  storeId,
  store: { id: storeId, name: `Store ${storeId}`, platform: "bigcommerce", divisionId: null },
});

beforeEach(() => {
  findMany.mockReset().mockResolvedValue([connection("c1", "s1"), connection("c2", "s2")]);
  create
    .mockReset()
    .mockImplementation(async (args: { data: { integrationConnectionId: string } }) => ({
      id: `log-${args.data.integrationConnectionId}`,
    }));
  update.mockReset().mockResolvedValue({});
  send.mockReset().mockResolvedValue(undefined);
});

describe("dispatchBigCommerceSync", () => {
  it("creates no row and sends no event for a skipped connection", async () => {
    const jobs = await dispatchBigCommerceSync({
      entity: "orders",
      mode: "incremental",
      actorUserId: null,
      skipConnections: new Map([["c1", "a run is still marked running"]]),
    });
    expect(jobs.map((j) => [j.connectionId, j.status])).toEqual([
      ["c1", "skipped"],
      ["c2", "queued"],
    ]);
    expect(jobs[0]).toMatchObject({ storeId: "s1", reason: "a run is still marked running" });
    expect(create).toHaveBeenCalledTimes(1);
    expect(send).toHaveBeenCalledTimes(1);
    expect(send.mock.calls[0]![0]).toMatchObject({
      name: "bc/sync.orders.incremental",
      data: { connectionId: "c2", triggeredById: null },
    });
  });

  it("marks the row failed when the event cannot be sent", async () => {
    send.mockRejectedValueOnce(new Error("inngest down"));
    await expect(
      dispatchBigCommerceSync({ entity: "customers", mode: "incremental", actorUserId: null }),
    ).rejects.toThrow("inngest down");
    expect(update).toHaveBeenCalledTimes(1);
    expect(update.mock.calls[0]![0]).toMatchObject({
      where: { id: "log-c1" },
      data: { status: "failed", errorSummary: "Event not sent: inngest down" },
    });
  });
});
