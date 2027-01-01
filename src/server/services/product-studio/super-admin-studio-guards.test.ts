/**
 * Review, revise and research cannot undo what a Super Admin chose by hand;
 * what an unattended run chose is the run's work (owner decisions,
 * 2026-12-31). Behaviour, against a fake database that applies the queries.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const RUN_FROM = new Date("2026-12-31T20:04:00Z");
const RUN_TO = new Date("2026-12-31T20:10:00Z");
const IN_RUN = new Date("2026-12-31T20:08:00Z");
const BY_HAND = new Date("2026-12-31T21:30:00Z");

const db = vi.hoisted(() => ({
  draft: {
    id: "d2",
    projectId: "p",
    kind: "generated",
    compositionSlot: 2,
    revision: 1,
    status: "approved",
    uploadApprovedAt: null as Date | null,
    uploadApprovedById: null as string | null,
  },
  project: {
    id: "p",
    status: "approved",
    autopilotRunId: null as string | null,
    mainImageAssetId: null as string | null,
    mainImageChosenById: null as string | null,
    mainImageChosenAt: null as Date | null,
    descriptionUploadApprovedAt: null as Date | null,
    descriptionUploadApprovedById: null as string | null,
  },
  runs: [] as { createdById: string; createdAt: Date; completedAt: Date | null }[],
  writes: [] as string[],
}));

vi.mock("@/server/db/client", () => {
  const projectView = () => ({
    autopilotRunId: db.project.autopilotRunId,
    mainImageAssetId: db.project.mainImageAssetId,
    mainImageChosenById: db.project.mainImageChosenById,
    mainImageChosenAt: db.project.mainImageChosenAt,
  });
  const prisma = {
    userRole: {
      // "vid" is the Super Admin.
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
    },
    productStudioRunItem: {
      findMany: async ({ where }: { where: { projectId: string } }) =>
        where.projectId === "p"
          ? db.runs
              .filter((run) => run.completedAt != null)
              .map((run) => ({
                startedAt: run.createdAt,
                completedAt: run.completedAt,
                run: { createdById: run.createdById },
              }))
          : [],
    },
    productStudioRun: { findUnique: async () => null },
    productStudioAsset: {
      findUniqueOrThrow: async () => ({ ...db.draft, project: projectView() }),
      findFirst: async ({ select }: { select?: { project?: unknown } }) =>
        select?.project ? { ...db.draft, project: projectView() } : { id: db.draft.id },
      findMany: async () => [],
      count: async () => 1,
      update: async ({ data }: { data: { status: string } }) => {
        db.writes.push("asset:" + data.status);
        db.draft.status = data.status;
      },
    },
    productStudioComposition: {
      findUnique: async () => ({
        id: "c2",
        projectId: "p",
        slot: 2,
        status: "generated",
        updatedAt: new Date(0),
        project: { autopilotRunId: null },
      }),
      count: async () => 0,
      updateMany: async () => {
        db.writes.push("composition");
        return { count: 1 };
      },
    },
    productStudioProject: {
      findUniqueOrThrow: async () => ({ ...db.project, _count: { assets: 0 } }),
      update: async () => {
        db.writes.push("project");
      },
      updateMany: async () => ({ count: 1 }),
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({
  inngest: { send: async () => db.writes.push("queued") },
}));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

import {
  draftChoiceMarks,
  queueProductStudioGeneration,
  queueProductStudioResearch,
  reviewProductStudioAsset,
} from "./index";

const ADMIN = ["products.update", "ai.use", "products.approve_bigcommerce_update"];
const SUPER = [...ADMIN, "admin.manage_roles"];

beforeEach(() => {
  db.draft = {
    id: "d2",
    projectId: "p",
    kind: "generated",
    compositionSlot: 2,
    revision: 1,
    status: "approved",
    uploadApprovedAt: null,
    uploadApprovedById: null,
  };
  db.project = {
    id: "p",
    status: "approved",
    autopilotRunId: null,
    mainImageAssetId: null,
    mainImageChosenById: null,
    mainImageChosenAt: null,
    descriptionUploadApprovedAt: null,
    descriptionUploadApprovedById: null,
  };
  db.runs = [];
  db.writes = [];
});

const reject = (actorPermissions: readonly string[]) =>
  reviewProductStudioAsset({
    assetId: "d2",
    actorUserId: "someone",
    actorPermissions,
    decision: "rejected",
  });

describe("rejecting a draft", () => {
  it("an Admin cannot reject a draft a Super Admin marked by hand; nothing is written", async () => {
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await expect(reject(ADMIN)).rejects.toThrow(/only a Super Admin can reject it/);
    expect(db.writes).toEqual([]);
  });

  it("nor the draft a Super Admin chose as the main image by hand", async () => {
    db.project.mainImageAssetId = "d2";
    db.project.mainImageChosenById = "vid";
    db.project.mainImageChosenAt = BY_HAND;
    await expect(reject(ADMIN)).rejects.toThrow(/only a Super Admin/);
  });

  it("but may reject what an unattended run marked, whoever started it", async () => {
    db.runs = [{ createdById: "vid", createdAt: RUN_FROM, completedAt: RUN_TO }];
    db.draft.uploadApprovedAt = IN_RUN;
    db.draft.uploadApprovedById = "vid";
    await reject(ADMIN);
    expect(db.writes).toContain("asset:rejected");
  });

  it("a Super Admin's mark made after the run is still protected", async () => {
    db.runs = [{ createdById: "vid", createdAt: RUN_FROM, completedAt: RUN_TO }];
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await expect(reject(ADMIN)).rejects.toThrow(/only a Super Admin/);
  });

  it("a Super Admin may reject it; anyone may reject a draft no Super Admin chose", async () => {
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await reject(SUPER);
    expect(db.writes).toContain("asset:rejected");
    db.writes = [];
    db.draft.status = "approved";
    db.draft.uploadApprovedById = "another-admin";
    await reject(ADMIN);
    expect(db.writes).toContain("asset:rejected");
  });

  it("approving is not guarded: it undoes nothing", async () => {
    db.draft.status = "needs_review";
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await reviewProductStudioAsset({
      assetId: "d2",
      actorUserId: "someone",
      actorPermissions: ADMIN,
      decision: "approved",
    });
    expect(db.writes).toContain("asset:approved");
  });
});

describe("revising an approved draft", () => {
  const revise = (actorPermissions: readonly string[]) =>
    queueProductStudioGeneration({
      projectId: "p",
      slot: 2,
      actorUserId: "someone",
      revise: true,
      actorPermissions,
    });

  it("is refused to an Admin when a Super Admin marked it by hand, and nothing is queued", async () => {
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await expect(revise(ADMIN)).rejects.toThrow(/only a Super Admin can revise it/);
    expect(db.writes).toEqual([]);
  });

  it("is allowed to a Super Admin, and to an Admin when no Super Admin chose it", async () => {
    db.draft.uploadApprovedAt = BY_HAND;
    db.draft.uploadApprovedById = "vid";
    await revise(SUPER);
    expect(db.writes).toContain("queued");
    db.writes = [];
    db.draft.uploadApprovedAt = null;
    db.draft.uploadApprovedById = null;
    await revise(ADMIN);
    expect(db.writes).toContain("queued");
  });
});

describe("researching again", () => {
  it("is refused to an Admin while a Super Admin's description mark stands", async () => {
    db.project.status = "draft";
    db.project.descriptionUploadApprovedAt = BY_HAND;
    db.project.descriptionUploadApprovedById = "vid";
    await expect(
      queueProductStudioResearch({
        projectId: "p",
        actorUserId: "someone",
        actorPermissions: ADMIN,
      }),
    ).rejects.toThrow(/only a Super Admin can research it again/);
    expect(db.writes).toEqual([]);
  });

  it("is allowed when the mark was the run's", async () => {
    db.project.status = "draft";
    db.runs = [{ createdById: "vid", createdAt: RUN_FROM, completedAt: RUN_TO }];
    db.project.descriptionUploadApprovedAt = IN_RUN;
    db.project.descriptionUploadApprovedById = "vid";
    await queueProductStudioResearch({
      projectId: "p",
      actorUserId: "someone",
      actorPermissions: ADMIN,
    });
    expect(db.writes).toContain("queued");
  });
});

describe("draftChoiceMarks", () => {
  it("is the draft's upload mark, and the main-image choice when it is the main image", () => {
    const project = {
      mainImageAssetId: "d2",
      mainImageChosenById: "vid",
      mainImageChosenAt: BY_HAND,
    };
    expect(
      draftChoiceMarks({ id: "d2", uploadApprovedAt: IN_RUN, uploadApprovedById: "a" }, project),
    ).toEqual([
      { userId: "a", at: IN_RUN },
      { userId: "vid", at: BY_HAND },
    ]);
    expect(
      draftChoiceMarks({ id: "d9", uploadApprovedAt: null, uploadApprovedById: null }, project),
    ).toEqual([]);
  });
});
