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
const compositions = [
  { slot: 1, name: "Hero" },
  { slot: 2, name: "Angle" },
];

describe("what a linked listing would receive", () => {
  it("published compositions, kept photos from elsewhere, and the main description", () => {
    const plan = planTwinPublish({
      twinProductId: "wm",
      title: "Swabsticks",
      assets: [
        asset({ id: "c1" }),
        asset({ id: "c2", compositionSlot: 2, publishedAt: null }), // not on the main listing
        asset({
          id: "k1",
          kind: "kept",
          compositionSlot: null,
          origin: "store",
          storeProductId: "ls",
          keepForListing: true,
        }),
        asset({
          id: "k2",
          kind: "kept",
          compositionSlot: null,
          origin: "store",
          storeProductId: "wm",
          keepForListing: true,
        }), // its own photo
        asset({
          id: "s1",
          kind: "source",
          compositionSlot: null,
          origin: null,
          keepForListing: false,
        }),
      ],
      compositions,
      mainDescriptionHtml: "<p>Box of 250</p>",
      twinLogs: [],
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
    });
    expect(plan.images.map((i) => i.assetId)).toEqual(["c1"]);
  });
});

// ---- The publish service, with every outside call mocked -----------------

const db = vi.hoisted(() => ({
  link: { id: "L", approvedAt: null as Date | null } as {
    id: string;
    approvedAt: Date | null;
  } | null,
  twin: null as Record<string, unknown> | null,
  logs: [] as Record<string, unknown>[],
  linkUpdates: [] as unknown[],
  assetUpdates: [] as unknown[],
  uploads: [] as { sortOrder: number; isThumbnail: boolean }[],
  descriptions: [] as string[],
  flagsOff: [] as string[],
  liveName: "Dynarex oral swabsticks box of 250",
  audits: [] as string[],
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
    },
    productStudioListing: {
      findUnique: async () => db.link,
      update: async (args: unknown) => db.linkUpdates.push(args),
    },
    product: { findUnique: async () => db.twin },
    productStudioAsset: {
      findMany: async () => [
        asset({ id: "c1" }),
        asset({
          id: "k1",
          kind: "kept",
          compositionSlot: null,
          origin: "store",
          storeProductId: "ls",
          keepForListing: true,
        }),
      ],
      findUnique: async () => ({ data: new Uint8Array([1, 2, 3]) }),
      update: async (args: unknown) => db.assetUpdates.push(args),
      updateMany: async (args: unknown) => db.assetUpdates.push(args),
    },
    productStudioPublishLog: {
      findMany: async () => [],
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
  flagsBlockingPublish: async () => db.flagsOff,
  lastPublishedDescriptionHtml: async () => "<p>Box of 250 swabsticks</p>",
}));
vi.mock("@/server/integrations/bigcommerce/store-credentials", () => ({
  resolveStoreCredentials: async () => ({ ok: true, credentials: { storeHash: "x" } }),
}));
vi.mock("@/server/services/products/store-removal", () => ({
  retireProductsRemovedFromStore: vi.fn(),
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
  deleteBigCommerceProductImage: vi.fn(async () => ({ ok: true, response: null })),
  updateBigCommerceProductImage: vi.fn(),
  readBigCommerceProductContent: async () => ({
    ok: true,
    snapshot: {
      name: db.liveName,
      sku: "DYN1218",
      description: "<p>old</p>",
      images: [{ id: 1, isThumbnail: true, sortOrder: 0 }],
    },
  }),
  uploadBigCommerceProductImage: async ({
    request,
  }: {
    request: { sortOrder: number; isThumbnail: boolean };
  }) => {
    db.uploads.push({ sortOrder: request.sortOrder, isThumbnail: request.isThumbnail });
    return { ok: true, imageId: 900 + db.uploads.length, response: {} };
  },
  writeBigCommerceProductDescription: async ({ html }: { html: string }) => {
    db.descriptions.push(html);
    return { ok: true, response: {} };
  },
}));

const { publishToTwinListing } = await import("./publish");
const SUPER = ["products.approve_bigcommerce_update"];

beforeEach(() => {
  db.link = { id: "L", approvedAt: null };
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
  db.logs = [];
  db.linkUpdates = [];
  db.assetUpdates = [];
  db.uploads = [];
  db.descriptions = [];
  db.flagsOff = [];
  db.liveName = "Dynarex oral swabsticks box of 250";
  db.audits = [];
});

describe("publishing to a linked listing", () => {
  it("records the approval, logs before each write, adds the images after the store's own, and writes the description", async () => {
    const result = await publishToTwinListing({
      actorUserId: "u",
      actorPermissions: SUPER,
      projectId: "p",
      productId: "wm",
      approve: true,
    });
    expect(result.status).toBe("succeeded");
    expect(db.linkUpdates).toHaveLength(1);
    expect(db.uploads).toEqual([
      { sortOrder: 1, isThumbnail: false },
      { sortOrder: 2, isThumbnail: false },
    ]);
    expect(db.descriptions).toEqual(["<p>Box of 250 swabsticks</p>"]);
    expect(db.logs.map((l) => [l.productId, l.kind, l.status])).toEqual([
      ["wm", "image", "succeeded"],
      ["wm", "image", "succeeded"],
      ["wm", "description", "succeeded"],
    ]);
    // The main listing's publish marks are never touched.
    expect(db.assetUpdates).toEqual([]);
    expect(db.audits).toContain("product_studio.twin_content_approved");
  });

  it("refuses without the permission, with a switch off, unlinked, or unapproved; nothing is sent", async () => {
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: [],
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/permission/);
    db.flagsOff = ["external.writebacks"];
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/disabled/);
    db.flagsOff = [];
    db.link = null;
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/Link that listing/);
    db.link = { id: "L", approvedAt: null };
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: false,
      }),
    ).rejects.toThrow(/approve/);
    expect(db.uploads).toEqual([]);
    expect(db.logs).toEqual([]);
  });

  it("refuses a listing that is not the same product on another store", async () => {
    db.twin = { ...db.twin!, storeId: "s1" };
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/not the same product/);
    db.twin = { ...db.twin!, storeId: "s2", sku: "OTHER-1" };
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/not the same product/);
    expect(db.uploads).toEqual([]);
  });

  it("refuses when the live listing no longer looks like the product", async () => {
    db.liveName = "Walker wheel replacement kit";
    await expect(
      publishToTwinListing({
        actorUserId: "u",
        actorPermissions: SUPER,
        projectId: "p",
        productId: "wm",
        approve: true,
      }),
    ).rejects.toThrow(/does not look like/);
    expect(db.uploads).toEqual([]);
    expect(db.logs).toEqual([]);
  });
});
