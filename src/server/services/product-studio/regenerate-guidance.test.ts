/**
 * Regenerating an image with guidance (2026-12-29). On a live project the
 * owner rejected the previous draft while a guided revision was generating;
 * that reset the image's status, freed the one-at-a-time lock, and a second
 * guided request was accepted and then dropped without a word by the worker.
 * These tests replay that sequence and pin each refusal that now stops it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Asset = {
  id: string;
  projectId: string;
  kind: string;
  compositionSlot: number;
  revision: number;
  status: string;
};

const db = vi.hoisted(() => ({
  composition: { id: "c3", projectId: "p", slot: 3, status: "generated", updatedAt: new Date() },
  failSend: false,
  project: { id: "p", status: "needs_review", autopilotRunId: null as string | null },
  assets: [] as Asset[],
  sent: [] as unknown[],
  audits: [] as { action: string; afterData?: unknown }[],
}));

function latestFor(where: { compositionSlot?: number }) {
  return (
    db.assets
      .filter(
        (a) =>
          a.kind === "generated" &&
          (where.compositionSlot == null || a.compositionSlot === where.compositionSlot),
      )
      .sort((a, b) => b.revision - a.revision)[0] ?? null
  );
}

vi.mock("@/server/db/client", () => {
  // Evaluates the composition where clauses the service writes.
  type W = {
    id?: string;
    status?: { in?: string[]; notIn?: string[] } | string;
    updatedAt?: { gte?: Date; lt?: Date };
    OR?: W[];
  };
  const matches = (w: W): boolean => {
    const c = db.composition;
    if (w.id && w.id !== c.id) return false;
    if (typeof w.status === "string" && w.status !== c.status) return false;
    if (typeof w.status === "object") {
      if (w.status.in && !w.status.in.includes(c.status)) return false;
      if (w.status.notIn && w.status.notIn.includes(c.status)) return false;
    }
    if (w.updatedAt?.gte && c.updatedAt < w.updatedAt.gte) return false;
    if (w.updatedAt?.lt && !(c.updatedAt < w.updatedAt.lt)) return false;
    if (w.OR && !w.OR.some(matches)) return false;
    return true;
  };
  const compositionApi = {
    findUnique: async () => ({
      ...db.composition,
      project: { autopilotRunId: db.project.autopilotRunId },
    }),
    count: async ({ where }: { where: W }) => (matches(where) ? 1 : 0),
    update: async ({ data }: { data: { status: string } }) => {
      db.composition.status = data.status;
      db.composition.updatedAt = new Date();
    },
    updateMany: async ({ where, data }: { where: W; data: { status: string } }) => {
      const ok = matches(where);
      if (ok) {
        db.composition.status = data.status;
        db.composition.updatedAt = new Date();
      }
      return { count: ok ? 1 : 0 };
    },
  };
  const projectApi = {
    update: async ({ data }: { data: { status: string } }) => {
      db.project.status = data.status;
    },
    updateMany: async ({
      where,
      data,
    }: {
      where: { status: string };
      data: { status: string };
    }) => {
      if (db.project.status === where.status) db.project.status = data.status;
      return { count: 1 };
    },
    findUniqueOrThrow: async () => ({
      ...db.project,
      researchSummary: null,
      title: "T",
      confirmedTitle: null,
      assets: [],
      compositions: [db.composition],
    }),
  };
  const assetApi = {
    findFirst: async ({ where }: { where: { compositionSlot?: number } }) => {
      const latest = latestFor(where);
      // No upload mark and no main-image choice in these tests (2026-12-31).
      return latest
        ? {
            ...latest,
            uploadApprovedAt: null,
            uploadApprovedById: null,
            project: { mainImageAssetId: null, mainImageChosenById: null, mainImageChosenAt: null },
          }
        : null;
    },
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
      const a = db.assets.find((x) => x.id === where.id);
      if (!a) throw new Error("not found");
      return { ...a, project: { autopilotRunId: null } };
    },
    findMany: async () => [],
    update: async ({ where, data }: { where: { id: string }; data: { status: string } }) => {
      const a = db.assets.find((x) => x.id === where.id)!;
      a.status = data.status;
    },
  };
  const prisma = {
    productStudioComposition: compositionApi,
    productStudioProject: projectApi,
    productStudioAsset: assetApi,
    productStudioRun: { findUnique: async () => null },
    $transaction: async (fn: unknown) =>
      typeof fn === "function"
        ? (fn as (tx: unknown) => Promise<unknown>)(prisma)
        : Promise.all(fn as Promise<unknown>[]),
  };
  return { prisma };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string; afterData?: unknown }) => {
    db.audits.push({ action: row.action, afterData: row.afterData });
  },
}));
vi.mock("@/server/inngest/client", () => ({
  inngest: {
    send: async (event: unknown) => {
      if (db.failSend) throw new Error("worker unreachable");
      db.sent.push(event);
    },
  },
}));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
vi.mock("./openai", () => ({
  generateProductImage: vi.fn(async () => {
    throw new Error("must not generate");
  }),
  qaProductImage: vi.fn(),
  researchProduct: vi.fn(),
}));

import { queueProductStudioGeneration, reviewProductStudioAsset } from "./index";
import { runProductStudioGeneration } from "./jobs";

const asset = (revision: number, status: string): Asset => ({
  id: `r${revision}`,
  projectId: "p",
  kind: "generated",
  compositionSlot: 3,
  revision,
  status,
});

beforeEach(() => {
  db.composition.status = "generated";
  db.composition.updatedAt = new Date();
  db.failSend = false;
  db.project.status = "needs_review";
  db.assets = [asset(1, "rejected")];
  db.sent = [];
  db.audits = [];
});

describe("today's sequence", () => {
  it("a draft cannot be reviewed while its image is generating, so the lock holds", async () => {
    await queueProductStudioGeneration({
      projectId: "p",
      slot: 3,
      actorUserId: "u",
      operatorInstructions: "Proportion",
    });
    expect(db.composition.status).toBe("queued");
    await expect(
      reviewProductStudioAsset({ assetId: "r1", actorUserId: "u", decision: "rejected" }),
    ).rejects.toThrow(/generating a new revision/);
    expect(db.composition.status).toBe("queued");
    // And a second guided request is refused rather than queued.
    await expect(
      queueProductStudioGeneration({
        projectId: "p",
        slot: 3,
        actorUserId: "u",
        operatorInstructions: "Again",
      }),
    ).rejects.toThrow(/one composition at a time|already queued/);
    expect(db.sent).toHaveLength(1);
  });

  it("only the newest draft of an image is reviewed", async () => {
    db.assets = [asset(1, "rejected"), asset(2, "needs_review")];
    await expect(
      reviewProductStudioAsset({ assetId: "r1", actorUserId: "u", decision: "rejected" }),
    ).rejects.toThrow(/newer revision/);
  });
});

describe("queueing a regeneration", () => {
  it("guidance for a draft under review is refused up front, and nothing is marked queued", async () => {
    db.assets = [asset(1, "rejected"), asset(2, "needs_review")];
    await expect(
      queueProductStudioGeneration({
        projectId: "p",
        slot: 3,
        actorUserId: "u",
        operatorInstructions: "x",
      }),
    ).rejects.toThrow(/awaiting review/);
    expect(db.composition.status).toBe("generated");
    expect(db.sent).toHaveLength(0);
  });

  it("an approved image needs the revise option", async () => {
    db.assets = [asset(1, "approved")];
    await expect(
      queueProductStudioGeneration({ projectId: "p", slot: 3, actorUserId: "u" }),
    ).rejects.toThrow(/Revise this image/);
    await queueProductStudioGeneration({ projectId: "p", slot: 3, actorUserId: "u", revise: true });
    expect(db.sent).toHaveLength(1);
  });

  it("a too-long instruction is refused before the image is marked queued", async () => {
    await expect(
      queueProductStudioGeneration({
        projectId: "p",
        slot: 3,
        actorUserId: "u",
        operatorInstructions: "x".repeat(4001),
      }),
    ).rejects.toThrow(/4000 characters/);
    expect(db.composition.status).toBe("generated");
  });

  it("reject and regenerate: the action rejects the draft first, then queues", () => {
    const actions = readFileSync(
      join(__dirname, "..", "..", "..", "app", "(dashboard)", "products", "studio", "actions.ts"),
      "utf8",
    ).replace(/\r\n/g, "\n");
    const body = actions.slice(actions.indexOf("export async function queueGenerationAction"));
    const reject = body.indexOf("reviewProductStudioAsset({");
    const queue = body.indexOf("queueProductStudioGeneration({");
    expect(reject).toBeGreaterThan(0);
    expect(reject).toBeLessThan(queue);
  });
});

describe("a lock with no job behind it", () => {
  it("is released after twenty minutes: the image can be reviewed and regenerated again", async () => {
    db.composition.status = "queued";
    db.composition.updatedAt = new Date(Date.now() - 21 * 60_000);
    await reviewProductStudioAsset({ assetId: "r1", actorUserId: "u", decision: "rejected" });
    expect(db.composition.status).toBe("failed");
    db.composition.status = "generating";
    db.composition.updatedAt = new Date(Date.now() - 21 * 60_000);
    await queueProductStudioGeneration({ projectId: "p", slot: 3, actorUserId: "u" });
    expect(db.composition.status).toBe("queued");
    expect(db.sent).toHaveLength(1);
  });

  it("a fresh lock is not released", async () => {
    db.composition.status = "generating";
    db.composition.updatedAt = new Date(Date.now() - 5 * 60_000);
    await expect(
      reviewProductStudioAsset({ assetId: "r1", actorUserId: "u", decision: "rejected" }),
    ).rejects.toThrow(/generating a new revision/);
  });

  it("a dispatch that fails undoes the claim instead of leaving the image queued", async () => {
    db.failSend = true;
    await expect(
      queueProductStudioGeneration({ projectId: "p", slot: 3, actorUserId: "u" }),
    ).rejects.toThrow(/could not be reached/);
    expect(db.composition.status).toBe("failed");
  });
});

describe("the worker's safety net", () => {
  it("a request it will not act on puts the status back and is recorded, without spending", async () => {
    db.assets = [asset(1, "rejected"), asset(2, "needs_review")];
    db.composition.status = "queued";
    db.project.status = "generating";
    const result = await runProductStudioGeneration({
      projectId: "p",
      slot: 3,
      actorUserId: "u",
      operatorInstructions: "x",
    });
    expect(result.reused).toBe(true);
    expect(db.composition.status).toBe("generated");
    expect(db.project.status).toBe("ready_to_generate");
    expect(db.audits.map((a) => a.action)).toEqual(["product_studio.image_request_skipped"]);
  });
});
