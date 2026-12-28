/**
 * The approval record for sending a supplier price update to a store.
 *
 * The project's rule is that nothing is written back to a source-of-truth
 * system without an Approval row. Approving a supplier price update records
 * a review of its lines; it does not record a decision to change live
 * prices. That decision is this row: an `Approval` of type
 * `supplier_price_send` tied to the update, requested from the send page and
 * decided on the Approvals page like any other.
 *
 * Owner decision (December 18, 2026): the row is required, and the person
 * who approved the update may also approve the send. So the control here is
 * that the record exists in the standard place, with who and when, not that
 * two people were involved.
 *
 * Putting prices back needs no such approval: a rollback must never wait on
 * one.
 *
 * An approval once given cannot be taken back. Cancelling the update is how
 * a send is stopped for good, and the flags how it is stopped for now. For
 * that reason approval can be asked for only while sending is switched on.
 *
 * This module reads and writes the approvals table only. It has no route to
 * a store, and a test fails if that changes.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { PricingValidationError } from "../validation";
import { flagsBlockingSupplierPriceSend } from "./send-read";

export const SEND_APPROVAL_TYPE = "supplier_price_send";
export const SEND_APPROVAL_ENTITY = "SupplierPriceUpdate";

export type SendApprovalState = {
  id: string;
  status: "pending" | "approved" | "rejected" | "withdrawn" | "not_required";
  requestedAt: Date;
  decidedAt: Date | null;
  decisionNotes: string | null;
  requestedBy: { name: string | null; email: string } | null;
  approver: { name: string | null; email: string } | null;
};

const STATE_SELECT = {
  id: true,
  status: true,
  requestedAt: true,
  decidedAt: true,
  decisionNotes: true,
  requestedBy: { select: { name: true, email: true } },
  approver: { select: { name: true, email: true } },
} as const;

/**
 * What the page shows for this update: the approved request if there is one,
 * since that is what the send goes by, and otherwise the most recent
 * request. So the page can never say "rejected" while a send is authorised.
 */
export async function getSendApproval(updateId: string): Promise<SendApprovalState | null> {
  const mine = {
    approvalType: SEND_APPROVAL_TYPE,
    relatedEntityType: SEND_APPROVAL_ENTITY,
    relatedEntityId: updateId,
  };
  const approved = await prisma.approval.findFirst({
    where: { ...mine, status: "approved" },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    select: STATE_SELECT,
  });
  if (approved) return approved;
  return prisma.approval.findFirst({
    where: mine,
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    select: STATE_SELECT,
  });
}

/**
 * The approved request that authorises sending this update, or null. Only a
 * row whose status is approved counts: a pending, rejected or withdrawn
 * request authorises nothing, and neither does an approval of another type
 * or of another update.
 */
export async function approvedSendApprovalId(updateId: string): Promise<string | null> {
  const approved = await prisma.approval.findFirst({
    where: {
      approvalType: SEND_APPROVAL_TYPE,
      relatedEntityType: SEND_APPROVAL_ENTITY,
      relatedEntityId: updateId,
      status: "approved",
    },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return approved?.id ?? null;
}

/**
 * Asks for approval to send an approved update's prices to its store. One
 * request at a time: while one is pending or approved, another is refused.
 */
export async function requestSendApproval(args: {
  updateId: string;
  actorUserId: string;
}): Promise<{ approvalId: string }> {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: {
      id: true,
      status: true,
      approvedAt: true,
      fileName: true,
      store: { select: { name: true } },
    },
  });
  if (!update) throw new PricingValidationError("That price update no longer exists.");
  // Approval is asked for only while sending is switched on. An approval
  // cannot be taken back once given, so none should have been asked for
  // before the owner first turns the switch on. (One asked for while it is
  // on can still be decided after it goes off.)
  const off = await flagsBlockingSupplierPriceSend();
  if (off.length > 0) {
    throw new PricingValidationError(
      `Sending prices to a store is switched off (${off.join(", ")}). Approval to send can be asked for once it is on.`,
    );
  }
  if (update.status !== "approved" || update.approvedAt == null) {
    throw new PricingValidationError(
      `This price update is ${update.status}. Approval to send can be asked only for an approved update.`,
    );
  }
  const open = await prisma.approval.findFirst({
    where: {
      approvalType: SEND_APPROVAL_TYPE,
      relatedEntityType: SEND_APPROVAL_ENTITY,
      relatedEntityId: update.id,
      status: { in: ["pending", "approved"] },
    },
    select: { status: true },
  });
  if (open) {
    throw new PricingValidationError(
      open.status === "approved"
        ? "Sending this update has already been approved."
        : "Approval to send this update has already been asked for and is waiting for a decision.",
    );
  }
  const lines = await prisma.supplierPriceUpdateItem.count({
    where: { supplierPriceUpdateId: update.id, kind: "price_update", status: "ready" },
  });
  const approval = await prisma.approval.create({
    data: {
      approvalType: SEND_APPROVAL_TYPE,
      relatedEntityType: SEND_APPROVAL_ENTITY,
      relatedEntityId: update.id,
      requestedById: args.actorUserId,
      status: "pending",
      requestSummary: `Approve sending ${lines.toLocaleString("en-CA")} regular price${lines === 1 ? "" : "s"} from the supplier price update "${update.fileName}" to ${update.store.name}. Approving this allows live prices on that store to be changed, a batch at a time, by a person holding the permission to write prices.`,
    },
    select: { id: true },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_send_approval_requested",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    afterData: { approvalId: approval.id, lines },
  });
  return { approvalId: approval.id };
}
