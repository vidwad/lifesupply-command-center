"use server";

import { revalidatePath } from "next/cache";
import type { Prisma, TaskStatus } from "@prisma/client";

import { PERMISSIONS } from "@/lib/permissions";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { expireResolutionMetrics } from "@/server/services/operations/resolution-metrics";
import {
  parseResolutionInput,
  RESOLUTION_METADATA_KEY,
  type TaskResolutionRecord,
} from "@/server/services/operations/service-exception-resolution";
import { expireServiceExceptionWorklist } from "@/server/services/operations/service-exceptions";
import { updateTaskStatus } from "@/server/services/tasks";
import { requirePermission } from "@/server/permissions";

export type RecordResolutionState = { error?: string; ok?: string } | undefined;

const ACTIVE_TASK_STATUSES: ReadonlySet<string> = new Set([
  "open",
  "in_progress",
  "blocked",
  "awaiting_approval",
]);

const HOUR_MS = 60 * 60 * 1000;

/**
 * "Record resolution": closes the task that "Assign action" created for an
 * order, with a resolution code from the fixed list and an optional note.
 * Behind tasks.update, the permission the Tasks page uses to change a status.
 * The task is re-read and must be open, created by Assign action
 * (sourceType `service_exception`) and linked to the order on the form; the
 * code and note go into the task's metadata by a conditional update that
 * only touches a still-active task (so two submissions cannot both record),
 * then the tasks service completes it (setting `completedAt` and writing its
 * own `task.status_change` audit row), and this action records
 * `operations.service_exception.resolved`. If the completion fails the code
 * is taken off again, so no active task keeps a stale resolution. Nothing is
 * sent to the customer and the order record is not changed: if the order
 * still meets a delay rule it stays on the worklist for a fresh action.
 */
export async function recordServiceResolution(
  _prev: RecordResolutionState,
  formData: FormData,
): Promise<RecordResolutionState> {
  const actor = await requirePermission(PERMISSIONS.TASKS_UPDATE);
  const taskId = String(formData.get("taskId") ?? "");
  const orderId = String(formData.get("orderId") ?? "");
  if (!taskId || !orderId) return { error: "Missing task or order id." };

  const parsed = parseResolutionInput({
    code: String(formData.get("code") ?? ""),
    note: String(formData.get("note") ?? ""),
  });
  if (!parsed.ok) return { error: parsed.error };

  const task = await prisma.task.findUnique({
    where: { id: taskId },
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
  if (!task) return { error: "Task not found; reload the worklist." };
  if (task.relatedEntityType !== "Order" || task.relatedEntityId !== orderId) {
    return { error: "This task does not belong to this order." };
  }
  if (task.sourceType !== "service_exception") {
    return {
      error:
        "Only a task created by Assign action can be resolved here; complete this one on the Tasks page.",
    };
  }
  if (!ACTIVE_TASK_STATUSES.has(task.status)) {
    return { error: `This task is already ${task.status.replace(/_/g, " ")}.` };
  }

  const now = new Date();
  const resolution: TaskResolutionRecord = {
    code: parsed.value.code,
    note: parsed.value.note,
    recordedAt: now.toISOString(),
    recordedById: actor.id,
  };
  const existingMetadata =
    task.metadata != null && typeof task.metadata === "object" && !Array.isArray(task.metadata)
      ? (task.metadata as Prisma.JsonObject)
      : {};

  const stillActive = { id: task.id, status: { in: [...ACTIVE_TASK_STATUSES] as TaskStatus[] } };

  // The code goes in first, and only onto a task that is still active, so a
  // completed service-exception task always carries one and a second
  // submission (or another operator) finds nothing to update.
  let marked: number;
  try {
    const result = await prisma.task.updateMany({
      where: stillActive,
      data: {
        metadata: {
          ...existingMetadata,
          [RESOLUTION_METADATA_KEY]: resolution,
        } as Prisma.InputJsonValue,
      },
    });
    marked = result.count;
  } catch (err) {
    logger.error(
      { err, taskId: task.id, orderId, code: resolution.code },
      "service_exception.resolution_failed",
    );
    return { error: "Could not record the resolution." };
  }
  if (marked === 0) return { error: "This task was already resolved." };

  try {
    await updateTaskStatus({ taskId: task.id, status: "completed", actorUserId: actor.id });
  } catch (err) {
    // The cause goes to the server log; the operator gets a plain sentence.
    logger.error(
      { err, taskId: task.id, orderId, code: resolution.code },
      "service_exception.resolution_failed",
    );
    // Take the code off again while the task is still active, so it cannot carry a stale one.
    try {
      await prisma.task.updateMany({
        where: stillActive,
        data: { metadata: existingMetadata as Prisma.InputJsonValue },
      });
    } catch (undoErr) {
      logger.error(
        { err: undoErr, taskId: task.id, orderId },
        "service_exception.resolution_undo_failed",
      );
    }
    return { error: "Could not record the resolution." };
  }

  const hoursToResolution =
    Math.round(((now.getTime() - task.createdAt.getTime()) / HOUR_MS) * 10) / 10;

  await writeAudit({
    actorUserId: actor.id,
    action: "operations.service_exception.resolved",
    entityType: "order",
    entityId: orderId,
    beforeData: { taskStatus: task.status },
    afterData: {
      taskId: task.id,
      resolutionCode: resolution.code,
      noteChars: resolution.note?.length ?? 0,
      hoursToResolution,
      taskCreatedAt: task.createdAt.toISOString(),
      recordedAt: resolution.recordedAt,
    },
  });

  expireServiceExceptionWorklist();
  expireResolutionMetrics();
  revalidatePath("/operations/service-exceptions");
  return {
    ok: `Resolution recorded (${resolution.code.replace(/_/g, " ")}); the task is completed. The row leaves the worklist at its next refresh if the order no longer needs an action.`,
  };
}
