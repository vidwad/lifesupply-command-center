/**
 * Starting a project again with a new photograph (product owner, 2026-12-31).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { searchesSinceRestart } from "./autopilot";
import { chooseSellerImage, type ChoosableCandidate } from "./competitor-images";
import { liveImageIdForSlot, type PublishableAsset } from "./publish-eligibility";
import { publishLogLabel } from "./publish-log-label";
import { startAgainBlockedBecause, startProjectAgain, type StartAgainState } from "./rerun";
import { planGenerationRevision } from "./revisions";

type Asset = {
  id: string;
  kind: string;
  compositionSlot: number | null;
  revision: number;
  status: string;
  contentHash: string;
  origin: string | null;
  keepForListing: boolean;
  publishedAt: Date | null;
  bigCommerceImageId: number | null;
  uploadApprovedAt?: Date | null;
  uploadApprovedById?: string | null;
};

const db = vi.hoisted(() => ({
  project: {
    status: "approved",
    autopilotRunId: null as string | null,
    mainImageAssetId: "g1" as string | null,
    mainImageChosenById: "u0" as string | null,
    mainImageChosenAt: new Date("2026-12-31T20:08:30Z") as Date | null,
    startedAgainAt: null as Date | null,
    descriptionUploadApprovedAt: new Date("2026-12-31T20:08:00Z") as Date | null,
    descriptionUploadApprovedById: "u0" as string | null,
    errorMessage: null as string | null,
  },
  runStatus: "succeeded",
  /** The unattended runs that worked on the project: creator and span. */
  runWindows: [] as { createdById: string; createdAt: Date; completedAt: Date | null }[],
  compositions: [] as { slot: number; status: string; updatedAt: Date }[],
  assets: [] as Asset[],
  searches: [] as { status: string }[],
  publishLogs: [] as { status: string; createdAt: Date }[],
  listings: [] as { publishingUntil: Date | null }[],
  locks: 0,
  /** Runs when the restart takes the row lock: work that slipped in. */
  onLock: null as null | (() => void),
  audits: [] as { action: string; beforeData?: unknown; afterData?: unknown }[],
}));

vi.mock("@/server/db/client", () => {
  const matchesKind = (asset: Asset, kind: unknown): boolean => {
    if (kind == null) return true;
    if (typeof kind === "string") return asset.kind === kind;
    const inList = (kind as { in?: string[] }).in;
    return inList ? inList.includes(asset.kind) : true;
  };
  const projectView = (where?: { kind?: unknown }) => ({
    ...db.project,
    title: "SurePower single bay charger",
    shortDescription: "ZOLL SurePower single bay battery charger and calibration station",
    compositions: db.compositions.map((c) => ({ status: c.status, updatedAt: c.updatedAt })),
    _count: { assets: db.assets.filter((a) => a.kind === "generated").length },
    assets: db.assets.filter((a) => matchesKind(a, where?.kind)).map((a) => ({ ...a })),
  });
  const prisma = {
    productStudioProject: {
      findUnique: async () => projectView(),
      findUniqueOrThrow: async (args: { select: { assets?: { where?: { kind?: unknown } } } }) =>
        projectView(args.select.assets?.where),
      update: async ({ data }: { data: Partial<typeof db.project> }) => {
        Object.assign(db.project, data);
      },
    },
    productStudioRun: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        where.id === db.project.autopilotRunId ? { status: db.runStatus } : null,
    },
    // The counts apply their filters, so a wrong filter in the service fails.
    productStudioImageSearch: {
      count: async ({ where }: { where: { status: { in: string[] } } }) =>
        db.searches.filter((row) => where.status.in.includes(row.status)).length,
    },
    productStudioPublishLog: {
      count: async ({ where }: { where: { status: string; createdAt: { gte: Date } } }) =>
        db.publishLogs.filter(
          (row) => row.status === where.status && row.createdAt >= where.createdAt.gte,
        ).length,
    },
    productStudioListing: {
      count: async ({ where }: { where: { publishingUntil: { gt: Date } } }) =>
        db.listings.filter(
          (row) => row.publishingUntil != null && row.publishingUntil > where.publishingUntil.gt,
        ).length,
    },
    // Who holds the Super Admin marker (owner decision, 2026-12-31): "u0" set
    // the description's upload mark in the fixture.
    userRole: {
      findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
        where.userId.in.filter((id) => id === "u0").map((userId) => ({ userId })),
    },
    productStudioRunItem: {
      findMany: async () =>
        db.runWindows
          .filter((run) => run.completedAt != null)
          .map((run) => ({
            startedAt: run.createdAt,
            completedAt: run.completedAt,
            run: { createdById: run.createdById },
          })),
    },
    $queryRaw: async () => {
      db.locks += 1;
      db.onLock?.();
      return [];
    },
    productStudioComposition: {
      findMany: async () => db.compositions.map((c) => ({ ...c })),
      deleteMany: async () => {
        db.compositions = [];
      },
    },
    productStudioAsset: {
      updateMany: async ({
        where,
        data,
      }: {
        where: { id: { in: string[] } };
        data: Partial<Asset>;
      }) => {
        for (const asset of db.assets) {
          if (where.id.in.includes(asset.id)) Object.assign(asset, data);
        }
      },
      createMany: async ({ data }: { data: Partial<Asset>[] }) => {
        for (const row of data) {
          db.assets.push({
            id: `n${db.assets.length + 1}`,
            compositionSlot: null,
            revision: 1,
            origin: null,
            keepForListing: false,
            publishedAt: null,
            bigCommerceImageId: null,
            contentHash: "",
            status: "uploaded",
            kind: "source",
            ...row,
          } as Asset);
        }
      },
    },
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string; beforeData?: unknown; afterData?: unknown }) =>
    db.audits.push(row),
}));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

const asset = (over: Partial<Asset> & { id: string }): Asset => ({
  kind: "generated",
  compositionSlot: null,
  revision: 1,
  status: "approved",
  contentHash: "h-" + over.id,
  origin: null,
  keepForListing: false,
  publishedAt: null,
  bigCommerceImageId: null,
  ...over,
});

const photo = (name = "surepower.jpg") =>
  new File([Buffer.alloc(2048, 7)], name, { type: "image/jpeg" });

const idle: StartAgainState = {
  status: "approved",
  compositions: [{ status: "generated", updatedAt: new Date("2026-12-31T20:08:00Z") }],
  generatedCount: 1,
  imageSearchRunning: false,
  publishInFlight: false,
  twinPublishing: false,
};

beforeEach(() => {
  db.project = {
    status: "approved",
    autopilotRunId: "run-1",
    mainImageAssetId: "g1",
    mainImageChosenById: "u0",
    mainImageChosenAt: new Date("2026-12-31T20:08:30Z"),
    startedAgainAt: null,
    descriptionUploadApprovedAt: new Date("2026-12-31T20:08:00Z"),
    descriptionUploadApprovedById: "u0",
    errorMessage: null,
  };
  db.runStatus = "succeeded";
  db.runWindows = [];
  db.compositions = [1, 2, 3, 4].map((slot) => ({
    slot,
    status: slot === 1 ? "generated" : "planned",
    updatedAt: new Date("2026-12-31T20:08:00Z"),
  }));
  db.assets = [
    asset({ id: "s1", kind: "source", status: "uploaded" }),
    asset({
      id: "k1",
      kind: "source",
      status: "uploaded",
      origin: "store",
      keepForListing: true,
    }),
    asset({
      id: "g1",
      compositionSlot: 1,
      publishedAt: new Date("2026-12-31T20:08:39Z"),
      bigCommerceImageId: 141022,
    }),
  ];
  db.searches = [{ status: "succeeded" }];
  db.publishLogs = [
    { status: "succeeded", createdAt: new Date("2026-12-31T20:08:39Z") },
    // A queued row long ago is a crashed publish, not one in flight.
    { status: "queued", createdAt: new Date("2026-12-01T00:00:00Z") },
  ];
  db.listings = [{ publishingUntil: new Date("2026-12-31T20:00:00Z") }];
  db.locks = 0;
  db.onLock = null;
  db.audits = [];
});

describe("when a project can be started again", () => {
  it("allows a researched, idle project", () => {
    expect(startAgainBlockedBecause(idle)).toBeNull();
  });

  it("sends a project research has not reached to the ordinary photo form", () => {
    expect(startAgainBlockedBecause({ ...idle, compositions: [], generatedCount: 0 })).toMatch(
      /added or replaced directly/,
    );
  });

  it("refuses while research, generation, a seller search or a publish is going", () => {
    const now = new Date("2026-12-31T21:00:00Z");
    expect(startAgainBlockedBecause({ ...idle, status: "researching" }, now)).toMatch(/Research/);
    expect(
      startAgainBlockedBecause(
        { ...idle, compositions: [{ status: "generating", updatedAt: now }] },
        now,
      ),
    ).toMatch(/being generated/);
    expect(startAgainBlockedBecause({ ...idle, imageSearchRunning: true }, now)).toMatch(/seller/);
    expect(startAgainBlockedBecause({ ...idle, publishInFlight: true }, now)).toMatch(/publish/);
    expect(startAgainBlockedBecause({ ...idle, twinPublishing: true }, now)).toMatch(/linked/);
    expect(startAgainBlockedBecause({ ...idle, status: "archived" }, now)).toMatch(/archived/);
  });

  it("does not let a generation lock with no job behind it block a restart", () => {
    const now = new Date("2026-12-31T21:00:00Z");
    const stale = new Date(now.getTime() - 25 * 60_000);
    expect(
      startAgainBlockedBecause(
        {
          ...idle,
          status: "generating",
          compositions: [{ status: "generating", updatedAt: stale }],
        },
        now,
      ),
    ).toBeNull();
  });
});

describe("startProjectAgain", () => {
  it("sets the earlier photograph and drafts aside, keeps the kept store photo, and goes back to draft", async () => {
    const result = await startProjectAgain({
      projectId: "p",
      actorUserId: "u1",
      actorPermissions: ["admin.manage_roles"],
      files: [photo()],
    });
    expect(result).toEqual({ setAside: 2, photographs: 1 });
    const byId = new Map(db.assets.map((a) => [a.id, a]));
    expect(byId.get("s1")?.kind).toBe("superseded");
    expect(byId.get("g1")?.kind).toBe("superseded");
    // The published draft keeps its store record, so the new image replaces it.
    expect(byId.get("g1")).toMatchObject({
      publishedAt: expect.any(Date),
      bigCommerceImageId: 141022,
    });
    expect(byId.get("k1")?.kind).toBe("kept");
    const sources = db.assets.filter((a) => a.kind === "source");
    expect(sources).toHaveLength(1);
    expect(sources[0]).toMatchObject({ status: "uploaded", contentHash: expect.any(String) });
    expect(db.compositions).toEqual([]);
    expect(db.locks).toBe(1);
    expect(db.project.startedAgainAt).toBeInstanceOf(Date);
    expect(db.project).toMatchObject({
      status: "draft",
      mainImageAssetId: null,
      descriptionUploadApprovedAt: null,
      descriptionUploadApprovedById: null,
    });
    expect(db.audits.map((a) => a.action)).toEqual(["product_studio.project_started_again"]);
    const audit = db.audits[0] as {
      beforeData: { setAside: { assetId: string; bigCommerceImageId: number | null }[] };
    };
    expect(audit.beforeData.setAside).toEqual(
      expect.arrayContaining([
        expect.objectContaining({ assetId: "g1", bigCommerceImageId: 141022 }),
        expect.objectContaining({ assetId: "s1", bigCommerceImageId: null }),
      ]),
    );
  });

  it("with no file, leaves the project with no photograph for a seller search", async () => {
    await startProjectAgain({
      projectId: "p",
      actorUserId: "u1",
      actorPermissions: ["admin.manage_roles"],
      files: [],
    });
    expect(db.assets.filter((a) => a.kind === "source")).toEqual([]);
    expect(db.project.status).toBe("draft");
  });

  it("changes nothing when a file is refused", async () => {
    const before = JSON.stringify(db.assets);
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [new File([Buffer.alloc(10, 1)], "notes.txt", { type: "text/plain" })],
      }),
    ).rejects.toThrow(/JPEG, PNG, or WebP/);
    expect(JSON.stringify(db.assets)).toBe(before);
    expect(db.project.status).toBe("approved");
    expect(db.audits).toEqual([]);
  });

  it("refuses while an unattended run holds the project", async () => {
    db.runStatus = "running";
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo()],
      }),
    ).rejects.toThrow(/unattended run/);
    expect(db.assets.some((a) => a.kind === "superseded")).toBe(false);
  });

  it("refuses while a seller search runs or a linked-listing copy holds its lease", async () => {
    db.searches = [{ status: "running" }];
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo()],
      }),
    ).rejects.toThrow(/seller-image search/);
    db.searches = [];
    db.listings = [{ publishingUntil: new Date(Date.now() + 60_000) }];
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo()],
      }),
    ).rejects.toThrow(/linked listing/);
    expect(db.project.status).toBe("approved");
  });

  it("checks again under the row lock, and changes nothing if work slipped in", async () => {
    db.onLock = () => {
      db.searches.push({ status: "queued" });
    };
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo()],
      }),
    ).rejects.toThrow(/seller-image search/);
    expect(db.locks).toBe(1);
    expect(db.assets.some((a) => a.kind === "superseded")).toBe(false);
    expect(db.project.status).toBe("approved");
    expect(db.audits).toEqual([]);
  });

  it("refuses while a publish is going", async () => {
    db.publishLogs.push({ status: "queued", createdAt: new Date() });
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo()],
      }),
    ).rejects.toThrow(/publish to the store/);
    expect(db.project.status).toBe("approved");
  });

  const asAdmin = () =>
    startProjectAgain({
      projectId: "p",
      actorUserId: "admin",
      actorPermissions: ["products.update", "products.approve_bigcommerce_update"],
      files: [photo()],
    });
  const RUN = {
    createdById: "u0",
    createdAt: new Date("2026-12-31T20:04:00Z"),
    completedAt: new Date("2026-12-31T20:10:00Z"),
  };

  it("an Admin cannot start again over a Super Admin's marks made by hand", async () => {
    await expect(asAdmin()).rejects.toThrow(/only a Super Admin can start it again/);
    expect(db.assets.some((a) => a.kind === "superseded")).toBe(false);
    expect(db.project.status).toBe("approved");
  });

  it("each kind of hand mark is protected on its own", async () => {
    // Only the description's mark.
    db.project.mainImageAssetId = null;
    await expect(asAdmin()).rejects.toThrow(/only a Super Admin/);
    // Only the main-image choice.
    db.project.mainImageAssetId = "g1";
    db.project.descriptionUploadApprovedAt = null;
    await expect(asAdmin()).rejects.toThrow(/only a Super Admin/);
    // Only an upload mark on an unpublished draft.
    db.project.mainImageAssetId = null;
    db.assets.push({
      id: "g2",
      kind: "generated",
      compositionSlot: 2,
      revision: 1,
      status: "approved",
      contentHash: "h-g2",
      origin: null,
      keepForListing: false,
      publishedAt: null,
      bigCommerceImageId: null,
      uploadApprovedAt: new Date("2026-12-31T21:00:00Z"),
      uploadApprovedById: "u0",
    });
    await expect(asAdmin()).rejects.toThrow(/only a Super Admin/);
    expect(db.project.status).toBe("approved");
  });

  it("an Admin may start again when the marks were an unattended run's, whoever started it", async () => {
    db.runWindows = [RUN];
    await asAdmin();
    expect(db.project.status).toBe("draft");
    expect(db.project.mainImageChosenById).toBeNull();
    expect(db.project.mainImageChosenAt).toBeNull();
  });

  it("a Super Admin's choice made by hand after the run stays protected", async () => {
    db.runWindows = [RUN];
    db.project.mainImageChosenAt = new Date("2026-12-31T21:30:00Z");
    await expect(asAdmin()).rejects.toThrow(/only a Super Admin/);
  });

  it("an Admin may start again a project no Super Admin marked", async () => {
    db.project.descriptionUploadApprovedAt = null;
    db.project.mainImageAssetId = null;
    await asAdmin();
    expect(db.project.status).toBe("draft");
  });

  it("refuses more than four photographs", async () => {
    await expect(
      startProjectAgain({
        projectId: "p",
        actorUserId: "u1",
        actorPermissions: ["admin.manage_roles"],
        files: [photo("a.jpg"), photo("b.jpg"), photo("c.jpg"), photo("d.jpg"), photo("e.jpg")],
      }),
    ).rejects.toThrow(/at most 4/);
  });
});

describe("after a restart", () => {
  const published = (over: Partial<PublishableAsset>): PublishableAsset =>
    ({
      id: "x",
      kind: "generated",
      compositionSlot: 1,
      revision: 1,
      status: "approved",
      uploadApprovedAt: null,
      publishedAt: null,
      bigCommerceImageId: null,
      ...over,
    }) as PublishableAsset;

  it("the new image for a slot replaces the set-aside one on the store", () => {
    const assets = [
      published({
        id: "old",
        kind: "superseded",
        publishedAt: new Date("2026-12-31T20:08:39Z"),
        bigCommerceImageId: 141022,
      }),
      published({ id: "new", revision: 2 }),
    ];
    expect(liveImageIdForSlot(assets, 1)).toBe(141022);
    expect(liveImageIdForSlot(assets, 2)).toBeNull();
    // Once the new one is published, it is the live one.
    assets[1] = published({
      id: "new",
      revision: 2,
      publishedAt: new Date("2027-01-02T10:00:00Z"),
      bigCommerceImageId: 150000,
    });
    expect(liveImageIdForSlot(assets, 1)).toBe(150000);
  });

  it("numbers the next draft after the set-aside ones", () => {
    expect(planGenerationRevision(null, { floor: 1 })).toEqual({ action: "create", revision: 2 });
    expect(planGenerationRevision(null)).toEqual({ action: "create", revision: 1 });
    expect(planGenerationRevision({ revision: 2, status: "rejected" }, { floor: 1 })).toEqual({
      action: "create",
      revision: 3,
    });
  });

  it("labels a set-aside composition's publish row as a composition", () => {
    expect(
      publishLogLabel({
        kind: "image",
        restoreStep: null,
        bigCommerceImageId: 141022,
        asset: { compositionSlot: 1, revision: 1, kind: "superseded" },
      }),
    ).toBe("Composition 1 → image #141022");
    expect(
      publishLogLabel({
        kind: "image",
        restoreStep: null,
        bigCommerceImageId: 9,
        asset: { compositionSlot: null, revision: 1, kind: "kept" },
      }),
    ).toBe("Store photo → image #9");
  });

  it("an unattended run counts only seller searches made since the restart", () => {
    const searches = [
      { createdAt: new Date("2026-12-31T20:05:00Z") },
      { createdAt: new Date("2026-12-31T22:00:00Z") },
    ];
    expect(searchesSinceRestart(searches, null)).toBe(2);
    expect(searchesSinceRestart(searches, new Date("2026-12-31T21:00:00Z"))).toBe(1);
    expect(searchesSinceRestart(searches, new Date("2026-12-31T23:00:00Z"))).toBe(0);
  });

  it("a run does not take the set-aside seller image again", () => {
    const candidate = (over: Partial<ChoosableCandidate> & { id: string }): ChoosableCandidate => ({
      sellerName: over.id,
      pageUrl: "https://" + over.id + ".example/p",
      sourceType: "retailer",
      imageKind: "packshot",
      matchConfidence: 0.9,
      width: 800,
      height: 800,
      contentHash: "h-" + over.id,
      fetchError: null,
      ...over,
    });
    const wrong = [
      candidate({ id: "cme", contentHash: "same" }),
      candidate({ id: "shop2", contentHash: "same" }),
      candidate({ id: "zoll", sourceType: "manufacturer", contentHash: "right" }),
    ];
    // Without exclusion, the image two sellers share wins.
    expect(chooseSellerImage(wrong)?.candidateId).toMatch(/cme|shop2/);
    expect(chooseSellerImage(wrong, { hashes: new Set(["same"]) })?.candidateId).toBe("zoll");
    expect(
      chooseSellerImage([candidate({ id: "cme" }), candidate({ id: "other" })], {
        pageUrls: new Set(["https://cme.example/p"]),
      })?.candidateId,
    ).toBe("other");
  });
});

describe("structure", () => {
  const here = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("the restart writes to nothing outside the Command Center", () => {
    const service = here("rerun.ts");
    expect(service).not.toMatch(/integrations\/bigcommerce|\.\/publish"|inngest|fetch\(/);
    // Nothing is deleted except the research briefs, which research rewrites.
    expect(service.match(/deleteMany/g)).toHaveLength(1);
    expect(service).toContain(
      "await tx.productStudioComposition.deleteMany({ where: { projectId: args.projectId } });",
    );
    expect(service).not.toMatch(/productStudioAsset\.delete/);
  });

  it("generation and research read only current photographs, and number after the set-aside drafts", () => {
    const jobs = here("jobs.ts");
    expect(jobs.match(/where: \{ kind: "source" \}/g)).toHaveLength(2);
    expect(jobs).toContain('kind: "superseded", compositionSlot: args.slot');
    // Without the floor a second restart collides on the unique key
    // (projectId, kind, compositionSlot, revision): P2002.
    expect(jobs).toContain("floor: setAside?.revision ?? 0,");
  });

  it("nothing of a restarted project reaches a linked listing before the main one is republished", () => {
    const backlog = here("twin-backlog.ts");
    expect(backlog).toContain(
      'AND (p."startedAgainAt" IS NULL OR pub."lastPublishedAt" > p."startedAgainAt")',
    );
    const publish = here("publish.ts");
    expect(publish).toContain("if (row.startedAgainAt) {");
    // A restore step after the restart is not new content.
    expect(publish).toContain(
      "if (!sinceRestart.some((log) => !isRestorePayload(log.requestPayload))) {",
    );
    // Nor is a description written before the restart offered to the copy.
    expect(publish).toContain(
      "mainDescriptionHtml: await lastPublishedDescriptionHtml(row.id, main.id, row.startedAgainAt),",
    );
    expect(publish).toContain('"started_again",');
  });

  it("the publish step re-reads each item's approval just before sending it", () => {
    const publish = here("publish.ts");
    expect(publish).toContain(
      "select: { data: true, kind: true, status: true, uploadApprovedAt: true },",
    );
    expect(publish).toContain('bytes.kind === "generated" &&');
    expect(publish).toContain(
      "? await uploadBigCommerceProductImage({ credentials, request, data: bytes.data })",
    );
    expect(publish).toContain("current?.descriptionUploadApprovedAt != null &&");
    expect(publish).toMatch(
      /descriptionStillApproved\s*\? await writeBigCommerceProductDescription\(/,
    );
  });
});
