/**
 * The approval record for creating a supplier's new products in a store.
 *
 * Nothing is written back to a source-of-truth system without an Approval
 * row. Approving a supplier price update records a review of its lines, and
 * the approvals to send its prices and to hide its off-list listings cover
 * those only. Creating products is a decision of its own: an `Approval` of
 * type `supplier_product_create` tied to the update, requested from the page
 * and decided on the Approvals page like any other. As for prices (owner
 * decision, December 18, 2026), the person who approved the update may also
 * give it.
 *
 * This module reads and writes the approvals table only. It has no route to
 * a store, and a test fails if that changes.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { PricingValidationError } from "../validation";
import { createLinesWhere, flagsBlockingSupplierProductCreate } from "./create-read";

export const CREATE_APPROVAL_TYPE = "supplier_product_create";
export const CREATE_APPROVAL_ENTITY = "SupplierPriceUpdate";

export type CreateApprovalState = {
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
  approvalType: CREATE_APPROVAL_TYPE,
  relatedEntityType: CREATE_APPROVAL_ENTITY,
  relatedEntityId: updateId,
});

/** The approved request if there is one, else the most recent request. */
export async function getCreateApproval(updateId: string): Promise<CreateApprovalState | null> {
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
 * The approved request that authorises creating this update's new products, or
 * null. An approval of another type (to send prices, say) or of another
 * update authorises nothing here.
 */
export async function approvedCreateApprovalId(updateId: string): Promise<string | null> {
  const approved = await prisma.approval.findFirst({
    where: { ...mine(updateId), status: "approved" },
    orderBy: [{ decidedAt: "desc" }, { id: "desc" }],
    select: { id: true },
  });
  return approved?.id ?? null;
}

/** Asks for approval to create an approved update's new products. */
export async function requestCreateApproval(args: {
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
  const off = await flagsBlockingSupplierProductCreate();
  if (off.length > 0) {
    throw new PricingValidationError(
      `Creating products in a store is switched off (${off.join(", ")}). Approval can be asked for once it is on.`,
    );
  }
  if (update.status !== "approved" || update.approvedAt == null) {
    throw new PricingValidationError(
      `This price update is ${update.status}. Approval to create products can be asked only for an approved update.`,
    );
  }
  // Under the update's row lock, which a late decision on its lines also
  // takes: the lines counted here are the lines this request covers, and
  // none can be marked between the count and the request.
  const { approval, products } = await prisma.$transaction(async (tx) => {
    const locked = await tx.supplierPriceUpdate.updateMany({
      where: { id: update.id, status: "approved" },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) {
      throw new PricingValidationError(
        "This price update is no longer approved, so approval cannot be asked for.",
      );
    }
    const products = await tx.supplierPriceUpdateItem.count({
      where: createLinesWhere(update.id),
    });
    if (products === 0) {
      throw new PricingValidationError("This update has no new products marked to add.");
    }
    const open = await tx.approval.findFirst({
      where: { ...mine(update.id), status: { in: ["pending", "approved"] } },
      select: { status: true },
    });
    if (open) {
      throw new PricingValidationError(
        open.status === "approved"
          ? "Creating this update's new products has already been approved."
          : "Approval to create this update's new products has already been asked for and is waiting for a decision.",
      );
    }
    const approval = await tx.approval.create({
      data: {
        ...mine(update.id),
        requestedById: args.actorUserId,
        status: "pending",
        requestSummary: `Approve creating ${products.toLocaleString("en-CA")} new product${products === 1 ? "" : "s"} on ${update.store.name} from the supplier price update "${update.fileName}". Approving this allows those products to be created in the store, hidden from shoppers and not purchasable, a batch at a time, by a person holding the permission to write to the store. Each carries its name, SKU, price, supplier marker, cost, barcode and the supplier's own description, is filed under the store category that best matches the supplier's (the store's "Unassigned" category when none does), and has no image or weight. Nothing here can show one to shoppers, and nothing is deleted.`,
      },
      select: { id: true },
    });
    return { approval, products };
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_product_create_approval_requested",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    afterData: { approvalId: approval.id, products },
  });
  return { approvalId: approval.id };
}
