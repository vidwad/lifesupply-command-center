/**
 * OPS-01b "Record resolution": the second write path on the worklist, with
 * every module behind it mocked. Permission first; refusals for a bad code,
 * a long note, a missing task, a task of another order, a task not created
 * by Assign action and a task already closed; the metadata write before the
 * completion through the tasks service; the audit row; cache expiry; only a
 * plain sentence reaches the browser on failure.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const requirePermission = vi.fn();
const findUnique = vi.fn();
const update = vi.fn();
const updateTaskStatus = vi.fn();
const writeAudit = vi.fn();
const revalidatePath = vi.fn();
const expireServiceExceptionWorklist = vi.fn();
const expireResolutionMetrics = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock("@/server/permissions", () => ({
  requirePermission: (...args: unknown[]) => requirePermission(...args),
}));
vi.mock("@/server/audit", () => ({ writeAudit: (...args: unknown[]) => writeAudit(...args) }));
vi.mock("@/server/db/client", () => ({
  prisma: {
    task: {
      findUnique: (...args: unknown[]) => findUnique(...args),
      update: (...args: unknown[]) => update(...args),
    },
  },
}));
vi.mock("@/server/services/tasks", () => ({
  updateTaskStatus: (...args: unknown[]) => updateTaskStatus(...args),
}));
vi.mock("@/server/services/operations/service-exceptions", () => ({
  expireServiceExceptionWorklist: (...args: unknown[]) => expireServiceExceptionWorklist(...args),
}));
vi.mock("@/server/services/operations/resolution-metrics", () => ({
  expireResolutionMetrics: (...args: unknown[]) => expireResolutionMetrics(...args),
}));

import { recordServiceResolution } from "./resolution-actions";

const ACTOR = { id: "user_1", permissions: ["tasks.update"] };

const TASK = {
  id: "task_1",
  status: "open",
  sourceType: "service_exception",
  relatedEntityType: "Order",
  relatedEntityId: "ord_1",
  createdAt: new Date("2026-12-10T08:00:00.000Z"),
  metadata: { nextAction: "contact supplier", primaryKind: "delayed" },
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

const VALID = {
  taskId: "task_1",
  orderId: "ord_1",
  code: "supplier_confirmed",
  note: " ref 4471 ",
};

beforeEach(() => {
  vi.clearAllMocks();
  vi.useRealTimers();
  requirePermission.mockResolvedValue(ACTOR);
  findUnique.mockResolvedValue(TASK);
  update.mockResolvedValue({ id: "task_1" });
  updateTaskStatus.mockResolvedValue({ id: "task_1", status: "completed" });
  writeAudit.mockResolvedValue(undefined);
});

describe("recordServiceResolution", () => {
  it("checks tasks.update before reading anything", async () => {
    requirePermission.mockRejectedValueOnce(new Error("Permission denied: tasks.update"));
    await expect(recordServiceResolution(undefined, form(VALID))).rejects.toThrow(
      "Permission denied",
    );
    expect(requirePermission).toHaveBeenCalledWith("tasks.update");
    expect(findUnique).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(updateTaskStatus).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  });

  it("rejects missing ids, an unknown code and a long note without reading the task", async () => {
    expect(await recordServiceResolution(undefined, form({ ...VALID, taskId: "" }))).toEqual({
      error: "Missing task or order id.",
    });
    expect(await recordServiceResolution(undefined, form({ ...VALID, orderId: "" }))).toEqual({
      error: "Missing task or order id.",
    });
    expect(await recordServiceResolution(undefined, form({ ...VALID, code: "sorted" }))).toEqual({
      error: "Unknown resolution code.",
    });
    expect(
      await recordServiceResolution(undefined, form({ ...VALID, note: "x".repeat(501) })),
    ).toEqual({ error: "The note is 501 characters; the limit is 500." });
    expect(findUnique).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
    expect(updateTaskStatus).not.toHaveBeenCalled();
  });

  it("refuses when the task is missing, belongs to another order, was not created by Assign action, or is closed", async () => {
    findUnique.mockResolvedValueOnce(null);
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "Task not found; reload the worklist.",
    });

    findUnique.mockResolvedValueOnce({ ...TASK, relatedEntityId: "ord_2" });
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "This task does not belong to this order.",
    });

    findUnique.mockResolvedValueOnce({ ...TASK, relatedEntityType: "Customer" });
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "This task does not belong to this order.",
    });

    findUnique.mockResolvedValueOnce({ ...TASK, sourceType: "manual" });
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error:
        "Only a task created by Assign action can be resolved here; complete this one on the Tasks page.",
    });

    findUnique.mockResolvedValueOnce({ ...TASK, status: "completed" });
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "This task is already completed.",
    });

    findUnique.mockResolvedValueOnce({ ...TASK, status: "cancelled" });
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "This task is already cancelled.",
    });

    expect(findUnique).toHaveBeenCalledTimes(6);
    expect(findUnique).toHaveBeenCalledWith({
      where: { id: "task_1" },
      select: {
        id: true,
        status: true,
        sourceType: true,
        relatedEntityType: true,
        relatedEntityId: true,
        createdAt: true,
        metadata: true,
      },
    });
    expect(update).not.toHaveBeenCalled();
    expect(updateTaskStatus).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
    expect(expireServiceExceptionWorklist).not.toHaveBeenCalled();
  });

  it("stores the code and trimmed note in the task's metadata, completes it through the tasks service, then audits", async () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date("2026-12-11T14:30:00.000Z"));

    const result = await recordServiceResolution(undefined, form(VALID));
    expect(result).toEqual({
      ok: "Resolution recorded (supplier confirmed); the task is completed. The row leaves the worklist at its next refresh if the order no longer needs an action.",
    });

    expect(update).toHaveBeenCalledTimes(1);
    expect(update).toHaveBeenCalledWith({
      where: { id: "task_1" },
      data: {
        metadata: {
          nextAction: "contact supplier",
          primaryKind: "delayed",
          resolution: {
            code: "supplier_confirmed",
            note: "ref 4471",
            recordedAt: "2026-12-11T14:30:00.000Z",
            recordedById: "user_1",
          },
        },
      },
    });
    expect(updateTaskStatus).toHaveBeenCalledTimes(1);
    expect(updateTaskStatus).toHaveBeenCalledWith({
      taskId: "task_1",
      status: "completed",
      actorUserId: "user_1",
    });
    // The code is written before the completion, so a completed task always carries one.
    expect(update.mock.invocationCallOrder[0]).toBeLessThan(
      updateTaskStatus.mock.invocationCallOrder[0]!,
    );

    expect(writeAudit).toHaveBeenCalledWith({
      actorUserId: "user_1",
      action: "operations.service_exception.resolved",
      entityType: "order",
      entityId: "ord_1",
      beforeData: { taskStatus: "open" },
      afterData: {
        taskId: "task_1",
        resolutionCode: "supplier_confirmed",
        noteChars: 8,
        hoursToResolution: 30.5,
        taskCreatedAt: "2026-12-10T08:00:00.000Z",
        recordedAt: "2026-12-11T14:30:00.000Z",
      },
    });
    // The note itself stays on the task; the audit row carries only its length.
    expect(JSON.stringify(writeAudit.mock.calls[0])).not.toContain("ref 4471");

    expect(expireServiceExceptionWorklist).toHaveBeenCalledTimes(1);
    expect(expireResolutionMetrics).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/operations/service-exceptions");
  });

  it("keeps a null note and tolerates metadata that is not an object", async () => {
    findUnique.mockResolvedValueOnce({ ...TASK, metadata: null });
    await recordServiceResolution(undefined, form({ ...VALID, code: "shipped", note: "" }));
    const data = (update.mock.calls[0]![0] as { data: { metadata: Record<string, unknown> } }).data
      .metadata;
    expect(Object.keys(data)).toEqual(["resolution"]);
    expect(data.resolution).toMatchObject({ code: "shipped", note: null });

    findUnique.mockResolvedValueOnce({ ...TASK, metadata: ["not", "an", "object"] });
    await recordServiceResolution(undefined, form({ ...VALID, code: "shipped", note: "" }));
    const second = (update.mock.calls[1]![0] as { data: { metadata: Record<string, unknown> } })
      .data.metadata;
    expect(Object.keys(second)).toEqual(["resolution"]);
  });

  it('requires a note when the code is "other"', async () => {
    expect(
      await recordServiceResolution(undefined, form({ ...VALID, code: "other", note: "  " })),
    ).toEqual({
      error: 'A note is required when the code is "other".',
    });
    expect(findUnique).not.toHaveBeenCalled();
  });

  it("hides a database error behind a plain sentence and audits nothing", async () => {
    update.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    const result = await recordServiceResolution(undefined, form(VALID));
    expect(result).toEqual({ error: "Could not record the resolution." });
    expect(JSON.stringify(result)).not.toContain("ECONNREFUSED");
    expect(updateTaskStatus).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
    expect(expireServiceExceptionWorklist).not.toHaveBeenCalled();
    expect(expireResolutionMetrics).not.toHaveBeenCalled();

    updateTaskStatus.mockRejectedValueOnce(new Error("Task not found"));
    expect(await recordServiceResolution(undefined, form(VALID))).toEqual({
      error: "Could not record the resolution.",
    });
    expect(writeAudit).not.toHaveBeenCalled();
  });
});
