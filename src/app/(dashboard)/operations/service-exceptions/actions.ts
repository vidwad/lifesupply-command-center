"use server";

import { revalidatePath } from "next/cache";
import { ZodError } from "zod";

import { PERMISSIONS } from "@/lib/permissions";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import {
  expireServiceExceptionWorklist,
  loadServiceExceptionEntry,
  NEXT_ACTIONS,
  type NextAction,
  type ServiceExceptionKind,
} from "@/server/services/operations/service-exceptions";
import { createTask } from "@/server/services/tasks";
import { requirePermission } from "@/server/permissions";

export type AssignActionState = { error?: string; ok?: string; taskId?: string } | undefined;

const PRIORITY_BY_KIND: Record<ServiceExceptionKind, "low" | "medium" | "high"> = {
  delayed: "high",
  supplier: "high",
  payment: "medium",
  exception: "medium",
  aged: "low",
};

const ACTIVE_TASK_STATUSES = ["open", "in_progress", "blocked", "awaiting_approval"] as const;

/**
 * "Assign action": one task, through the tasks service (which validates the
 * order exists and writes `task.create` to the audit log), assigned to the
 * actor, for the next action the live record calls for. The form's label is
 * checked against the fixed vocabulary but the action recorded is the one
 * recomputed from the order now, so a stale page cannot assign a stale action.
 * Nothing is sent to the customer; the draft stays on the page for review.
 */
export async function assignServiceAction(
  _prev: AssignActionState,
  formData: FormData,
): Promise<AssignActionState> {
  const actor = await requirePermission(PERMISSIONS.TASKS_CREATE);
  const orderId = String(formData.get("orderId") ?? "");
  const proposed = String(formData.get("nextAction") ?? "");
  if (!orderId) return { error: "Missing order id." };
  if (!(NEXT_ACTIONS as readonly string[]).includes(proposed)) {
    return { error: "Unknown next action." };
  }

  const entry = await loadServiceExceptionEntry(orderId);
  if (!entry) {
    return { error: "This order no longer needs a service action; reload the worklist." };
  }

  const existing = await prisma.task.findFirst({
    where: {
      relatedEntityType: "Order",
      relatedEntityId: orderId,
      status: { in: [...ACTIVE_TASK_STATUSES] },
    },
    orderBy: { createdAt: "desc" },
    select: { id: true },
  });
  if (existing) {
    return { ok: "An active task already owns this order.", taskId: existing.id };
  }

  const nextAction: NextAction = entry.nextAction;
  const reason = entry.delayReason ?? entry.exceptionReason ?? null;
  const description = [
    `${capitalize(nextAction)} for order ${entry.orderNumber} (${entry.storeName}): ${entry.primaryKind}, ${entry.daysOutstanding} day${entry.daysOutstanding === 1 ? "" : "s"} outstanding.`,
    reason,
    `Created from the service-exception worklist. The customer update drafted there is for human review and has not been sent.`,
  ]
    .filter(Boolean)
    .join("\n\n");

  let taskId: string;
  try {
    const task = await createTask({
      title: `${capitalize(nextAction)}: order ${entry.orderNumber}`.slice(0, 200),
      description: description.slice(0, 2000),
      priority: PRIORITY_BY_KIND[entry.primaryKind],
      relatedEntityType: "Order",
      relatedEntityId: entry.orderId,
      createdById: actor.id,
      assignedToId: actor.id,
      sourceType: "service_exception",
      sourceId: entry.orderId,
      metadata: {
        nextAction,
        proposedNextAction: proposed,
        primaryKind: entry.primaryKind,
        kinds: entry.kinds,
        delayKind: entry.delayKind,
        daysOutstanding: entry.daysOutstanding,
        recordAsOf: entry.recordAsOf,
      },
    });
    taskId = task.id;
  } catch (err) {
    // A validation message is the actor's to read; anything else stays in the server log.
    return {
      error:
        err instanceof ZodError
          ? err.issues.map((issue) => issue.message).join(" ")
          : "Could not create the task.",
    };
  }

  await writeAudit({
    actorUserId: actor.id,
    action: "operations.service_exception.action_assigned",
    entityType: "order",
    entityId: entry.orderId,
    afterData: {
      orderNumber: entry.orderNumber,
      storeId: entry.storeId,
      nextAction,
      primaryKind: entry.primaryKind,
      daysOutstanding: entry.daysOutstanding,
      taskId,
      assignedToId: actor.id,
    },
  });

  expireServiceExceptionWorklist();
  revalidatePath("/operations/service-exceptions");
  return {
    ok:
      proposed === nextAction
        ? `Task created and assigned to you: ${nextAction}.`
        : `Task created and assigned to you: ${nextAction} (the record has moved on from "${proposed}").`,
    taskId,
  };
}

function capitalize(text: string): string {
  return text.charAt(0).toUpperCase() + text.slice(1);
}
