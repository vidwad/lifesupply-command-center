/**
 * The store listings card (product owner, 2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  products: [] as Record<string, unknown>[],
  logs: [] as { productId: string; kind: string; _count: { _all: number } }[],
  projects: [] as { id: string; productId: string }[],
  twinWhere: undefined as unknown,
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    product: {
      findUnique: async ({ where }: { where: { id: string } }) =>
        db.products.find((p) => p.id === where.id) ?? null,
      findMany: async ({
        where,
      }: {
        where: { sku: { in: string[] }; storeId?: { not: string } };
      }) => {
        db.twinWhere = where;
        return db.products.filter(
          (p) =>
            where.sku.in.includes(String(p.sku)) &&
            (!where.storeId || p.storeId !== where.storeId.not),
        );
      },
    },
    productStudioPublishLog: { groupBy: async () => db.logs },
    productStudioProject: { findMany: async () => db.projects },
  },
}));

import { getStoreListings, skuSpellings, twinAdvice, type ListingRow } from "./store-listings";

const product = (id: string, storeId: string, storeName: string, sku: string, over = {}) => ({
  id,
  name: `Gloves ${id}`,
  sku,
  url: `/gloves-${id}`,
  status: "active",
  imageCount: 1,
  descriptionLength: 200,
  storeId,
  store: { name: storeName, url: `https://www.${storeName.toLowerCase()}` },
  variants: [{ price: 20, salePrice: null }],
  ...over,
});

describe("finding the same SKU on another store", () => {
  it("covers spacing and punctuation spellings", () => {
    const forms = skuSpellings("DYND 11554");
    expect(forms).toContain("DYND 11554");
    expect(forms).toContain("DYND11554");
    expect(forms).toContain("DYND-11554");
    expect(skuSpellings("  ")).toEqual([]);
  });

  it("lists the linked listing first and twins on other stores, with what Studio published", async () => {
    db.products = [
      product("ls", "s1", "LifeSupply.ca", "DYN 1218", { imageCount: 2 }),
      product("wm", "s2", "WellmartMedical.com", "DYN1218", { status: "draft", imageCount: 5 }),
      product("dup", "s1", "LifeSupply.ca", "DYN-1218"),
      product("other", "s2", "WellmartMedical.com", "DYN 12180"),
    ];
    db.logs = [
      { productId: "ls", kind: "image", _count: { _all: 4 } },
      { productId: "ls", kind: "description", _count: { _all: 1 } },
    ];
    db.projects = [];
    const rows = await getStoreListings({ projectId: "p", productId: "ls" });
    expect(rows.map((r) => r.productId)).toEqual(["ls", "wm"]);
    expect(rows[0]).toMatchObject({
      linked: true,
      studioImagesPublished: 4,
      studioDescriptionPublished: true,
      storeUrl: "https://www.lifesupply.ca/gloves-ls",
    });
    expect(rows[1]).toMatchObject({ linked: false, listingState: "hidden", imageCount: 5 });
    expect(db.twinWhere).toMatchObject({ deletedAt: null, storeId: { not: "s1" } });
  });

  it("returns nothing for an unlinked project", async () => {
    expect(await getStoreListings({ projectId: "p", productId: null })).toEqual([]);
  });
});

describe("what the comparison suggests", () => {
  const row = (over: Partial<ListingRow>): ListingRow => ({
    productId: "x",
    storeId: "s",
    storeName: "S",
    name: "n",
    sku: "k",
    price: 1,
    salePrice: null,
    imageCount: 1,
    descriptionLength: 1,
    listingState: "live",
    storeUrl: null,
    linked: false,
    studioImagesPublished: 0,
    studioDescriptionPublished: false,
    otherProjectId: null,
    ...over,
  });
  it("a copy when the work is published to one listing only", () => {
    expect(twinAdvice(row({ studioImagesPublished: 3 }), row({}))).toMatch(/copy/);
  });
  it("store photos to bring in when the twin has more", () => {
    expect(twinAdvice(row({ imageCount: 1 }), row({ imageCount: 6 }))).toMatch(
      /source photographs/,
    );
  });
  it("one project rather than two", () => {
    expect(twinAdvice(row({}), row({ otherProjectId: "q" }))).toMatch(/Finish one/);
  });
});

describe("reads only", () => {
  it("has no write and no store client", () => {
    const source = readFileSync(join(__dirname, "store-listings.ts"), "utf8");
    expect(source).not.toMatch(/\.(create|update|upsert|delete|deleteMany|updateMany)\(/);
    expect(source).not.toMatch(/integrations\//);
  });
});
