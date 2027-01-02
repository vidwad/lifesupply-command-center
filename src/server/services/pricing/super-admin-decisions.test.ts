/**
 * Owner decision, January 1, 2027: a Super Admin's pricing run and supplier
 * price update are decided only by a Super Admin, and a Super Admin may
 * approve their own. Behaviour, against a fake database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  runOwner: "vid" as string | null,
  update: { createdById: "vid" as string | null, approvedById: null as string | null },
  approval: {
    id: "ap1",
    approvalType: "supplier_price_send",
    status: "pending",
    relatedEntityType: "SupplierPriceUpdate",
    relatedEntityId: "u1",
    requestedById: "vid" as string | null,
  },
  writes: [] as string[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    // "vid" is the Super Admin.
    userRole: {
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
    },
    priceRecommendation: {
      findUnique: async () => ({
        id: "rec1",
        status: "ready_for_review",
        pricingRunItemId: "item1",
        pricingRunItem: {
          id: "item1",
          sku: "SKU",
          status: "ready",
          blockedReason: null,
          pricingRunId: "run1",
          pricingRun: { createdById: db.runOwner },
        },
      }),
      update: async () => {
        db.writes.push("recommendation");
        return { id: "rec1", status: "approved" };
      },
    },
    pricingRunItem: { update: async () => db.writes.push("item") },
    supplierPriceUpdate: { findUnique: async () => db.update },
    approval: {
      findUnique: async () => db.approval,
      updateMany: async () => {
        db.writes.push("approval");
        return { count: 1 };
      },
      findUniqueOrThrow: async () => ({ ...db.approval, status: "approved", decisionNotes: null }),
    },
  },
}));
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
vi.mock("./approval", () => ({
  canApprove: () => ({ allowed: true }),
  canReject: () => ({ allowed: true }),
  isExpired: () => false,
}));

import { writeAudit } from "@/server/audit";
import { approve, SUPPLIER_UPDATE_APPROVAL_TYPES } from "@/server/services/approvals";

import { approveRecommendation, rejectRecommendation } from "./approvals";
import { ARCHIVE_APPROVAL_TYPE } from "./supplier-listing-archive/approval";
import { SEND_APPROVAL_TYPE } from "./supplier-price-send/approval";
import { CREATE_APPROVAL_TYPE } from "./supplier-product-create/approval";

const ADMIN = ["pricing.view", "pricing.approve_recommendations"];
const SUPER = [...ADMIN, "admin.manage_roles"];

beforeEach(() => {
  db.runOwner = "vid";
  db.update = { createdById: "vid", approvedById: null };
  db.approval = { ...db.approval, requestedById: "vid", approvalType: "supplier_price_send" };
  db.writes = [];
  vi.mocked(writeAudit).mockClear();
});

describe("recommendations in a Super Admin's pricing run", () => {
  it("an Admin can neither approve nor reject them, and nothing is written", async () => {
    await expect(
      approveRecommendation({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        recommendationId: "rec1",
      }),
    ).rejects.toThrow(/only a Super Admin can approve or reject/);
    await expect(
      rejectRecommendation({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        recommendationId: "rec1",
        reason: "Too low for this product",
      }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });

  it("the Super Admin approves their own run's recommendation with no second person", async () => {
    await approveRecommendation({
      actorUserId: "vid",
      actorPermissions: SUPER,
      recommendationId: "rec1",
    });
    expect(db.writes).toEqual(["recommendation", "item"]);
  });

  it("an Admin still decides an Admin's run", async () => {
    db.runOwner = "amy";
    await approveRecommendation({
      actorUserId: "bob",
      actorPermissions: ADMIN,
      recommendationId: "rec1",
    });
    expect(db.writes).toEqual(["recommendation", "item"]);
  });
});

describe("store-write approvals on a Super Admin's price update", () => {
  it("the types named here are the pricing modules' own", () => {
    expect([...SUPPLIER_UPDATE_APPROVAL_TYPES].sort()).toEqual(
      [SEND_APPROVAL_TYPE, ARCHIVE_APPROVAL_TYPE, CREATE_APPROVAL_TYPE].sort(),
    );
  });

  it("an Admin holding the approval permission cannot decide one", async () => {
    for (const approvalType of SUPPLIER_UPDATE_APPROVAL_TYPES) {
      db.approval = { ...db.approval, approvalType };
      await expect(
        approve({ approvalId: "ap1", decisionNotes: "", actor: { id: "amy", permissions: ADMIN } }),
      ).rejects.toThrow(/only a Super Admin can decide it/);
    }
    // Nor when the Super Admin only approved the update, or only asked.
    db.approval = { ...db.approval, approvalType: "supplier_price_send", requestedById: "amy" };
    db.update = { createdById: "amy", approvedById: "vid" };
    await expect(
      approve({ approvalId: "ap1", decisionNotes: "", actor: { id: "bob", permissions: ADMIN } }),
    ).rejects.toThrow(/only a Super Admin/);
    db.update = { createdById: "amy", approvedById: "amy" };
    db.approval = { ...db.approval, requestedById: "vid" };
    await expect(
      approve({ approvalId: "ap1", decisionNotes: "", actor: { id: "bob", permissions: ADMIN } }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });

  it("the Super Admin approves their own request", async () => {
    await approve({
      approvalId: "ap1",
      decisionNotes: "",
      actor: { id: "vid", permissions: SUPER },
    });
    expect(db.writes).toEqual(["approval"]);
  });

  it("an Admin still decides one where no Super Admin took part", async () => {
    db.update = { createdById: "amy", approvedById: "amy" };
    db.approval = { ...db.approval, requestedById: "amy" };
    await approve({
      approvalId: "ap1",
      decisionNotes: "",
      actor: { id: "bob", permissions: ADMIN },
    });
    expect(db.writes).toEqual(["approval"]);
  });
});

describe("refusals are audited", () => {
  it("a refused recommendation decision and a refused approval each leave a row", async () => {
    await expect(
      approveRecommendation({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        recommendationId: "rec1",
      }),
    ).rejects.toThrow();
    await expect(
      approve({ approvalId: "ap1", decisionNotes: "", actor: { id: "amy", permissions: ADMIN } }),
    ).rejects.toThrow();
    const rows = vi.mocked(writeAudit).mock.calls.map(([row]) => row);
    expect(rows).toEqual([
      expect.objectContaining({
        action: "pricing.recommendation_approval_refused",
        afterData: expect.objectContaining({ refusedBecause: "super_admin_work" }),
      }),
      expect.objectContaining({
        action: "approval.decision_refused",
        afterData: expect.objectContaining({ refusedBecause: "super_admin_work" }),
      }),
    ]);
  });
});
