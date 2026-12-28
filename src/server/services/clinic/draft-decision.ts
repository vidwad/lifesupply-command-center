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
import { PERMISSIONS } from "@/lib/permissions";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { CLINIC_APPROVAL_ENTITY, CLINIC_APPROVAL_TYPE, MAX_NOTES_CHARS } from "./rules";

export { CLINIC_APPROVAL_ENTITY, CLINIC_APPROVAL_TYPE };

const NO_LONGER_WAITING = "This draft is no longer waiting for this review.";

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
  actorPermissions: string[];
}): Promise<void> {
  // Reviewing is staff work: the approve permission alone, without the
  // permission to see every clinic account, decides nothing.
  if (
    !args.actorPermissions.includes(PERMISSIONS.CLINIC_ACCESS) ||
    !args.actorPermissions.includes(PERMISSIONS.CLINIC_VIEW)
  ) {
    throw new ClinicDraftDecisionError("Reviewing a clinic draft needs access to clinic accounts.");
  }
  if (!args.draftId) throw new ClinicDraftDecisionError("This approval names no draft.");
  const draft = await prisma.reorderDraft.findUnique({
    where: { id: args.draftId },
    select: { status: true, approvalId: true, submittedById: true },
  });
  if (!draft || draft.approvalId !== args.approvalId || draft.status !== "submitted") {
    throw new ClinicDraftDecisionError(NO_LONGER_WAITING);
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

/**
 * Settles a clinic draft's approval and moves its draft, both or neither.
 *
 * One transaction: the approval is taken only while it is still pending,
 * and the draft only while it still waits for this approval. If either has
 * moved (a decision racing a withdrawal, say) nothing is written and the
 * caller is told, so an approved Approval row can never sit beside a draft
 * that is open for changes.
 */
export async function settleClinicDraftApproval(args: {
  approvalId: string;
  draftId: string | null;
  outcome: keyof typeof OUTCOME_STATUS;
  actorUserId: string;
  notes: string | null;
}): Promise<void> {
  const draftId = args.draftId;
  if (!draftId) throw new ClinicDraftDecisionError("This approval names no draft.");
  const status = OUTCOME_STATUS[args.outcome];
  const now = new Date();
  const notes = args.notes?.slice(0, MAX_NOTES_CHARS) ?? null;
  await prisma.$transaction(async (tx) => {
    const approval = await tx.approval.updateMany({
      where: { id: args.approvalId, status: "pending", approvalType: CLINIC_APPROVAL_TYPE },
      data:
        args.outcome === "withdrawn"
          ? { status: "withdrawn", decidedAt: now }
          : {
              status: args.outcome,
              decisionNotes: notes,
              approverId: args.actorUserId,
              decidedAt: now,
            },
    });
    if (approval.count === 0) throw new ClinicDraftDecisionError(NO_LONGER_WAITING);
    const draft = await tx.reorderDraft.updateMany({
      where: { id: draftId, approvalId: args.approvalId, status: "submitted" },
      data:
        args.outcome === "withdrawn"
          ? { status, submittedById: null, submittedAt: null }
          : {
              status,
              decidedById: args.actorUserId,
              decidedAt: now,
              returnReason: args.outcome === "rejected" ? notes : null,
            },
    });
    // Thrown inside the transaction, so the approval is put back with it.
    if (draft.count === 0) throw new ClinicDraftDecisionError(NO_LONGER_WAITING);
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: OUTCOME_ACTION[args.outcome],
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draftId,
    beforeData: { status: "submitted" },
    afterData: { status, approvalId: args.approvalId },
  });
}
