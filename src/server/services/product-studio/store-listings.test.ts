/**
 * The store listings card (product owner, 2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  products: [] as Record<string, unknown>[],
  logs: [] as {
    productId: string;
    kind: string;
    assetId: string | null;
    requestPayload: unknown;
  }[],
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
    productStudioPublishLog: { findMany: async () => db.logs },
    productStudioProject: { findMany: async () => db.projects },
  },
}));

import {
  getStoreListings,
  publishedNow,
  skuSpellings,
  twinAdvice,
  type ListingRow,
} from "./store-listings";

const product = (id: string, storeId: string, storeName: string, sku: string, over = {}) => ({
  id,
  name: `Gloves ${id}`,
  sku,
  url: `/gloves-${id}`,
  status: "active",
  deletedAt: null as Date | null,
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
      ...["a1", "a2", "a3", "a4", "a4"].map((assetId) => ({
        productId: "ls",
        kind: "image",
        assetId,
        requestPayload: {},
      })),
      { productId: "ls", kind: "description", assetId: null, requestPayload: {} },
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
    expect(rows[1]?.sameName).toBe(true);
  });

  it("a removed linked listing is badged and has no store link", async () => {
    db.products = [product("ls", "s1", "LifeSupply.ca", "X1", { deletedAt: new Date() })];
    db.logs = [];
    const [row] = await getStoreListings({ projectId: "p", productId: "ls" });
    expect(row).toMatchObject({ removed: true, storeUrl: null });
  });

  it("a twin with a different name is flagged", async () => {
    db.products = [
      product("ls", "s1", "LifeSupply.ca", "K9", { name: "Nitrile examination gloves large" }),
      product("wm", "s2", "WellmartMedical.com", "K9", { name: "Walker wheel replacement kit" }),
    ];
    const rows = await getStoreListings({ projectId: "p", productId: "ls" });
    expect(rows[1]?.sameName).toBe(false);
    expect(twinAdvice(rows[0]!, rows[1]!)).toMatch(/names differ/i);
  });

  it("returns nothing for an unlinked project", async () => {
    expect(await getStoreListings({ projectId: "p", productId: null })).toEqual([]);
  });
});

describe("what Studio has on a listing now", () => {
  const img = (assetId: string, restore = false) => ({
    productId: "x",
    kind: "image" as const,
    assetId,
    requestPayload: restore ? { restore: true } : {},
  });
  const desc = (restore = false) => ({
    productId: "x",
    kind: "description" as const,
    assetId: null,
    requestPayload: restore ? { restore: true } : {},
  });
  it("counts distinct images and ignores what a restore undid", () => {
    expect(publishedNow([img("a"), img("a"), img("b")])).toEqual({ images: 2, description: false });
    expect(publishedNow([img("a"), desc(), img("a", true), desc(true)])).toEqual({
      images: 0,
      description: false,
    });
    expect(publishedNow([img("a", true), img("c"), desc(true), desc()])).toEqual({
      images: 1,
      description: true,
    });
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
    removed: false,
    sameName: true,
    studioImagesPublished: 0,
    studioDescriptionPublished: false,
    otherProjectId: null,
    ...over,
  });
  it("says when Studio work is published to the linked listing only", () => {
    expect(twinAdvice(row({ studioImagesPublished: 3 }), row({}))).toMatch(/linked listing only/);
  });
  it("says how many store photos each has, including one against none", () => {
    expect(twinAdvice(row({ imageCount: 1 }), row({ imageCount: 6 }))).toBe(
      "This listing has 6 store photos; the linked listing has 1.",
    );
    expect(twinAdvice(row({ imageCount: 0 }), row({ imageCount: 1 }))).toMatch(
      /has 1 store photo;/,
    );
    expect(twinAdvice(row({ imageCount: 2 }), row({ imageCount: 3 }))).toMatch(/Comparable/);
  });
  it("says when the same work may be under way twice", () => {
    expect(twinAdvice(row({}), row({ otherProjectId: "q" }))).toMatch(/under way twice/);
  });
  it("names no action the page cannot take", () => {
    const all = [
      twinAdvice(row({ studioImagesPublished: 1 }), row({})),
      twinAdvice(row({}), row({ imageCount: 9 })),
      twinAdvice(row({}), row({ otherProjectId: "q" })),
    ].join(" ");
    expect(all).not.toMatch(/copy|brought into|Finish one/i);
  });
});

describe("reads only", () => {
  it("has no write and no store client", () => {
    const source = readFileSync(join(__dirname, "store-listings.ts"), "utf8");
    expect(source).not.toMatch(/\.(create|update|upsert|delete|deleteMany|updateMany)\(/);
    expect(source).not.toMatch(/integrations\//);
  });
});
