import { revalidatePath } from "next/cache";

import type { ApprovalStatus, Prisma } from "@prisma/client";

import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { PERMISSIONS, type PermissionKey } from "@/lib/permissions";
import { mayChangeWorkOf } from "@/server/services/super-admin";

import {
  assertMayDecideClinicDraft,
  settleClinicDraftApproval,
  CLINIC_APPROVAL_ENTITY,
  CLINIC_APPROVAL_TYPE,
} from "@/server/services/clinic/draft-decision";

/**
 * The approval types that authorise a store write on a supplier price update
 * (services/pricing/supplier-*\/approval.ts; a test ties the two lists).
 */
export const SUPPLIER_UPDATE_APPROVAL_TYPES: ReadonlySet<string> = new Set([
  "supplier_price_send",
  "supplier_listing_archive",
  "supplier_product_create",
]);

// -----------------------------------------------------------------------------
// Approval types → required permission to approve/reject
// -----------------------------------------------------------------------------

const APPROVE_PERMISSION_BY_TYPE: Record<string, PermissionKey | null> = {
  campaign: PERMISSIONS.MARKETING_APPROVE_CAMPAIGN,
  financial_summary: PERMISSIONS.FINANCIALS_APPROVE,
  report: PERMISSIONS.REPORTS_APPROVE,
  supplier_order: PERMISSIONS.SUPPLIERS_APPROVE_ORDER_AUTOMATION,
  external_update: PERMISSIONS.ORDERS_APPROVE_EXTERNAL_UPDATE,
  // Sending a supplier price update's prices to a store (docs/46 §5.1).
  supplier_price_send: PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS,
  supplier_listing_archive: PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS,
  supplier_product_create: PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS,
  investor_material: PERMISSIONS.INVESTORS_APPROVE_MATERIALS,
  forecast: PERMISSIONS.FINANCIALS_APPROVE,
  // Staff review of a clinic's reorder or quote draft (CLN-02). The
  // submitter can never decide their own: see decide().
  [CLINIC_APPROVAL_TYPE]: PERMISSIONS.CLINIC_APPROVE_DRAFTS,
};

export const APPROVAL_TYPE_LABEL: Record<string, string> = {
  campaign: "Marketing campaign",
  financial_summary: "Financial summary",
  report: "Report",
  supplier_order: "Supplier order",
  external_update: "External update",
  supplier_price_send: "Supplier prices to a store",
  supplier_listing_archive: "Hide a supplier's off-list listings",
  supplier_product_create: "Create a supplier's new products",
  investor_material: "Investor material",
  forecast: "Forecast scenario",
  [CLINIC_APPROVAL_TYPE]: "Clinic reorder draft",
};

export function approvePermissionFor(type: string): PermissionKey | null {
  return APPROVE_PERMISSION_BY_TYPE[type] ?? null;
}

export function canUserApprove(
  user: { permissions: string[] } | null | undefined,
  type: string,
): boolean {
  if (!user) return false;
  const required = approvePermissionFor(type);
  if (!required) return false;
  return user.permissions.includes(required);
}

/**
 * A clinic draft's approval names a clinic account and site, and clinic
 * accounts are tenants. Outside the staff who work every account
 * (`clinic.view`), only the person who asked for it sees it. Every other
 * approval type is visible to any signed-in user, as before.
 */
export function approvalVisibleTo(
  viewer: { id: string; permissions: string[] },
  approval: { approvalType: string; requestedById: string | null },
): boolean {
  if (approval.approvalType !== CLINIC_APPROVAL_TYPE) return true;
  return (
    viewer.permissions.includes(PERMISSIONS.CLINIC_VIEW) || approval.requestedById === viewer.id
  );
}

/**
 * The same rule as a filter, for every query that lists or counts
 * approvals. With no viewer named, every clinic draft is left out.
 */
export function approvalsVisibleWhere(
  viewerId: string | undefined,
  viewerPermissions: string[] | undefined,
): Prisma.ApprovalWhereInput {
  if (viewerPermissions?.includes(PERMISSIONS.CLINIC_VIEW)) return {};
  return {
    NOT: { approvalType: CLINIC_APPROVAL_TYPE, requestedById: { not: viewerId ?? "" } },
  };
}

// -----------------------------------------------------------------------------
// Resolve a friendly label + href for the related entity
// -----------------------------------------------------------------------------

async function resolveRelatedEntity(
  entityType: string | null,
  entityId: string | null,
  approvalType?: string | null,
): Promise<{ label: string | null; href: string | null }> {
  if (!entityType || !entityId) return { label: null, href: null };

  switch (entityType) {
    case "Campaign": {
      const campaign = await prisma.campaign.findUnique({
        where: { id: entityId },
        select: { name: true },
      });
      return { label: campaign?.name ?? null, href: "/marketing" };
    }
    case "FinancialPeriod": {
      const period = await prisma.financialPeriod.findUnique({
        where: { id: entityId },
        select: { name: true },
      });
      return {
        label: period ? `Financial close — ${period.name}` : null,
        href: period ? `/financials?period=${entityId}` : null,
      };
    }
    case "Order": {
      const order = await prisma.order.findUnique({
        where: { id: entityId },
        select: { orderNumber: true },
      });
      return {
        label: order ? `Order ${order.orderNumber}` : null,
        href: `/orders/${entityId}`,
      };
    }
    case "Report": {
      const report = await prisma.report.findUnique({
        where: { id: entityId },
        select: { title: true },
      });
      return { label: report?.title ?? null, href: `/reports/${entityId}` };
    }
    case "SupplierPriceUpdate": {
      const update = await prisma.supplierPriceUpdate.findUnique({
        where: { id: entityId },
        select: { fileName: true, store: { select: { name: true } } },
      });
      // Three decisions hang on one update: sending its prices, hiding its
      // off-list listings, and creating its new products. Each is named
      // and linked as what it is.
      if (approvalType === "supplier_product_create") {
        return {
          label: update ? `Create new products on ${update.store.name}: ${update.fileName}` : null,
          href: `/products/pricing/supplier-new-products/${entityId}`,
        };
      }
      if (approvalType === "supplier_listing_archive") {
        return {
          label: update
            ? `Hide off-list listings on ${update.store.name}: ${update.fileName}`
            : null,
          href: `/products/pricing/supplier-archives/${entityId}`,
        };
      }
      return {
        label: update ? `Prices to ${update.store.name}: ${update.fileName}` : null,
        href: `/products/pricing/supplier-sends/${entityId}`,
      };
    }
    case CLINIC_APPROVAL_ENTITY: {
      const draft = await prisma.reorderDraft.findUnique({
        where: { id: entityId },
        select: {
          kind: true,
          account: { select: { name: true } },
          site: { select: { name: true } },
        },
      });
      return {
        label: draft
          ? `${draft.kind === "quote" ? "Quote request" : "Reorder draft"}: ${draft.account.name}, ${draft.site.name}`
          : null,
        href: draft ? `/clinic/drafts/${entityId}` : null,
      };
    }
    case "ForecastScenario": {
      const scenario = await prisma.forecastScenario.findUnique({
        where: { id: entityId },
        select: { name: true, version: true },
      });
      return {
        label: scenario ? `Forecast: ${scenario.name} v${scenario.version}` : null,
        href: `/financials/forecasting/${entityId}`,
      };
    }
    default:
      return { label: null, href: null };
  }
}

// -----------------------------------------------------------------------------
// Listing
// -----------------------------------------------------------------------------

export type ApprovalView =
  | "pending"
  | "my_requests"
  | "approved"
  | "rejected"
  | "withdrawn"
  | "all";

const STATUS_BY_VIEW: Record<ApprovalView, ApprovalStatus[] | undefined> = {
  pending: ["pending"],
  my_requests: undefined,
  approved: ["approved"],
  rejected: ["rejected"],
  withdrawn: ["withdrawn"],
  all: undefined,
};

export type ListApprovalsFilters = {
  view?: ApprovalView;
  currentUserId?: string;
  /** The viewer's permissions. Without `clinic.view`, clinic drafts other than the viewer's own are left out. */
  viewerPermissions?: string[];
};

export async function listApprovals(filters: ListApprovalsFilters = {}) {
  const view = filters.view ?? "pending";
  const where: Prisma.ApprovalWhereInput = {};

  const statuses = STATUS_BY_VIEW[view];
  if (statuses) where.status = { in: statuses };
  if (view === "my_requests") {
    where.requestedById = filters.currentUserId;
  }
  Object.assign(where, approvalsVisibleWhere(filters.currentUserId, filters.viewerPermissions));

  const records = await prisma.approval.findMany({
    where,
    orderBy: [{ status: "asc" }, { requestedAt: "desc" }],
    take: 100,
    include: {
      requestedBy: { select: { id: true, name: true, email: true } },
      approver: { select: { id: true, name: true, email: true } },
    },
  });

  const enriched = await Promise.all(
    records.map(async (r) => {
      const related = await resolveRelatedEntity(
        r.relatedEntityType,
        r.relatedEntityId,
        r.approvalType,
      );
      return {
        id: r.id,
        approvalType: r.approvalType,
        status: r.status,
        requestSummary: r.requestSummary,
        decisionNotes: r.decisionNotes,
        requestedAt: r.requestedAt.toISOString(),
        decidedAt: r.decidedAt?.toISOString() ?? null,
        requestedBy: r.requestedBy,
        approver: r.approver,
        relatedEntityType: r.relatedEntityType,
        relatedEntityId: r.relatedEntityId,
        relatedEntityLabel: related.label,
        relatedEntityHref: related.href,
      };
    }),
  );

  return enriched;
}

export type ApprovalListRow = Awaited<ReturnType<typeof listApprovals>>[number];

export async function getApprovalById(id: string) {
  const record = await prisma.approval.findUnique({
    where: { id },
    include: {
      requestedBy: { select: { id: true, name: true, email: true } },
      approver: { select: { id: true, name: true, email: true } },
    },
  });
  if (!record) return null;
  const related = await resolveRelatedEntity(
    record.relatedEntityType,
    record.relatedEntityId,
    record.approvalType,
  );
  return {
    ...record,
    relatedEntityLabel: related.label,
    relatedEntityHref: related.href,
  };
}

export type ApprovalDetail = NonNullable<Awaited<ReturnType<typeof getApprovalById>>>;

// -----------------------------------------------------------------------------
// Counts (tab badges)
// -----------------------------------------------------------------------------

export async function getApprovalCounts(currentUserId: string, viewerPermissions?: string[]) {
  // The badges count what the list would show.
  const visible = approvalsVisibleWhere(currentUserId, viewerPermissions);
  const [pending, mine, approved, rejected] = await Promise.all([
    prisma.approval.count({ where: { status: "pending", ...visible } }),
    prisma.approval.count({ where: { requestedById: currentUserId } }),
    prisma.approval.count({ where: { status: "approved", ...visible } }),
    prisma.approval.count({ where: { status: "rejected", ...visible } }),
  ]);
  return { pending, mine, approved, rejected };
}

// -----------------------------------------------------------------------------
// Mutations
// -----------------------------------------------------------------------------

export class ApprovalPermissionError extends Error {
  constructor(
    public readonly approvalType: string,
    message = `You do not have permission to decide on a ${approvalType} approval.`,
  ) {
    super(message);
    this.name = "ApprovalPermissionError";
  }
}

/**
 * Settles an approval only if it is still waiting. The status was read a
 * moment ago, and a decision and a withdrawal can arrive together: written
 * without this condition, the later one would overwrite the earlier, and an
 * approval that had been withdrawn could end up approved.
 */
async function settlePending(
  approvalId: string,
  data: {
    status: "approved" | "rejected" | "withdrawn";
    decidedAt: Date;
    decisionNotes?: string | null;
    approverId?: string;
  },
) {
  const settled = await prisma.approval.updateMany({
    where: { id: approvalId, status: "pending" },
    data,
  });
  if (settled.count !== 1) {
    throw new Error("This approval was settled a moment ago and cannot be changed.");
  }
  return prisma.approval.findUniqueOrThrow({ where: { id: approvalId } });
}

async function decide(args: {
  approvalId: string;
  decision: "approved" | "rejected";
  decisionNotes: string;
  actor: { id: string; permissions: string[] };
}) {
  const before = await prisma.approval.findUnique({
    where: { id: args.approvalId },
    select: {
      id: true,
      approvalType: true,
      status: true,
      relatedEntityType: true,
      relatedEntityId: true,
      requestedById: true,
    },
  });
  if (!before) throw new Error("Approval not found.");
  if (before.status !== "pending") {
    throw new Error(`Approval is already ${before.status} and cannot be changed.`);
  }
  if (!canUserApprove(args.actor, before.approvalType)) {
    throw new ApprovalPermissionError(before.approvalType);
  }
  // A store write on a Super Admin's price update (sending its prices,
  // hiding listings, creating products) is approved only by a Super Admin,
  // who may approve their own (owner decision, January 1, 2027).
  if (
    SUPPLIER_UPDATE_APPROVAL_TYPES.has(before.approvalType) &&
    before.relatedEntityType === "SupplierPriceUpdate" &&
    before.relatedEntityId
  ) {
    const update = await prisma.supplierPriceUpdate.findUnique({
      where: { id: before.relatedEntityId },
      select: { createdById: true, approvedById: true },
    });
    if (
      !(await mayChangeWorkOf(args.actor.permissions, [
        update?.createdById,
        update?.approvedById,
        before.requestedById,
      ]))
    ) {
      await writeAudit({
        actorUserId: args.actor.id,
        action: "approval.decision_refused",
        entityType: "Approval",
        entityId: before.id,
        afterData: {
          approvalType: before.approvalType,
          intent: args.decision,
          refusedBecause: "super_admin_work",
        },
      });
      throw new ApprovalPermissionError(
        before.approvalType,
        "A Super Admin created, approved or asked for this, so only a Super Admin can decide it.",
      );
    }
  }
  // A clinic draft is reviewed by a second person, and only while it waits.
  if (before.approvalType === CLINIC_APPROVAL_TYPE) {
    await assertMayDecideClinicDraft({
      approvalId: before.id,
      draftId: before.relatedEntityId,
      requestedById: before.requestedById,
      actorUserId: args.actor.id,
      actorPermissions: args.actor.permissions,
    });
  }

  // Per docs/13 §10 a rejection must capture a reason so it remains
  // explainable in audit. Approvals may proceed without notes.
  const trimmedNotes = args.decisionNotes.trim();
  if (args.decision === "rejected" && !trimmedNotes) {
    throw new Error("A rejection reason is required.");
  }

  const isClinicDraft = before.approvalType === CLINIC_APPROVAL_TYPE;
  // A clinic draft follows its approval, so the two are settled together
  // or not at all: approved is a reviewed request, rejected goes back to the
  // clinic with the reason. Neither places an order or reaches a store.
  if (isClinicDraft) {
    await settleClinicDraftApproval({
      approvalId: before.id,
      draftId: before.relatedEntityId,
      outcome: args.decision,
      actorUserId: args.actor.id,
      notes: trimmedNotes || null,
    });
    revalidatePath("/clinic");
    revalidatePath(`/clinic/drafts/${before.relatedEntityId}`);
  }
  const updated = isClinicDraft
    ? await prisma.approval.findUniqueOrThrow({ where: { id: args.approvalId } })
    : await settlePending(args.approvalId, {
        status: args.decision,
        decisionNotes: trimmedNotes || null,
        approverId: args.actor.id,
        decidedAt: new Date(),
      });

  // Side-effects on linked entities: when a financial-summary approval is
  // approved, mark the corresponding FinancialSummary rows as approved too.
  if (
    args.decision === "approved" &&
    before.approvalType === "financial_summary" &&
    before.relatedEntityType === "FinancialPeriod" &&
    before.relatedEntityId
  ) {
    await prisma.financialSummary.updateMany({
      where: { financialPeriodId: before.relatedEntityId },
      data: { approvalStatus: "approved" },
    });
    await prisma.financialPeriod.update({
      where: { id: before.relatedEntityId },
      data: { status: "approved" },
    });
  }

  // Side-effect: when a campaign approval is decided, transition the
  // Campaign row. Approval moves to "scheduled" (the export step picks it
  // up); rejection moves it back to "draft" for revision. Per CLAUDE.md §13
  // we deliberately stop short of "sent" — the actual Mailchimp export is
  // a separate, feature-flag-gated action even after approval.
  if (
    before.approvalType === "campaign" &&
    before.relatedEntityType === "Campaign" &&
    before.relatedEntityId
  ) {
    if (args.decision === "approved") {
      await prisma.campaign.update({
        where: { id: before.relatedEntityId },
        data: {
          status: "scheduled",
          approvedById: args.actor.id,
          approvedAt: new Date(),
        },
      });
    } else {
      await prisma.campaign.update({
        where: { id: before.relatedEntityId },
        data: { status: "draft" },
      });
    }
  }

  // Side-effect: when an investor-material approval is decided, transition
  // the InvestorUpdate row. Approval moves to "approved"; rejection moves
  // it back to "draft". Releasing the update is a separate action that
  // requires the investor.distribution FeatureFlag — we never auto-release.
  if (
    before.approvalType === "investor_material" &&
    before.relatedEntityType === "InvestorUpdate" &&
    before.relatedEntityId
  ) {
    if (args.decision === "approved") {
      await prisma.investorUpdate.update({
        where: { id: before.relatedEntityId },
        data: {
          status: "approved",
          approvedById: args.actor.id,
          approvedAt: new Date(),
        },
      });
    } else {
      await prisma.investorUpdate.update({
        where: { id: before.relatedEntityId },
        data: { status: "draft" },
      });
    }
  }

  // Side-effect: when a report approval is approved or rejected, transition
  // the Report row. Approval moves it to "approved"; rejection moves it
  // back to "draft" so the prepared can revise and re-request.
  if (
    before.approvalType === "report" &&
    before.relatedEntityType === "Report" &&
    before.relatedEntityId
  ) {
    if (args.decision === "approved") {
      await prisma.report.update({
        where: { id: before.relatedEntityId },
        data: {
          status: "approved",
          approvedById: args.actor.id,
          approvedAt: new Date(),
        },
      });
    } else {
      await prisma.report.update({
        where: { id: before.relatedEntityId },
        data: { status: "draft" },
      });
    }
  }

  // Side-effect: forecast-scenario approvals transition the scenario.
  // Approval marks it usable for external material; rejection returns it to
  // draft. Forecasts never touch actuals either way.
  if (
    before.approvalType === "forecast" &&
    before.relatedEntityType === "ForecastScenario" &&
    before.relatedEntityId
  ) {
    if (args.decision === "approved") {
      await prisma.forecastScenario.update({
        where: { id: before.relatedEntityId },
        data: {
          status: "approved",
          approvedById: args.actor.id,
          approvedAt: new Date(),
        },
      });
    } else {
      await prisma.forecastScenario.update({
        where: { id: before.relatedEntityId },
        data: { status: "draft" },
      });
    }
    revalidatePath(`/financials/forecasting/${before.relatedEntityId}`);
  }

  await writeAudit({
    actorUserId: args.actor.id,
    action: args.decision === "approved" ? "approval.approved" : "approval.rejected",
    entityType: "Approval",
    entityId: updated.id,
    beforeData: { status: before.status },
    afterData: {
      status: updated.status,
      approvalType: before.approvalType,
      // What a reviewer typed to a clinic stays on the approval and the
      // draft; the audit log records only that a reason was given.
      ...(isClinicDraft
        ? { decisionNoteChars: updated.decisionNotes?.length ?? 0 }
        : { decisionNotes: updated.decisionNotes }),
    },
  });

  revalidatePath("/approvals");
  revalidatePath(`/approvals/${updated.id}`);
  if (before.relatedEntityType === "FinancialPeriod") revalidatePath("/financials");
  if (before.relatedEntityType === "Campaign" && before.relatedEntityId) {
    revalidatePath("/marketing");
    revalidatePath("/marketing/reactivation");
    revalidatePath(`/marketing/campaigns/${before.relatedEntityId}`);
  }
  if (before.relatedEntityType === "Report" && before.relatedEntityId) {
    revalidatePath("/reports");
    revalidatePath(`/reports/${before.relatedEntityId}`);
  }
  if (before.relatedEntityType === "SupplierPriceUpdate" && before.relatedEntityId) {
    revalidatePath(`/products/pricing/supplier-sends/${before.relatedEntityId}`);
    revalidatePath(`/products/pricing/supplier-archives/${before.relatedEntityId}`);
    revalidatePath(`/products/pricing/supplier-new-products/${before.relatedEntityId}`);
  }
  if (before.relatedEntityType === "InvestorUpdate" && before.relatedEntityId) {
    revalidatePath("/investors/updates");
    revalidatePath(`/investors/updates/${before.relatedEntityId}`);
  }
  return updated;
}

export async function approve(args: {
  approvalId: string;
  decisionNotes: string;
  actor: { id: string; permissions: string[] };
}) {
  return decide({ ...args, decision: "approved" });
}

export async function reject(args: {
  approvalId: string;
  decisionNotes: string;
  actor: { id: string; permissions: string[] };
}) {
  return decide({ ...args, decision: "rejected" });
}

export async function withdraw(args: { approvalId: string; actorUserId: string }) {
  const before = await prisma.approval.findUnique({
    where: { id: args.approvalId },
    select: {
      id: true,
      requestedById: true,
      status: true,
      approvalType: true,
      relatedEntityId: true,
    },
  });
  if (!before) throw new Error("Approval not found.");
  if (before.status !== "pending") {
    throw new Error(`Approval is ${before.status} and cannot be withdrawn.`);
  }
  if (before.requestedById !== args.actorUserId) {
    throw new Error("Only the original requester can withdraw an approval.");
  }

  const isClinicDraft = before.approvalType === CLINIC_APPROVAL_TYPE;
  // A withdrawn clinic draft is an open draft again: both rows or neither.
  if (isClinicDraft) {
    await settleClinicDraftApproval({
      approvalId: before.id,
      draftId: before.relatedEntityId,
      outcome: "withdrawn",
      actorUserId: args.actorUserId,
      notes: null,
    });
    revalidatePath("/clinic");
    revalidatePath(`/clinic/drafts/${before.relatedEntityId}`);
  }
  const updated = isClinicDraft
    ? await prisma.approval.findUniqueOrThrow({ where: { id: args.approvalId } })
    : await settlePending(args.approvalId, { status: "withdrawn", decidedAt: new Date() });

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "approval.withdrawn",
    entityType: "Approval",
    entityId: updated.id,
    beforeData: { status: before.status },
    afterData: { status: updated.status, approvalType: before.approvalType },
  });

  revalidatePath("/approvals");
  revalidatePath(`/approvals/${updated.id}`);
  return updated;
}
