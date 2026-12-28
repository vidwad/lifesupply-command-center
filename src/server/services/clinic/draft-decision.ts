/**
 * What a decision on a `clinic_reorder_draft` approval does to its draft.
 *
 * Called by the approvals service, which owns the Approval row. Kept apart
 * from the rest of the clinic module so the approvals service imports this
 * file and nothing that imports it back.
 *
 * Approved: the draft is a reviewed request. Rejected: it goes back to the
 * clinic with the reason, and can be changed and submitted again.
 * Withdrawn by its submitter: it is an open draft again. None of the three
 * places an order or reaches a store.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { CLINIC_APPROVAL_ENTITY, CLINIC_APPROVAL_TYPE, MAX_NOTES_CHARS } from "./rules";

export { CLINIC_APPROVAL_ENTITY, CLINIC_APPROVAL_TYPE };

/** Thrown to the Approvals page, which shows the message. */
export class ClinicDraftDecisionError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClinicDraftDecisionError";
  }
}

/**
 * Two people: whoever submitted a draft cannot decide it, whatever
 * permissions they hold. Checked against both the approval's requester and
 * the draft's own record of who submitted it.
 */
export async function assertMayDecideClinicDraft(args: {
  approvalId: string;
  draftId: string | null;
  requestedById: string | null;
  actorUserId: string;
}): Promise<void> {
  if (!args.draftId) throw new ClinicDraftDecisionError("This approval names no draft.");
  const draft = await prisma.reorderDraft.findUnique({
    where: { id: args.draftId },
    select: { status: true, approvalId: true, submittedById: true },
  });
  if (!draft || draft.approvalId !== args.approvalId || draft.status !== "submitted") {
    throw new ClinicDraftDecisionError("This draft is no longer waiting for this review.");
  }
  if (args.requestedById === args.actorUserId || draft.submittedById === args.actorUserId) {
    throw new ClinicDraftDecisionError(
      "A draft is reviewed by someone other than the person who submitted it.",
    );
  }
}

const OUTCOME_STATUS = {
  approved: "approved",
  rejected: "returned",
  withdrawn: "draft",
} as const;

const OUTCOME_ACTION = {
  approved: "clinic.draft.approved",
  rejected: "clinic.draft.returned",
  withdrawn: "clinic.draft.withdrawn",
} as const;

/** Moves the draft once its approval is decided or withdrawn. */
export async function applyClinicDraftOutcome(args: {
  approvalId: string;
  draftId: string | null;
  outcome: keyof typeof OUTCOME_STATUS;
  actorUserId: string;
  notes: string | null;
}): Promise<void> {
  if (!args.draftId) return;
  const status = OUTCOME_STATUS[args.outcome];
  // Only the draft this approval was opened for, and only while it waits.
  const { count } = await prisma.reorderDraft.updateMany({
    where: { id: args.draftId, approvalId: args.approvalId, status: "submitted" },
    data:
      args.outcome === "withdrawn"
        ? { status, submittedById: null, submittedAt: null }
        : {
            status,
            decidedById: args.actorUserId,
            decidedAt: new Date(),
            returnReason:
              args.outcome === "rejected" ? (args.notes?.slice(0, MAX_NOTES_CHARS) ?? null) : null,
          },
  });
  if (count === 0) return;
  await writeAudit({
    actorUserId: args.actorUserId,
    action: OUTCOME_ACTION[args.outcome],
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: args.draftId,
    beforeData: { status: "submitted" },
    afterData: { status, approvalId: args.approvalId },
  });
}
