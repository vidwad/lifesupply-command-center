/**
 * OPS-01a "Assign action": the one write path, with every module behind it
 * mocked. Permission first; refusal when the live order no longer needs an
 * action; dedupe on an active task; the created task's metadata; the audit
 * row; only a validation message reaches the browser.
 */
import { z } from "zod";
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as ServiceExceptionsModule from "@/server/services/operations/service-exceptions";
import type { ServiceExceptionEntry } from "@/server/services/operations/service-exceptions";

const requirePermission = vi.fn();
const loadServiceExceptionEntry = vi.fn();
const expireServiceExceptionWorklist = vi.fn();
const createTask = vi.fn();
const writeAudit = vi.fn();
const revalidatePath = vi.fn();
const findFirst = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: (...args: unknown[]) => revalidatePath(...args) }));
vi.mock("@/server/permissions", () => ({
  requirePermission: (...args: unknown[]) => requirePermission(...args),
}));
vi.mock("@/server/audit", () => ({ writeAudit: (...args: unknown[]) => writeAudit(...args) }));
vi.mock("@/server/db/client", () => ({
  prisma: { task: { findFirst: (...args: unknown[]) => findFirst(...args) } },
}));
vi.mock("@/server/services/tasks", () => ({
  createTask: (...args: unknown[]) => createTask(...args),
}));
vi.mock("@/server/services/operations/service-exceptions", async (importOriginal) => {
  const actual = await importOriginal<typeof ServiceExceptionsModule>();
  return {
    NEXT_ACTIONS: actual.NEXT_ACTIONS,
    loadServiceExceptionEntry: (...args: unknown[]) => loadServiceExceptionEntry(...args),
    expireServiceExceptionWorklist: (...args: unknown[]) => expireServiceExceptionWorklist(...args),
  };
});

import { assignServiceAction } from "./actions";

const ACTOR = { id: "user_1", permissions: ["tasks.create"] };

const ENTRY: ServiceExceptionEntry = {
  orderId: "ord_1",
  orderNumber: "100245",
  storeId: "store_ca",
  storeName: "LifeSupply.ca",
  status: "awaiting_supplier",
  paymentStatus: "paid",
  fulfillmentStatus: "unfulfilled",
  supplierStatus: "assigned",
  orderDate: "2026-11-20T15:30:00.000Z",
  recordAsOf: "2026-12-09T08:05:00.000Z",
  shipments: [],
  lastShippedAt: null,
  exceptionStatus: "none",
  exceptionReason: null,
  isSale: true,
  daysOutstanding: 19,
  delayKind: "unshipped",
  delayReason: "Unshipped 19 days after order date (threshold 7d).",
  kinds: ["delayed"],
  primaryKind: "delayed",
  nextAction: "contact supplier",
  openTaskId: null,
  openTaskSourceType: null,
  taskCount: 0,
  exceptionCount: 0,
  repeatContact: false,
};

function form(fields: Record<string, string>): FormData {
  const data = new FormData();
  for (const [key, value] of Object.entries(fields)) data.set(key, value);
  return data;
}

/** The input the one createTask call received. */
function createdTaskInput(): Record<string, unknown> {
  const call = createTask.mock.calls[0];
  if (!call) throw new Error("createTask was not called");
  return call[0] as Record<string, unknown>;
}

beforeEach(() => {
  vi.clearAllMocks();
  requirePermission.mockResolvedValue(ACTOR);
  loadServiceExceptionEntry.mockResolvedValue(ENTRY);
  findFirst.mockResolvedValue(null);
  createTask.mockResolvedValue({ id: "task_1" });
  writeAudit.mockResolvedValue(undefined);
});

describe("assignServiceAction", () => {
  it("checks tasks.create before reading anything", async () => {
    requirePermission.mockRejectedValueOnce(new Error("Permission denied: tasks.create"));
    await expect(
      assignServiceAction(undefined, form({ orderId: "ord_1", nextAction: "contact supplier" })),
    ).rejects.toThrow("Permission denied");
    expect(requirePermission).toHaveBeenCalledWith("tasks.create");
    expect(loadServiceExceptionEntry).not.toHaveBeenCalled();
    expect(findFirst).not.toHaveBeenCalled();
    expect(createTask).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  });

  it("rejects a missing order id and an action outside the vocabulary without reading the order", async () => {
    expect(await assignServiceAction(undefined, form({ nextAction: "contact supplier" }))).toEqual({
      error: "Missing order id.",
    });
    expect(
      await assignServiceAction(undefined, form({ orderId: "ord_1", nextAction: "ship it now" })),
    ).toEqual({ error: "Unknown next action." });
    expect(loadServiceExceptionEntry).not.toHaveBeenCalled();
    expect(createTask).not.toHaveBeenCalled();
  });

  it("refuses when the live order no longer needs a service action", async () => {
    loadServiceExceptionEntry.mockResolvedValueOnce(null);
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "contact supplier" }),
    );
    expect(result).toEqual({
      error: "This order no longer needs a service action; reload the worklist.",
    });
    expect(loadServiceExceptionEntry).toHaveBeenCalledWith("ord_1");
    expect(findFirst).not.toHaveBeenCalled();
    expect(createTask).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
  });

  it("dedupes on an active task for the order and creates nothing", async () => {
    findFirst.mockResolvedValueOnce({ id: "task_existing" });
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "contact supplier" }),
    );
    expect(result).toEqual({
      ok: "An active task already owns this order.",
      taskId: "task_existing",
    });
    expect(findFirst).toHaveBeenCalledWith({
      where: {
        relatedEntityType: "Order",
        relatedEntityId: "ord_1",
        status: { in: ["open", "in_progress", "blocked", "awaiting_approval"] },
      },
      orderBy: { createdAt: "desc" },
      select: { id: true },
    });
    expect(createTask).not.toHaveBeenCalled();
    expect(writeAudit).not.toHaveBeenCalled();
    expect(expireServiceExceptionWorklist).not.toHaveBeenCalled();
  });

  it("creates one task through the tasks service with the recomputed action, then audits", async () => {
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "contact supplier" }),
    );
    expect(result).toEqual({
      ok: "Task created and assigned to you: contact supplier.",
      taskId: "task_1",
    });
    expect(createTask).toHaveBeenCalledTimes(1);
    expect(createTask).toHaveBeenCalledWith({
      title: "Contact supplier: order 100245",
      description: expect.stringContaining(
        "Contact supplier for order 100245 (LifeSupply.ca): delayed, 19 days outstanding.",
      ),
      priority: "high",
      relatedEntityType: "Order",
      relatedEntityId: "ord_1",
      createdById: "user_1",
      assignedToId: "user_1",
      sourceType: "service_exception",
      sourceId: "ord_1",
      metadata: {
        nextAction: "contact supplier",
        proposedNextAction: "contact supplier",
        primaryKind: "delayed",
        kinds: ["delayed"],
        delayKind: "unshipped",
        daysOutstanding: 19,
        recordAsOf: "2026-12-09T08:05:00.000Z",
      },
    });
    const description = createdTaskInput().description as string;
    expect(description).toContain("Unshipped 19 days after order date (threshold 7d).");
    expect(description).toContain("has not been sent");
    expect(writeAudit).toHaveBeenCalledWith({
      actorUserId: "user_1",
      action: "operations.service_exception.action_assigned",
      entityType: "order",
      entityId: "ord_1",
      afterData: {
        orderNumber: "100245",
        storeId: "store_ca",
        nextAction: "contact supplier",
        primaryKind: "delayed",
        daysOutstanding: 19,
        taskId: "task_1",
        assignedToId: "user_1",
      },
    });
    expect(expireServiceExceptionWorklist).toHaveBeenCalledTimes(1);
    expect(revalidatePath).toHaveBeenCalledWith("/operations/service-exceptions");
  });

  it("records the action the live record calls for, not the stale one on the form", async () => {
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "confirm shipment" }),
    );
    expect(result?.ok).toBe(
      'Task created and assigned to you: contact supplier (the record has moved on from "confirm shipment").',
    );
    expect(createdTaskInput().metadata).toMatchObject({
      nextAction: "contact supplier",
      proposedNextAction: "confirm shipment",
    });
    expect(createdTaskInput().title).toBe("Contact supplier: order 100245");
  });

  it("maps the priority from the primary kind", async () => {
    loadServiceExceptionEntry.mockResolvedValueOnce({
      ...ENTRY,
      primaryKind: "aged",
      kinds: ["aged"],
      nextAction: "confirm shipment",
      daysOutstanding: 4,
    });
    await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "confirm shipment" }),
    );
    expect(createdTaskInput().priority).toBe("low");
  });

  it("returns a validation message when the tasks service rejects the input", async () => {
    const zodError = z.object({ title: z.string().max(3, "Title is too long.") }).safeParse({
      title: "four",
    }).error;
    expect(zodError).toBeDefined();
    createTask.mockRejectedValueOnce(zodError);
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "contact supplier" }),
    );
    expect(result).toEqual({ error: "Title is too long." });
    expect(writeAudit).not.toHaveBeenCalled();
  });

  it("hides any other error behind a generic message", async () => {
    createTask.mockRejectedValueOnce(new Error("connect ECONNREFUSED 10.0.0.5:5432"));
    const result = await assignServiceAction(
      undefined,
      form({ orderId: "ord_1", nextAction: "contact supplier" }),
    );
    expect(result).toEqual({ error: "Could not create the task." });
    expect(JSON.stringify(result)).not.toContain("ECONNREFUSED");
    expect(writeAudit).not.toHaveBeenCalled();
    expect(expireServiceExceptionWorklist).not.toHaveBeenCalled();
  });
});
