/**
 * The approval record for hiding a supplier's off-list listings in a store.
 *
 * Nothing is written back to a source-of-truth system without an Approval
 * row. Approving a supplier price update records a review of its lines, and
 * the approval to send its prices covers prices only. Hiding listings is a
 * decision of its own: an `Approval` of type `supplier_listing_archive` tied
 * to the update, requested from the send page and decided on the Approvals
 * page like any other. As for prices (owner decision, December 18, 2026),
 * the person who approved the update may also give it.
 *
 * Putting listings back needs no approval: it must never wait on one.
 *
 * This module reads and writes the approvals table only. It has no route to
 * a store, and a test fails if that changes.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { PricingValidationError } from "../validation";
import { archiveLinesWhere, flagsBlockingSupplierListingArchive } from "./archive-read";

export const ARCHIVE_APPROVAL_TYPE = "supplier_listing_archive";
export const ARCHIVE_APPROVAL_ENTITY = "SupplierPriceUpdate";

export type ArchiveApprovalState = {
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

const mine = (updateId: string) => ({
  approvalType: ARCHIVE_APPROVAL_TYPE,
  relatedEntityType: ARCHIVE_APPROVAL_ENTITY,
  relatedEntityId: updateId,
});

/** The approved request if there is one, else the most recent request. */
export async function getArchiveApproval(updateId: string): Promise<ArchiveApprovalState | null> {
  const approved = await prisma.approval.findFirst({
    where: { ...mine(updateId), status: "approved" },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    select: STATE_SELECT,
  });
  if (approved) return approved;
  return prisma.approval.findFirst({
    where: mine(updateId),
    orderBy: [{ requestedAt: "desc" }, { id: "desc" }],
    select: STATE_SELECT,
  });
}

/**
 * The approved request that authorises hiding this update's listings, or
 * null. An approval of another type (to send prices, say) or of another
 * update authorises nothing here.
 */
export async function approvedArchiveApprovalId(updateId: string): Promise<string | null> {
  const approved = await prisma.approval.findFirst({
    where: { ...mine(updateId), status: "approved" },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return approved?.id ?? null;
}

/** Asks for approval to hide an approved update's off-list listings. */
export async function requestArchiveApproval(args: {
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
  // An approval cannot be taken back once given, so none is asked for
  // before the owner has turned the switch on.
  const off = await flagsBlockingSupplierListingArchive();
  if (off.length > 0) {
    throw new PricingValidationError(
      `Hiding listings in a store is switched off (${off.join(", ")}). Approval can be asked for once it is on.`,
    );
  }
  if (update.status !== "approved" || update.approvedAt == null) {
    throw new PricingValidationError(
      `This price update is ${update.status}. Approval to hide listings can be asked only for an approved update.`,
    );
  }
  // Under the update's row lock, which a late decision on its lines also
  // takes: the lines counted here are the lines this request covers, and
  // none can be marked between the count and the request.
  const { approval, listings } = await prisma.$transaction(async (tx) => {
    const locked = await tx.supplierPriceUpdate.updateMany({
      where: { id: update.id, status: "approved" },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) {
      throw new PricingValidationError(
        "This price update is no longer approved, so approval cannot be asked for.",
      );
    }
    const listings = await tx.supplierPriceUpdateItem.count({
      where: archiveLinesWhere(update.id),
    });
    if (listings === 0) {
      throw new PricingValidationError("This update has no listings marked to archive.");
    }
    const open = await tx.approval.findFirst({
      where: { ...mine(update.id), status: { in: ["pending", "approved"] } },
      select: { status: true },
    });
    if (open) {
      throw new PricingValidationError(
        open.status === "approved"
          ? "Hiding this update's listings has already been approved."
          : "Approval to hide this update's listings has already been asked for and is waiting for a decision.",
      );
    }
    const approval = await tx.approval.create({
      data: {
        ...mine(update.id),
        requestedById: args.actorUserId,
        status: "pending",
        requestSummary: `Approve hiding ${listings.toLocaleString("en-CA")} listing${listings === 1 ? "" : "s"} on ${update.store.name} that the supplier no longer lists, from the supplier price update "${update.fileName}". Approving this allows those listings to be hidden from shoppers and made not purchasable, a batch at a time, by a person holding the permission to write to the store. Nothing is deleted, and each can be put back.`,
      },
      select: { id: true },
    });
    return { approval, listings };
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_listing_archive_approval_requested",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    afterData: { approvalId: approval.id, listings },
  });
  return { approvalId: approval.id };
}
