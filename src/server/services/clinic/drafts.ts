/**
 * Reorder and quote drafts for a clinic account (CLN-02).
 *
 * A draft is made from a standing supply list, edited by the clinic, and
 * submitted for staff review as an `Approval` of type
 * `clinic_reorder_draft`. That is where it ends in this module: an approved
 * draft is a reviewed request, and a person places any order on the
 * storefront. Nothing here creates an order row, changes a price or reaches
 * a store, and a test fails if that changes.
 */
import type { Prisma } from "@prisma/client";

import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import {
  actsOnBehalf,
  assertEditsSite,
  assertSeesSite,
  canEditSite,
  canSubmitFor,
  type ClinicActor,
} from "./access";
import {
  CLINIC_APPROVAL_ENTITY,
  CLINIC_APPROVAL_TYPE,
  ClinicAccessError,
  ClinicValidationError,
  DRAFT_KIND_LABELS,
  EDITABLE_STATUSES,
  MAX_CABINET_COUNT,
  MAX_NOTES_CHARS,
  MAX_QUANTITY,
  cleanNotes,
  draftTotal,
  isEditable,
  parseCabinetCount,
  parseQuantity,
  submitProblems,
} from "./rules";

const DRAFT_SELECT = {
  id: true,
  kind: true,
  status: true,
  notes: true,
  clinicAccountId: true,
  siteId: true,
  supplyListId: true,
  approvalId: true,
  returnReason: true,
  submittedById: true,
  submittedAt: true,
  decidedAt: true,
  createdAt: true,
  updatedAt: true,
  site: { select: { name: true, active: true } },
  supplyList: { select: { name: true } },
  account: { select: { name: true, status: true, store: { select: { name: true } } } },
  createdBy: { select: { name: true } },
  submittedBy: { select: { name: true } },
} as const;

const SUBMITTED_MEANWHILE = "This draft was submitted while you were changing it.";

/**
 * Takes the draft's own row for the length of a transaction, and only while
 * the draft is open. A submission claims the same row first, so a line
 * change and a submission can never interleave: whichever comes second
 * waits, and a change that waited finds the draft submitted and is refused.
 * The reviewer is therefore shown exactly the lines that were submitted.
 */
async function holdOpenDraft(tx: Prisma.TransactionClient, draftId: string): Promise<void> {
  const { count } = await tx.reorderDraft.updateMany({
    where: { id: draftId, status: { in: [...EDITABLE_STATUSES] } },
    data: { updatedAt: new Date() },
  });
  if (count === 0) throw new ClinicValidationError(SUBMITTED_MEANWHILE);
}

/** The draft with its account, refused unless the actor sees its site. */
async function loadDraft(actor: ClinicActor, draftId: string) {
  const draft = await prisma.reorderDraft.findUnique({
    where: { id: draftId },
    select: DRAFT_SELECT,
  });
  if (!draft) throw new ClinicAccessError();
  assertSeesSite(actor, draft.clinicAccountId, draft.siteId);
  return draft;
}

async function loadEditableDraft(actor: ClinicActor, draftId: string) {
  const draft = await loadDraft(actor, draftId);
  assertEditsSite(actor, draft.clinicAccountId, draft.siteId);
  if (!isEditable(draft.status)) {
    throw new ClinicValidationError("This draft has been submitted and can no longer be changed.");
  }
  return draft;
}

// -----------------------------------------------------------------------------
// Reading
// -----------------------------------------------------------------------------

export type DraftLineView = {
  id: string;
  productName: string;
  sku: string;
  packDescription: string | null;
  requestedQty: number;
  cabinetCountEntered: number | null;
  unitPrice: number;
  priceSource: string;
  lineTotal: number;
  /** False when the listing has left the catalogue since the line was made. */
  available: boolean;
};

export type DraftDetail = {
  id: string;
  kind: "order" | "quote";
  status: string;
  notes: string | null;
  accountId: string;
  accountName: string;
  storeName: string;
  siteName: string;
  listId: string | null;
  listName: string | null;
  createdByName: string | null;
  submittedByName: string | null;
  submittedAt: Date | null;
  decidedAt: Date | null;
  returnReason: string | null;
  approvalId: string | null;
  lines: DraftLineView[];
  total: number;
  problems: string[];
  canEdit: boolean;
  canSubmit: boolean;
  /** Staff with the approve permission who did not submit this draft. */
  canReview: boolean;
  /** The submitter may take a waiting draft back. */
  canWithdraw: boolean;
};

export async function getReorderDraft(actor: ClinicActor, draftId: string): Promise<DraftDetail> {
  const draft = await loadDraft(actor, draftId);
  const rows = await prisma.reorderDraftLine.findMany({
    where: { reorderDraftId: draft.id },
    orderBy: [{ productName: "asc" }, { id: "asc" }],
    select: {
      id: true,
      productName: true,
      sku: true,
      packDescription: true,
      requestedQty: true,
      cabinetCountEntered: true,
      unitPriceAtDraft: true,
      priceSource: true,
      variant: { select: { product: { select: { deletedAt: true } } } },
    },
  });
  const lines: DraftLineView[] = rows.map((row) => {
    const unitPrice = Number(row.unitPriceAtDraft);
    return {
      id: row.id,
      productName: row.productName,
      sku: row.sku,
      packDescription: row.packDescription,
      requestedQty: row.requestedQty,
      cabinetCountEntered: row.cabinetCountEntered,
      unitPrice,
      priceSource: row.priceSource,
      lineTotal: draftTotal([{ requestedQty: row.requestedQty, unitPrice }]),
      available: row.variant != null && row.variant.product.deletedAt == null,
    };
  });
  const editable = isEditable(draft.status);
  const waiting = draft.status === "submitted";
  return {
    id: draft.id,
    kind: draft.kind,
    status: draft.status,
    notes: draft.notes,
    accountId: draft.clinicAccountId,
    accountName: draft.account.name,
    storeName: draft.account.store.name,
    siteName: draft.site.name,
    listId: draft.supplyListId,
    listName: draft.supplyList?.name ?? null,
    createdByName: draft.createdBy?.name ?? null,
    submittedByName: draft.submittedBy?.name ?? null,
    submittedAt: draft.submittedAt,
    decidedAt: draft.decidedAt,
    returnReason: draft.returnReason,
    approvalId: draft.approvalId,
    lines,
    total: draftTotal(lines),
    problems: editable ? submitProblems(lines) : [],
    canEdit: editable && canEditSite(actor, draft.clinicAccountId, draft.siteId),
    canSubmit: editable && canSubmitFor(actor, draft.clinicAccountId, draft.siteId),
    canReview: waiting && actor.canApprove && draft.submittedById !== actor.userId,
    canWithdraw: waiting && draft.submittedById === actor.userId,
  };
}

// -----------------------------------------------------------------------------
// Making and changing a draft
// -----------------------------------------------------------------------------

export async function createDraftFromList(
  actor: ClinicActor,
  input: { listId: string; kind: unknown },
): Promise<{ id: string }> {
  const kind = input.kind === "quote" ? "quote" : "order";
  const list = await prisma.supplyList.findUnique({
    where: { id: input.listId },
    select: {
      id: true,
      clinicAccountId: true,
      siteId: true,
      site: { select: { active: true } },
      account: { select: { status: true } },
      lines: {
        orderBy: [{ productName: "asc" }, { id: "asc" }],
        select: {
          productId: true,
          variantId: true,
          productName: true,
          sku: true,
          packDescription: true,
          defaultQty: true,
          variant: { select: { price: true, product: { select: { deletedAt: true } } } },
        },
      },
    },
  });
  if (!list) throw new ClinicAccessError();
  assertEditsSite(actor, list.clinicAccountId, list.siteId);
  if (!list.site.active || list.account.status !== "active") {
    throw new ClinicValidationError("That site is not active.");
  }
  if (list.lines.length === 0) {
    throw new ClinicValidationError(
      "Add at least one product to the list before starting a draft.",
    );
  }
  const draft = await prisma.reorderDraft.create({
    data: {
      clinicAccountId: list.clinicAccountId,
      supplyListId: list.id,
      siteId: list.siteId,
      kind,
      status: "draft",
      createdById: actor.userId,
      lines: {
        create: list.lines.map((line) => {
          const live = line.variant != null && line.variant.product.deletedAt == null;
          return {
            productId: live ? line.productId : null,
            variantId: live ? line.variantId : null,
            productName: line.productName,
            sku: line.sku,
            packDescription: line.packDescription,
            requestedQty: line.defaultQty,
            // The storefront's list price. No account price is read anywhere
            // yet (CLN-01 D-3), so every line says so.
            unitPriceAtDraft: live && line.variant ? line.variant.price : 0,
            priceSource: "list_unverified",
          };
        }),
      },
    },
    select: { id: true },
  });
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.draft.created",
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draft.id,
    afterData: {
      clinicAccountId: list.clinicAccountId,
      siteId: list.siteId,
      supplyListId: list.id,
      kind,
      lines: list.lines.length,
      onBehalf: actsOnBehalf(actor, list.clinicAccountId),
    },
  });
  return draft;
}

/** The line with its draft, refused unless the draft can be changed by the actor. */
async function loadEditableDraftLine(actor: ClinicActor, lineId: string) {
  const line = await prisma.reorderDraftLine.findUnique({
    where: { id: lineId },
    select: {
      id: true,
      sku: true,
      requestedQty: true,
      cabinetCountEntered: true,
      reorderDraftId: true,
    },
  });
  if (!line) throw new ClinicAccessError();
  const draft = await loadEditableDraft(actor, line.reorderDraftId);
  return { line, draft };
}

export async function updateDraftLine(
  actor: ClinicActor,
  input: { lineId: string; requestedQty: unknown; cabinetCount: unknown },
): Promise<{ draftId: string }> {
  const { line, draft } = await loadEditableDraftLine(actor, input.lineId);
  const requestedQty = parseQuantity(input.requestedQty);
  if (requestedQty == null) {
    throw new ClinicValidationError(`Enter a whole quantity from 1 to ${MAX_QUANTITY}.`);
  }
  const cabinetCountEntered = parseCabinetCount(input.cabinetCount);
  if (cabinetCountEntered === undefined) {
    throw new ClinicValidationError(
      `Leave the shelf count blank, or enter a whole number up to ${MAX_CABINET_COUNT}.`,
    );
  }
  if (requestedQty !== line.requestedQty || cabinetCountEntered !== line.cabinetCountEntered) {
    await prisma.$transaction(async (tx) => {
      await holdOpenDraft(tx, draft.id);
      await tx.reorderDraftLine.updateMany({
        where: { id: line.id, reorderDraftId: draft.id },
        data: { requestedQty, cabinetCountEntered },
      });
    });
    await writeAudit({
      actorUserId: actor.userId,
      action: "clinic.draft.line_updated",
      entityType: CLINIC_APPROVAL_ENTITY,
      entityId: draft.id,
      beforeData: {
        lineId: line.id,
        sku: line.sku,
        requestedQty: line.requestedQty,
        cabinetCountEntered: line.cabinetCountEntered,
      },
      afterData: {
        requestedQty,
        cabinetCountEntered,
        onBehalf: actsOnBehalf(actor, draft.clinicAccountId),
      },
    });
  }
  return { draftId: draft.id };
}

export async function removeDraftLine(
  actor: ClinicActor,
  input: { lineId: string },
): Promise<{ draftId: string }> {
  const { line, draft } = await loadEditableDraftLine(actor, input.lineId);
  await prisma.$transaction(async (tx) => {
    await holdOpenDraft(tx, draft.id);
    await tx.reorderDraftLine.deleteMany({ where: { id: line.id, reorderDraftId: draft.id } });
  });
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.draft.line_removed",
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draft.id,
    beforeData: { lineId: line.id, sku: line.sku, requestedQty: line.requestedQty },
    afterData: { onBehalf: actsOnBehalf(actor, draft.clinicAccountId) },
  });
  return { draftId: draft.id };
}

export async function setDraftNotes(
  actor: ClinicActor,
  input: { draftId: string; notes: unknown },
): Promise<void> {
  const draft = await loadEditableDraft(actor, input.draftId);
  const notes = cleanNotes(input.notes);
  if (notes === undefined) {
    throw new ClinicValidationError(`Notes can be up to ${MAX_NOTES_CHARS} characters.`);
  }
  const { count } = await prisma.reorderDraft.updateMany({
    where: { id: draft.id, status: { in: [...EDITABLE_STATUSES] } },
    data: { notes },
  });
  if (count === 0) throw new ClinicValidationError(SUBMITTED_MEANWHILE);
  // The audit row records that the notes changed and how long they are, not
  // what they say.
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.draft.notes_updated",
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draft.id,
    afterData: {
      noteChars: notes?.length ?? 0,
      onBehalf: actsOnBehalf(actor, draft.clinicAccountId),
    },
  });
}

export async function cancelDraft(actor: ClinicActor, input: { draftId: string }): Promise<void> {
  const draft = await loadEditableDraft(actor, input.draftId);
  // Conditional on the status read, so a draft submitted meanwhile stays submitted.
  const { count } = await prisma.reorderDraft.updateMany({
    where: { id: draft.id, status: draft.status },
    data: { status: "cancelled" },
  });
  if (count === 0)
    throw new ClinicValidationError("This draft changed while you were looking at it.");
  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.draft.cancelled",
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draft.id,
    beforeData: { status: draft.status },
    afterData: { status: "cancelled", onBehalf: actsOnBehalf(actor, draft.clinicAccountId) },
  });
}

// -----------------------------------------------------------------------------
// Submitting for review
// -----------------------------------------------------------------------------

/**
 * Submits a draft for staff review. Prices are read again from the
 * catalogue so the reviewer sees today's list price, each line is checked,
 * and an Approval row is opened. The decision is made on the Approvals page
 * or on the draft's own page by someone other than the submitter.
 */
export async function submitDraft(
  actor: ClinicActor,
  input: { draftId: string },
): Promise<{ approvalId: string }> {
  const draft = await loadEditableDraft(actor, input.draftId);
  if (!canSubmitFor(actor, draft.clinicAccountId, draft.siteId)) {
    throw new ClinicValidationError(
      "A draft is submitted by the clinic's account admin. Ask them to review and submit it.",
    );
  }
  if (draft.account.status !== "active") {
    throw new ClinicValidationError("This clinic account is not active.");
  }
  if (!draft.site.active) throw new ClinicValidationError("That site is not active.");
  const now = new Date();

  const { approvalId, lines, units, total } = await prisma.$transaction(async (tx) => {
    // Claim the draft first: of two presses, one finds nothing to claim,
    // and a line change in flight has either landed before this or is
    // refused after it. Everything below reads the lines as submitted.
    const { count } = await tx.reorderDraft.updateMany({
      where: { id: draft.id, status: draft.status },
      data: { status: "submitted", submittedById: actor.userId, submittedAt: now },
    });
    if (count === 0) {
      throw new ClinicValidationError("This draft has already been submitted or changed.");
    }
    const rows = await tx.reorderDraftLine.findMany({
      where: { reorderDraftId: draft.id },
      select: {
        id: true,
        sku: true,
        productName: true,
        requestedQty: true,
        unitPriceAtDraft: true,
        variant: { select: { price: true, product: { select: { deletedAt: true } } } },
      },
    });
    const problems = submitProblems(
      rows.map((line) => ({
        sku: line.sku,
        productName: line.productName,
        requestedQty: line.requestedQty,
        available: line.variant != null && line.variant.product.deletedAt == null,
      })),
    );
    // Thrown inside the transaction, so the claim is undone with it.
    if (problems.length > 0) throw new ClinicValidationError(problems.join(" "));

    const priced = rows.map((line) => ({
      id: line.id,
      requestedQty: line.requestedQty,
      // submitProblems has just refused a line without a live variant.
      unitPrice: Number(line.variant!.price),
      changed: Number(line.variant!.price) !== Number(line.unitPriceAtDraft),
    }));
    const unitCount = priced.reduce((sum, line) => sum + line.requestedQty, 0);
    for (const line of priced) {
      if (!line.changed) continue;
      await tx.reorderDraftLine.updateMany({
        where: { id: line.id, reorderDraftId: draft.id },
        data: { unitPriceAtDraft: line.unitPrice, priceSource: "list_unverified" },
      });
    }
    const approval = await tx.approval.create({
      data: {
        approvalType: CLINIC_APPROVAL_TYPE,
        relatedEntityType: CLINIC_APPROVAL_ENTITY,
        relatedEntityId: draft.id,
        requestedById: actor.userId,
        status: "pending",
        requestSummary: `${DRAFT_KIND_LABELS[draft.kind]} draft from ${draft.account.name}, ${draft.site.name}: ${rows.length} line${rows.length === 1 ? "" : "s"}, ${unitCount} unit${unitCount === 1 ? "" : "s"}, at list prices that are not verified account prices. Approving records that the draft has been reviewed. It places no order and changes nothing in a store.`,
      },
      select: { id: true },
    });
    await tx.reorderDraft.update({
      where: { id: draft.id },
      data: { approvalId: approval.id, returnReason: null, decidedById: null, decidedAt: null },
    });
    return {
      approvalId: approval.id,
      lines: rows.length,
      units: unitCount,
      total: draftTotal(priced),
    };
  });

  await writeAudit({
    actorUserId: actor.userId,
    action: "clinic.draft.submitted",
    entityType: CLINIC_APPROVAL_ENTITY,
    entityId: draft.id,
    beforeData: { status: draft.status },
    afterData: {
      status: "submitted",
      approvalId,
      lines,
      units,
      total,
      onBehalf: actsOnBehalf(actor, draft.clinicAccountId),
    },
  });
  return { approvalId };
}
