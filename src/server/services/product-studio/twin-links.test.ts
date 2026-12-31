/**
 * Linking the same product on another store to a project (2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  links: [] as { projectId: string; productId: string }[],
  listings: [] as Record<string, unknown>[],
  audits: [] as string[],
  taken: 0,
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findUnique: async () => ({
        id: "p",
        title: "T",
        confirmedTitle: null,
        productId: "ls",
        twinListings: db.links.map((l) => ({ productId: l.productId, approvedAt: null })),
        assets: [],
        compositions: [],
      }),
    },
    productStudioPublishLog: { findMany: async () => [] },
    productStudioListing: {
      upsert: async ({ create }: { create: { projectId: string; productId: string } }) => {
        db.links.push(create);
      },
      count: async () => db.taken,
      deleteMany: async ({ where }: { where: { productId: string } }) => {
        const before = db.links.length;
        db.links = db.links.filter((l) => l.productId !== where.productId);
        return { count: before - db.links.length };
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
vi.mock("./publish-read", () => ({ lastPublishedDescriptionHtml: async () => null }));
vi.mock("./store-listings", () => ({ getStoreListings: async () => db.listings }));

import { getTwinPanel, linkTwinListing, unlinkTwinListing } from "./twin-links";

const listing = (productId: string, over = {}) => ({
  productId,
  storeName: productId === "ls" ? "LifeSupply.ca" : "WellmartMedical.com",
  linked: productId === "ls",
  removed: false,
  sameName: true,
  ...over,
});

beforeEach(() => {
  db.links = [];
  db.audits = [];
  db.taken = 0;
  db.listings = [listing("ls"), listing("wm")];
});

describe("linking a twin listing", () => {
  it("links a same-named twin and plans for it, and unlinks it", async () => {
    await linkTwinListing({ projectId: "p", productId: "wm", actorUserId: "u" });
    expect(db.links).toEqual([{ projectId: "p", productId: "wm", linkedById: "u" }]);
    const [row] = await getTwinPanel("p");
    expect(row).toMatchObject({ productId: "wm", linked: true, blockedBecause: null });
    expect(row?.plan).toMatchObject({
      images: [],
      descriptionHtml: null,
      alreadyThere: { images: 0, description: false },
    });
    expect(row?.needsApproval).toBe(true);
    await unlinkTwinListing({
      projectId: "p",
      productId: "wm",
      actorUserId: "u",
      actorPermissions: ["admin.manage_roles"],
    });
    expect(db.links).toEqual([]);
    expect(db.audits).toEqual(["product_studio.twin_linked", "product_studio.twin_unlinked"]);
  });

  it("nothing can be linked when the project's main listing is now another product", async () => {
    db.listings = [
      listing("ls", { name: "SECA 354 digital baby and infant convertible scale" }),
      listing("wm"),
    ];
    const [row] = await getTwinPanel("p");
    expect(row?.blockedBecause).toMatch(/different product/);
    await expect(
      linkTwinListing({ projectId: "p", productId: "wm", actorUserId: "u" }),
    ).rejects.toThrow(/different product/);
  });

  it("a listing another project already linked cannot be linked again", async () => {
    db.taken = 1;
    await expect(
      linkTwinListing({ projectId: "p", productId: "wm", actorUserId: "u" }),
    ).rejects.toThrow(/already linked/);
    expect(db.links).toEqual([]);
  });

  it("a twin with a Studio project of its own cannot be linked", async () => {
    db.listings = [listing("ls"), listing("wm", { otherProjectId: "q" })];
    await expect(
      linkTwinListing({ projectId: "p", productId: "wm", actorUserId: "u" }),
    ).rejects.toThrow(/project of its own/);
  });

  it("refuses a listing that is not a twin, or one whose name differs", async () => {
    await expect(
      linkTwinListing({ projectId: "p", productId: "zz", actorUserId: "u" }),
    ).rejects.toThrow(/same SKU on another store/);
    db.listings = [listing("ls"), listing("wm", { sameName: false })];
    await expect(
      linkTwinListing({ projectId: "p", productId: "wm", actorUserId: "u" }),
    ).rejects.toThrow(/name differs/);
    expect(db.links).toEqual([]);
  });

  it("writes to no store", () => {
    const source = readFileSync(join(__dirname, "twin-links.ts"), "utf8");
    expect(source).not.toMatch(/integrations\//);
    expect(source).not.toMatch(/from "\.\/publish"/);
  });
});
