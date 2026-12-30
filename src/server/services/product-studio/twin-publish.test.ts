/**
 * Publishing a project's content to the same product on another store
 * (product owner, 2026-12-29). The store client, credentials and database are
 * mocked: nothing here reaches a store.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import { planTwinPublish, type TwinAsset } from "./twin-publish-plan";

const asset = (over: Partial<TwinAsset>): TwinAsset => ({
  id: "a",
  kind: "generated",
  compositionSlot: 1,
  revision: 1,
  status: "approved",
  fileName: "c1.jpg",
  contentType: "image/jpeg",
  bytes: 10,
  contentHash: "h",
  uploadApprovedAt: new Date(),
  publishedAt: new Date(),
  bigCommerceImageId: 101,
  origin: null,
  storeProductId: null,
  keepForListing: false,
  ...over,
});
const kept = (id: string, storeProductId: string) =>
  asset({
    id,
    kind: "kept",
    compositionSlot: null,
    origin: "store",
    storeProductId,
    keepForListing: true,
  });
const compositions = [
  { slot: 1, name: "Hero" },
  { slot: 2, name: "Angle" },
];
const trusted = new Set(["ls"]);

describe("what a linked listing would receive", () => {
  it("published compositions, kept photos from trusted listings, and the main description", () => {
    const plan = planTwinPublish({
      twinProductId: "wm",
      title: "Swabsticks",
      assets: [
        asset({ id: "c1" }),
        asset({ id: "c2", compositionSlot: 2, publishedAt: null }), // not on the main listing
        kept("k1", "ls"),
        kept("k2", "wm"), // the listing's own photo
        kept("k9", "us"), // from a listing that may be another product
        asset({ id: "s1", kind: "source", compositionSlot: null }),
      ],
      compositions,
      mainDescriptionHtml: "<p>Box of 250</p>",
      twinLogs: [],
      trustedPhotoSources: trusted,
    });
    expect(plan.images.map((i) => [i.assetId, i.source])).toEqual([
      ["c1", "composition"],
      ["k1", "kept_photo"],
    ]);
    expect(plan.images[0]?.altText).toBe("Swabsticks — Hero");
    expect(plan.descriptionHtml).toBe("<p>Box of 250</p>");
  });

  it("sends nothing twice, and replaces its own copy of an older revision", () => {
    const plan = planTwinPublish({
      twinProductId: "wm",
      title: "T",
      assets: [asset({ id: "c1r1", revision: 1 }), asset({ id: "c1r2", revision: 2 })],
      compositions,
      mainDescriptionHtml: "<p>x</p>",
      twinLogs: [
        { kind: "image", assetId: "c1r1", bigCommerceImageId: 555, requestPayload: {} },
        {
          kind: "description",
          assetId: null,
          bigCommerceImageId: null,
          requestPayload: { body: { description: "<p>x</p>" } },
        },
      ],
      trustedPhotoSources: trusted,
    });
    expect(plan.images).toHaveLength(1);
    expect(plan.images[0]).toMatchObject({ assetId: "c1r2", replacesImageId: 555 });
    expect(plan.descriptionHtml).toBeNull();
    expect(plan.alreadyThere.description).toBe(true);
  });

  it("after a restore of the linked listing, the content is due again", () => {
    const plan = planTwinPublish({
      twinProductId: "wm",
      title: "T",
      assets: [asset({ id: "c1" })],
      compositions,
      mainDescriptionHtml: null,
      twinLogs: [
        { kind: "image", assetId: "c1", bigCommerceImageId: 9, requestPayload: {} },
        { kind: "image", assetId: null, bigCommerceImageId: 9, requestPayload: { restore: true } },
      ],
      trustedPhotoSources: trusted,
    });
    expect(plan.images.map((i) => i.assetId)).toEqual(["c1"]);
  });

  it("the fingerprint covers all the content, sent or not, and changes when content changes", () => {
    const base = { twinProductId: "wm", title: "T", compositions, trustedPhotoSources: trusted };
    const one = planTwinPublish({
      ...base,
      mainDescriptionHtml: "<p>x</p>",
      assets: [asset({ id: "c1" })],
      twinLogs: [],
    });
    const sent = planTwinPublish({
      ...base,
      mainDescriptionHtml: "<p>x</p>",
      assets: [asset({ id: "c1" })],
      twinLogs: [{ kind: "image", assetId: "c1", bigCommerceImageId: 1, requestPayload: {} }],
    });
    const more = planTwinPublish({
      ...base,
      mainDescriptionHtml: "<p>x</p>",
      assets: [asset({ id: "c1" }), asset({ id: "c2", compositionSlot: 2 })],
      twinLogs: [],
    });
    const edited = planTwinPublish({
      ...base,
      mainDescriptionHtml: "<p>y</p>",
      assets: [asset({ id: "c1" })],
      twinLogs: [],
    });
    expect(sent.contentFingerprint).toBe(one.contentFingerprint);
    expect(more.contentFingerprint).not.toBe(one.contentFingerprint);
    expect(edited.contentFingerprint).not.toBe(one.contentFingerprint);
  });
});

// ---- The publish service, with every outside call mocked -----------------

type Link = { id: string; approvedAt: Date | null; approvedFingerprint: string | null };

const db = vi.hoisted(() => ({
  link: null as Link | null,
  held: false,
  rivals: 0,
  twin: null as Record<string, unknown> | null,
  twinLogs: [] as Record<string, unknown>[],
  logs: [] as Record<string, unknown>[],
  linkUpdates: [] as { data: Record<string, unknown> }[],
  assetUpdates: [] as unknown[],
  uploads: [] as { sortOrder: number; isThumbnail: boolean }[],
  deletes: [] as number[],
  descriptions: [] as string[],
  flagsOff: [] as string[],
  credentialStores: [] as string[],
  readStatus: 200,
  liveName: "Dynarex oral swabsticks box of 250",
  liveSku: "DYN1218" as string | null,
  failUploadAt: 0,
  retired: [] as unknown[],
  audits: [] as string[],
  links: 0,
  backlog: [] as string[],
  unlinked: 0,
  flagCalls: 0,
  offAfter: Infinity,
}));

const main = {
  id: "ls",
  name: "Dynarex Oral Swabsticks, box of 250",
  sku: "DYN 1218",
  storeId: "s1",
  sourceSystem: "bigcommerce",
  sourceId: "100",
  metadata: null,
  deletedAt: null,
  store: { name: "LifeSupply.ca" },
};

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findUnique: async () => ({
        id: "p",
        title: "Oral swabsticks",
        confirmedTitle: "Dynarex Oral Swabsticks",
        status: "approved",
        productId: "ls",
        product: main,
        assets: [],
        compositions: [{ slot: 1, name: "Hero", status: "generated" }],
      }),
      count: async () => db.rivals,
    },
    productStudioListing: {
      findUnique: async () => db.link,
      update: async (args: { data: Record<string, unknown> }) => {
        db.linkUpdates.push(args);
      },
      deleteMany: async () => {
        db.unlinked += 1;
        return { count: 1 };
      },
      updateMany: async ({ data }: { data: { publishingUntil: Date | null } }) => {
        if (data.publishingUntil === null) {
          db.held = false;
          return { count: 1 };
        }
        if (db.held) return { count: 0 };
        db.held = true;
        return { count: 1 };
      },
    },
    store: { findUnique: async () => ({ id: "s2", platform: "bigcommerce" }) },
    product: {
      findUnique: async () => db.twin,
      findMany: async () => [{ id: "us", name: "Walker wheel kit", sku: "ZZ-1" }],
    },
    productStudioAsset: {
      findMany: async () => [
        { ...asset({ id: "c1r2", revision: 2 }) },
        kept("k1", "ls"),
        kept("k9", "us"),
      ],
      findUnique: async () => ({ data: new Uint8Array([1, 2, 3]) }),
      update: async (args: unknown) => db.assetUpdates.push(args),
      updateMany: async (args: unknown) => db.assetUpdates.push(args),
    },
    productStudioPublishLog: {
      findMany: async () => db.twinLogs,
      create: async ({ data }: { data: Record<string, unknown> }) => {
        db.logs.push({ ...data, id: `log${db.logs.length}` });
        return { id: `log${db.logs.length - 1}` };
      },
      update: async ({ where, data }: { where: { id: string }; data: Record<string, unknown> }) => {
        Object.assign(db.logs.find((l) => l.id === where.id)!, data);
      },
    },
  },
}));
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string }) => db.audits.push(row.action),
}));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({
  requireFeature: vi.fn(),
  isFeatureOn: vi.fn(),
}));
vi.mock("@/server/logger", () => ({ logger: { error: vi.fn(), info: vi.fn(), warn: vi.fn() } }));
vi.mock("./publish-read", () => ({
  flagsBlockingPublish: async () => {
    db.flagCalls += 1;
    return db.flagCalls > db.offAfter ? ["external.writebacks"] : db.flagsOff;
  },
  lastPublishedDescriptionHtml: async () => "<p>Box of 250 swabsticks</p>",
}));
vi.mock("@/server/integrations/bigcommerce/store-credentials", () => ({
  resolveStoreCredentials: async (storeId: string) => {
    db.credentialStores.push(storeId);
    return { ok: true, credentials: { storeHash: "x" } };
  },
}));
vi.mock("@/server/services/products/store-removal", () => ({
  retireProductsRemovedFromStore: async (args: unknown) => db.retired.push(args),
}));
vi.mock("@/server/integrations/bigcommerce/catalog-publish", () => ({
  MAX_IMAGE_ALT_LENGTH: 255,
  buildDescriptionRequestPayload: (r: { html: string }) => ({
    method: "PUT",
    body: { description: r.html },
  }),
  buildImageDeleteRequestPayload: () => ({ method: "DELETE" }),
  buildImageRequestPayload: (r: unknown) => ({ method: "POST", request: r }),
  buildImageUpdateRequestPayload: () => ({ method: "PUT" }),
  updateBigCommerceProductImage: vi.fn(),
  deleteBigCommerceProductImage: async ({ imageId }: { imageId: number }) => {
    db.deletes.push(imageId);
    return { ok: true, response: null };
  },
  readBigCommerceProductContent: async () =>
    db.readStatus !== 200
      ? { ok: false, status: db.readStatus, message: "HTTP " + String(db.readStatus) }
      : {
          ok: true,
          snapshot: {
            name: db.liveName,
            sku: db.liveSku,
            description: "<p>old</p>",
            images: [
              { id: 1, isThumbnail: true, sortOrder: 0 },
              { id: 555, isThumbnail: false, sortOrder: 1 },
            ],
          },
        },
  uploadBigCommerceProductImage: async ({
    request,
  }: {
    request: { sortOrder: number; isThumbnail: boolean };
  }) => {
    db.uploads.push({ sortOrder: request.sortOrder, isThumbnail: request.isThumbnail });
    if (db.failUploadAt === db.uploads.length) {
      return { ok: false, status: 500, message: "store said no", response: null };
    }
    return { ok: true, imageId: 900 + db.uploads.length, response: {} };
  },
  writeBigCommerceProductDescription: async ({ html }: { html: string }) => {
    db.descriptions.push(html);
    return { ok: true, response: {} };
  },
}));

vi.mock("./twin-links", () => ({ linkTwinListing: async () => db.links++ }));
vi.mock("./twin-backlog", () => ({
  listTwinBacklog: async () =>
    db.backlog.map((projectId) => ({
      projectId,
      projectTitle: "Swabsticks " + projectId,
      sku: "DYN 1218",
      twinProductId: "wm",
    })),
}));

const { publishToTwinListing, copyTwinBacklog } = await import("./publish");
const SUPER = ["products.approve_bigcommerce_update"];
const run = (over: Partial<Parameters<typeof publishToTwinListing>[0]> = {}) =>
  publishToTwinListing({
    actorUserId: "u",
    actorPermissions: SUPER,
    projectId: "p",
    productId: "wm",
    approve: true,
    ...over,
  });

beforeEach(() => {
  db.link = { id: "L", approvedAt: null, approvedFingerprint: null };
  db.held = false;
  db.rivals = 0;
  db.twin = {
    id: "wm",
    name: "Dynarex oral swabsticks - box of 250",
    sku: "DYN1218",
    storeId: "s2",
    sourceSystem: "bigcommerce",
    sourceId: "200",
    metadata: null,
    deletedAt: null,
    store: { name: "WellmartMedical.com" },
  };
  db.twinLogs = [];
  db.logs = [];
  db.linkUpdates = [];
  db.assetUpdates = [];
  db.uploads = [];
  db.deletes = [];
  db.descriptions = [];
  db.flagsOff = [];
  db.credentialStores = [];
  db.readStatus = 200;
  db.liveName = "Dynarex oral swabsticks box of 250";
  db.liveSku = "DYN1218";
  db.failUploadAt = 0;
  db.retired = [];
  db.audits = [];
  db.links = 0;
  db.backlog = [];
  db.unlinked = 0;
  db.flagCalls = 0;
  db.offAfter = Infinity;
});

describe("publishing to a linked listing", () => {
  it("uses the linked listing's store, records the approval with its fingerprint, and writes after the store's own images", async () => {
    const result = await run();
    expect(result.status).toBe("succeeded");
    expect(db.credentialStores).toEqual(["s2"]);
    expect(db.linkUpdates).toHaveLength(1);
    expect(db.linkUpdates[0]?.data.approvedFingerprint).toEqual(expect.any(String));
    // c1r2 and the photo kept from the main listing; never the untrusted one.
    expect(db.uploads).toEqual([
      { sortOrder: 2, isThumbnail: false },
      { sortOrder: 3, isThumbnail: false },
    ]);
    expect(db.descriptions).toEqual(["<p>Box of 250 swabsticks</p>"]);
    expect(db.logs.map((l) => [l.productId, l.kind, l.status])).toEqual([
      ["wm", "image", "succeeded"],
      ["wm", "image", "succeeded"],
      ["wm", "description", "succeeded"],
    ]);
    expect(db.assetUpdates).toEqual([]);
    expect(db.held).toBe(false);
  });

  it("replaces only its own earlier copy, after the upload, keeping its place", async () => {
    db.twinLogs = [{ kind: "image", assetId: "c1r1", bigCommerceImageId: 555, requestPayload: {} }];
    // c1r1 is an earlier revision of slot 1 in the project's assets.
    const assets = (await import("@/server/db/client")).prisma.productStudioAsset as unknown as {
      findMany: () => Promise<unknown[]>;
    };
    const original = assets.findMany;
    assets.findMany = async () => [asset({ id: "c1r1" }), asset({ id: "c1r2", revision: 2 })];
    try {
      await run();
    } finally {
      assets.findMany = original;
    }
    expect(db.uploads[0]).toEqual({ sortOrder: 1, isThumbnail: false });
    expect(db.deletes).toEqual([555]);
  });

  it("stops at the first failure: nothing after it is sent, and the hold is released", async () => {
    db.failUploadAt = 1;
    const result = await run();
    expect(result.status).toBe("failed");
    expect(db.uploads).toHaveLength(1);
    expect(db.descriptions).toEqual([]);
    expect(db.logs.map((l) => l.status)).toEqual(["failed"]);
    expect(db.held).toBe(false);
  });

  it("a removed listing (404) is retired and nothing is sent", async () => {
    db.readStatus = 404;
    await expect(run()).rejects.toThrow(/no longer lists/);
    expect(db.retired).toHaveLength(1);
    expect(db.uploads).toEqual([]);
    expect(db.linkUpdates).toEqual([]);
    expect(db.held).toBe(false);
  });

  it("a second press while one runs is refused", async () => {
    db.held = true;
    await expect(run()).rejects.toThrow(/already running/);
    expect(db.uploads).toEqual([]);
  });

  it("an approval covers the content it was given for; new content asks again", async () => {
    db.link = { id: "L", approvedAt: new Date(), approvedFingerprint: "stale" };
    await expect(run({ approve: false })).rejects.toThrow(/changed since it was approved/);
    expect(db.uploads).toEqual([]);
  });

  it("refuses without the permission, with a switch off, unlinked, or unapproved; nothing is sent", async () => {
    await expect(run({ actorPermissions: [] })).rejects.toThrow(/permission/);
    db.flagsOff = ["external.writebacks"];
    await expect(run()).rejects.toThrow(/disabled/);
    db.flagsOff = [];
    db.link = null;
    await expect(run()).rejects.toThrow(/Link that listing/);
    db.link = { id: "L", approvedAt: null, approvedFingerprint: null };
    await expect(run({ approve: false })).rejects.toThrow(/approve/);
    expect(db.uploads).toEqual([]);
    expect(db.logs).toEqual([]);
  });

  it("refuses a listing that is not the same product on another store, or has its own project", async () => {
    db.twin = { ...db.twin!, storeId: "s1" };
    await expect(run()).rejects.toThrow(/not the same product/);
    db.twin = { ...db.twin!, storeId: "s2", sku: "OTHER-1" };
    await expect(run()).rejects.toThrow(/not the same product/);
    db.twin = { ...db.twin!, sku: "DYN1218" };
    db.rivals = 1;
    await expect(run()).rejects.toThrow(/project of its own/);
    expect(db.uploads).toEqual([]);
  });

  it("refuses when the project's own main listing is now another product", async () => {
    const name = main.name;
    main.name = "SECA 354 digital baby and infant convertible scale";
    try {
      await expect(run()).rejects.toThrow(/main listing is now a different product/);
    } finally {
      main.name = name;
    }
    expect(db.uploads).toEqual([]);
  });

  it("refuses when the live listing's name or SKU no longer matches, recording no approval", async () => {
    db.liveName = "Walker wheel replacement kit";
    await expect(run()).rejects.toThrow(/does not look like/);
    db.liveName = "Dynarex oral swabsticks box of 250";
    db.liveSku = "OTHER-9";
    await expect(run()).rejects.toThrow(/SKU is now/);
    db.liveSku = null;
    await expect(run()).rejects.toThrow(/SKU is now/);
    expect(db.held).toBe(false);
    expect(db.uploads).toEqual([]);
    expect(db.logs).toEqual([]);
    expect(db.linkUpdates).toEqual([]);
  });
});

describe("copying the backlog in batches (2026-12-30)", () => {
  const batch = (over: Partial<Parameters<typeof copyTwinBacklog>[0]> = {}) =>
    copyTwinBacklog({
      actorUserId: "u",
      actorPermissions: SUPER,
      targetStoreId: "s2",
      limit: 5,
      approve: true,
      ...over,
    });

  it("links and publishes each project in turn, up to the batch size", async () => {
    db.backlog = ["p", "p", "p"];
    const result = await batch({ limit: 2 });
    // The mock keeps no log rows between projects, so each one sends.
    expect(result.items.map((i) => i.status)).toEqual(["sent", "sent"]);
    expect(db.links).toBe(2);
    expect(db.audits).toContain("product_studio.twin_backlog_batch");
  });

  it("notes a refusal and goes on; stops at the first write that fails", async () => {
    db.backlog = ["p", "p"];
    db.rivals = 1;
    const refused = await batch();
    expect(refused.items.map((i) => i.status)).toEqual(["refused", "refused"]);
    expect(refused.stoppedBecause).toBe("done");
    db.rivals = 0;
    db.failUploadAt = 1;
    const failed = await batch();
    expect(failed.items.map((i) => i.status)).toEqual(["failed"]);
    expect(failed.stoppedBecause).toBe("write_failed");
  });

  it("needs the permission, the tick and the switches before anything", async () => {
    db.backlog = ["p"];
    await expect(batch({ actorPermissions: [] })).rejects.toThrow(/permission/);
    await expect(batch({ approve: false })).rejects.toThrow(/Tick the box/);
    db.flagsOff = ["product_studio.publish"];
    await expect(batch()).rejects.toThrow(/disabled/);
    expect(db.links).toBe(0);
    expect(db.uploads).toEqual([]);
  });

  it("a switch turned off during a batch stops it before the next project", async () => {
    db.backlog = ["p", "p", "p"];
    // Up front, then once per project inside publishToTwinListing and once in the loop.
    db.offAfter = 3;
    const result = await batch();
    expect(result.stoppedBecause).toBe("switched_off");
    expect(result.items).toHaveLength(1);
  });

  it("a link the batch made for a refused project is removed; a store must be named", async () => {
    db.backlog = ["p"];
    db.rivals = 1;
    db.link = null;
    const result = await batch();
    expect(result.items[0]?.status).toBe("refused");
    expect(db.unlinked).toBe(1);
    await expect(batch({ targetStoreId: "" })).rejects.toThrow(/Choose the store/);
  });
});
