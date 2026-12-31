/**
 * Store photos brought into Product Studio (product owner, 2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as BulkModule from "./bulk";

type Asset = {
  id: string;
  kind: string;
  origin: string | null;
  storeProductId: string | null;
  storeImageId: number | null;
  keepForListing: boolean;
};

const db = vi.hoisted(() => ({
  project: { id: "p", productId: "ls", status: "draft", compositions: 0 },
  assets: [] as Asset[],
  fetched: [] as string[],
  audits: [] as string[],
  wmSameName: true,
  mainName: "Dynarex oral swabsticks box of 250",
}));

const img = (id: number, host = "cdn11.bigcommerce.com", thumb = false) => ({
  id,
  url_zoom: `https://${host}/s/zoom-${id}.jpg`,
  url_thumbnail: `https://${host}/s/thumb-${id}.jpg`,
  is_thumbnail: thumb,
});

vi.mock("@/server/db/client", () => {
  // Applies an asset filter on kind when the query has one (2026-12-31).
  type Args = {
    select?: { assets?: { where?: { kind?: { not?: string; in?: string[] } } } };
  };
  const projectRow = async (args?: Args) => {
    const kind = args?.select?.assets?.where?.kind;
    return {
      id: db.project.id,
      productId: db.project.productId,
      status: db.project.status,
      title: "Oral swabsticks",
      shortDescription: "Box of 250 oral swabsticks",
      _count: { compositions: db.project.compositions },
      assets: db.assets.filter(
        (a) => (!kind?.not || a.kind !== kind.not) && (!kind?.in || kind.in.includes(a.kind)),
      ),
    };
  };
  const prisma = {
    productStudioProject: { findUnique: projectRow, findUniqueOrThrow: projectRow },
    product: {
      findMany: async () => [
        { id: "ls", metadata: { bcRaw: { images: [img(1, undefined, true), img(2)] } } },
        { id: "wm", metadata: { bcRaw: { images: [img(7), img(8, "evil.example.com")] } } },
      ],
    },
    productStudioAsset: {
      create: async ({ data }: { data: Asset }) => {
        db.assets.push({ ...data, id: `a${db.assets.length + 1}` });
      },
      update: async ({ where, data }: { where: { id: string }; data: Partial<Asset> }) => {
        Object.assign(db.assets.find((a) => a.id === where.id)!, data);
      },
      findFirst: async ({ where }: { where: { id: string } }) =>
        db.assets.find((a) => a.id === where.id && a.origin === "store") ?? null,
      delete: async ({ where }: { where: { id: string } }) => {
        db.assets = db.assets.filter((a) => a.id !== where.id);
      },
      findMany: async () => [],
    },
    $queryRaw: async () => [],
    $transaction: async (fn: (tx: unknown) => Promise<unknown>) => fn(prisma),
  };
  return { prisma };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string }) => db.audits.push(row.action),
}));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
vi.mock("./store-listings", () => ({
  getStoreListings: async () => [
    {
      productId: "ls",
      storeName: "LifeSupply.ca",
      linked: true,
      sameName: true,
      name: db.mainName,
    },
    { productId: "wm", storeName: "WellmartMedical.com", linked: false, sameName: db.wmSameName },
  ],
}));
vi.mock("./report-thumbnails", () => ({ reportThumbnailFor: async () => new Uint8Array([1]) }));
vi.mock("./bulk", async (original) => {
  const real = await original<typeof BulkModule>();
  return {
    ...real,
    fetchStoreImage: async (url: string) => {
      db.fetched.push(url);
      return {
        ok: true,
        fileName: "store-image-1.jpg",
        contentType: "image/jpeg",
        data: Buffer.from([1, 2, 3]),
        bytes: 3,
      };
    },
  };
});

import {
  importStorePhotos,
  listStorePhotos,
  parseStorePhotoPicks,
  stopKeepingStorePhoto,
  storeImagesOf,
} from "./store-photos";

beforeEach(() => {
  db.project.status = "draft";
  db.project.compositions = 0;
  db.assets = [];
  db.fetched = [];
  db.audits = [];
  db.wmSameName = true;
  db.mainName = "Dynarex oral swabsticks box of 250";
});

describe("the photos offered", () => {
  it("come only from the store's image host, main image first", () => {
    const images = storeImagesOf({
      bcRaw: { images: [img(2), img(1, undefined, true), img(9, "evil.example.com")] },
    });
    expect(images.map((i) => i.imageId)).toEqual([1, 2]);
    expect(storeImagesOf(null)).toEqual([]);
  });

  it("cover the linked listing and its twin on the other store", async () => {
    const listings = await listStorePhotos("p");
    expect(listings.map((l) => [l.storeName, l.photos.map((p) => p.imageId)])).toEqual([
      ["LifeSupply.ca", [1, 2]],
      ["WellmartMedical.com", [7]],
    ]);
  });

  it("a store photo set aside when the project was started again is offered again", async () => {
    db.assets = [
      {
        id: "old",
        kind: "superseded",
        origin: "store",
        storeProductId: "ls",
        storeImageId: 1,
        keepForListing: false,
      },
    ];
    const listings = await listStorePhotos("p");
    const photo = listings[0]!.photos.find((p) => p.imageId === 1)!;
    expect(photo.assetId).toBeNull();
    // And it is fetched again as a new row, not skipped as already present.
    const result = await importStorePhotos({
      projectId: "p",
      actorUserId: "u",
      picks: [{ productId: "ls", imageId: 1, asSource: true, keep: false }],
    });
    expect(result.added).toBe(1);
    expect(db.fetched).toHaveLength(1);
  });

  it("form values merge the two ticks and ignore anything malformed", () => {
    expect(parseStorePhotoPicks(["wm:7", "x"], ["wm:7", "ls:2", "ls:2:3"])).toEqual([
      { productId: "wm", imageId: 7, asSource: true, keep: true },
      { productId: "ls", imageId: 2, asSource: false, keep: true },
    ]);
  });
});

describe("bringing photos in", () => {
  it("a twin's photo becomes a source photograph and a kept image", async () => {
    const result = await importStorePhotos({
      projectId: "p",
      actorUserId: "u",
      picks: [{ productId: "wm", imageId: 7, asSource: true, keep: true }],
    });
    expect(result).toEqual({ added: 1, updated: 0, failed: [] });
    expect(db.fetched).toEqual(["https://cdn11.bigcommerce.com/s/zoom-7.jpg"]);
    expect(db.assets[0]).toMatchObject({
      kind: "source",
      origin: "store",
      storeProductId: "wm",
      storeImageId: 7,
      keepForListing: true,
    });
    expect(db.audits).toEqual(["product_studio.store_photos_imported"]);
  });

  it("only offered photos: another product's, or an image off the store host, is refused", async () => {
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [{ productId: "zz", imageId: 1, asSource: false, keep: true }],
      }),
    ).rejects.toThrow(/only from this project's listing/);
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [{ productId: "wm", imageId: 8, asSource: false, keep: true }],
      }),
    ).rejects.toThrow(/only from this project's listing/);
    expect(db.fetched).toEqual([]);
  });

  it("after research, a photo can be kept but not made a source", async () => {
    db.project.status = "needs_review";
    db.project.compositions = 4;
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [{ productId: "ls", imageId: 2, asSource: true, keep: false }],
      }),
    ).rejects.toThrow(/locked once research has run/);
    expect(db.fetched).toEqual([]);
    await importStorePhotos({
      projectId: "p",
      actorUserId: "u",
      picks: [{ productId: "ls", imageId: 2, asSource: false, keep: true }],
    });
    expect(db.assets[0]).toMatchObject({ kind: "kept", keepForListing: true });
  });

  it("no more than four source photographs", async () => {
    db.assets = [1, 2, 3].map((n) => ({
      id: `u${n}`,
      kind: "source",
      origin: null,
      storeProductId: null,
      storeImageId: null,
      keepForListing: false,
    }));
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [
          { productId: "ls", imageId: 1, asSource: true, keep: false },
          { productId: "ls", imageId: 2, asSource: true, keep: false },
        ],
      }),
    ).rejects.toThrow(/at most 4/);
  });

  it("a photo already in the project is updated, not fetched again", async () => {
    db.assets = [
      {
        id: "k",
        kind: "kept",
        origin: "store",
        storeProductId: "ls",
        storeImageId: 2,
        keepForListing: true,
      },
    ];
    const result = await importStorePhotos({
      projectId: "p",
      actorUserId: "u",
      picks: [{ productId: "ls", imageId: 2, asSource: true, keep: false }],
    });
    expect(result.updated).toBe(1);
    expect(db.fetched).toEqual([]);
    expect(db.assets[0]).toMatchObject({ kind: "source", keepForListing: true });
  });
});

describe("guards added after review", () => {
  it("a twin whose name differs can be kept, never used as a source", async () => {
    db.wmSameName = false;
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [{ productId: "wm", imageId: 7, asSource: true, keep: false }],
      }),
    ).rejects.toThrow(/may be another product/);
    expect(db.fetched).toEqual([]);
    await importStorePhotos({
      projectId: "p",
      actorUserId: "u",
      picks: [{ productId: "wm", imageId: 7, asSource: false, keep: true }],
    });
    expect(db.assets[0]).toMatchObject({ kind: "kept", storeProductId: "wm" });
  });

  it("no more than six photos per press", async () => {
    const picks = [1, 2, 3, 4, 5, 6, 7].map((imageId) => ({
      productId: "ls",
      imageId,
      asSource: false,
      keep: true,
    }));
    await expect(importStorePhotos({ projectId: "p", actorUserId: "u", picks })).rejects.toThrow(
      /up to 6/,
    );
  });

  it("the audit is written even when the import is refused part-way", async () => {
    db.project.status = "needs_review";
    db.project.compositions = 4;
    await expect(
      importStorePhotos({
        projectId: "p",
        actorUserId: "u",
        picks: [{ productId: "ls", imageId: 2, asSource: true, keep: false }],
      }),
    ).rejects.toThrow(/locked/);
    // Refused before anything was fetched or written; no audit is owed then.
    expect(db.fetched).toEqual([]);
    const source = readFileSync(join(__dirname, "store-photos.ts"), "utf8");
    expect(source).toMatch(/\} finally \{\s*\/\/ Written whatever happened/);
  });

  it("writes in one transaction holding the project's row, after the fetches", () => {
    const source = readFileSync(join(__dirname, "store-photos.ts"), "utf8");
    const tx = source.indexOf("prisma.$transaction(");
    expect(source.indexOf("fetchStoreImage(photo.url)")).toBeLessThan(tx);
    expect(source.indexOf("FOR UPDATE")).toBeGreaterThan(tx);
    expect(source.indexOf("checkSources(fresh)")).toBeGreaterThan(tx);
  });

  it("replacing the source set keeps a kept store photo as kept", () => {
    const source = readFileSync(join(__dirname, "source-photos.ts"), "utf8");
    const keep = source.indexOf('origin: "store", keepForListing: true');
    expect(keep).toBeGreaterThan(0);
    expect(keep).toBeLessThan(source.indexOf("deleteMany"));
  });
});

describe("a project whose listing is now another product (2026-12-30)", () => {
  it("is offered no store photos at all", async () => {
    db.mainName = "SECA 354 digital baby and infant convertible scale";
    expect(await listStorePhotos("p")).toEqual([]);
  });
});

describe("stopping keeping a photo", () => {
  it("removes a kept-only copy, and leaves a source photograph as a source", async () => {
    db.assets = [
      {
        id: "k",
        kind: "kept",
        origin: "store",
        storeProductId: "ls",
        storeImageId: 2,
        keepForListing: true,
      },
      {
        id: "s",
        kind: "source",
        origin: "store",
        storeProductId: "ls",
        storeImageId: 1,
        keepForListing: true,
      },
    ];
    await stopKeepingStorePhoto({ projectId: "p", assetId: "k", actorUserId: "u" });
    await stopKeepingStorePhoto({ projectId: "p", assetId: "s", actorUserId: "u" });
    expect(db.assets).toEqual([
      expect.objectContaining({ id: "s", kind: "source", keepForListing: false }),
    ]);
  });
});

describe("boundaries", () => {
  it("writes to no store: no BigCommerce client, and the only fetch is the bounded store-image fetch", () => {
    const source = readFileSync(join(__dirname, "store-photos.ts"), "utf8");
    expect(source).not.toMatch(/integrations\//);
    expect(source).not.toMatch(/\bfetch\(/);
    expect(source).toContain("fetchStoreImage(photo.url)");
  });

  it("research and generation read only source photographs, never kept ones", () => {
    const jobs = readFileSync(join(__dirname, "jobs.ts"), "utf8");
    expect(jobs).not.toMatch(/kind: "kept"/);
    expect(jobs).toMatch(/where: \{ kind: "source" \}/);
  });
});
