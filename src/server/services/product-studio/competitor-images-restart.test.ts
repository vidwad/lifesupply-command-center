/**
 * Seller images after a project is started again (2026-12-31): the image it
 * was started again from cannot be chosen again, by hand or by a run.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  candidateAssetKind: null as string | null,
  fetches: 0,
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findUnique: async () => ({
        id: "p",
        status: "draft",
        autopilotRunId: null,
        _count: { compositions: 0 },
      }),
    },
    productStudioAsset: { count: async () => 0 },
    productStudioImageCandidate: {
      findFirst: async () => ({
        id: "c1",
        sellerName: "CME Corp",
        pageUrl: "https://cmecorp.com/p",
        imageUrl: "https://cmecorp.com/i.webp",
        contentHash: "h1",
        fetchError: null,
        selectedAt: new Date(),
        assetId: db.candidateAssetKind ? "a1" : null,
        asset: db.candidateAssetKind ? { kind: db.candidateAssetKind } : null,
      }),
    },
  },
}));
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
vi.mock("./openai", () => ({ searchSellerProductImages: vi.fn() }));
vi.mock("node:dns/promises", () => ({
  lookup: async () => {
    db.fetches += 1;
    throw new Error("no network in tests");
  },
}));

import { selectCompetitorImage } from "./competitor-images";

beforeEach(() => {
  db.candidateAssetKind = null;
  db.fetches = 0;
});

describe("choosing a seller image after a restart", () => {
  it("refuses the image the project was started again from, before fetching anything", async () => {
    db.candidateAssetKind = "superseded";
    await expect(
      selectCompetitorImage({ projectId: "p", candidateId: "c1", actorUserId: "u" }),
    ).rejects.toThrow(/set aside when the project was started again/);
    expect(db.fetches).toBe(0);
  });

  it("still says an image already chosen is the photograph", async () => {
    db.candidateAssetKind = "source";
    await expect(
      selectCompetitorImage({ projectId: "p", candidateId: "c1", actorUserId: "u" }),
    ).rejects.toThrow(/already this project's photograph/);
  });

  it("an unattended run passes the set-aside photographs to the choice", () => {
    const code = readFileSync(join(__dirname, "competitor-images.ts"), "utf8");
    expect(code).toContain(
      'where: { projectId: args.projectId, kind: "superseded", compositionSlot: null },',
    );
    // The set-aside images are excluded from the search's "usable" count and
    // from the choice (2026-12-31).
    expect(code).toContain("exclude,\n  });");
    expect(code).toContain(
      'const choice = chooseSellerImage(candidates, exclude, await loadListedSites("photos"));',
    );
    expect(code).toContain("hashes: new Set(setAside.map((asset) => asset.contentHash)),");
  });
});
