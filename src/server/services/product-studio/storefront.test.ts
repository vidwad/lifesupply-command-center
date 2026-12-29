/**
 * The Completed tab as a storefront (product owner, 2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  projects: [] as unknown[],
  categories: [] as { id: string; name: string; parentCategoryId: string | null }[],
  thumbs: new Set<string>(),
  where: undefined as unknown,
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findMany: async ({ where }: { where: unknown }) => {
        db.where = where;
        return db.projects;
      },
    },
    productStudioAsset: {
      findMany: async () => [...db.thumbs].map((id) => ({ id })),
    },
    category: {
      // The storefront reads its stores' categories in one query.
      findMany: async () => db.categories,
    },
  },
}));
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

import { productStudioProjectWhere } from "./index";
import {
  absoluteListingUrl,
  buildMenu,
  getCompletedStorefront,
  parseStorefrontSort,
  sortTiles,
  STOREFRONT_PAGE_SIZE,
  tileImageFor,
  topLevelOf,
  type StorefrontTile,
} from "./storefront";

const asset = (id: string, over: Record<string, unknown> = {}) => ({
  id,
  kind: "generated",
  compositionSlot: 1,
  revision: 1,
  publishedAt: new Date(),
  hasThumbnail: true,
  ...over,
});

describe("the tile's image", () => {
  it("is the chosen main image, else the published composition, else a photograph", () => {
    expect(
      tileImageFor({
        mainImageAssetId: "m",
        assets: [asset("a", { compositionSlot: 1 }), asset("m", { compositionSlot: 3 })],
      }),
    ).toBe("m");
    expect(
      tileImageFor({
        mainImageAssetId: null,
        assets: [
          asset("s", { kind: "source", publishedAt: null, compositionSlot: null }),
          asset("c3", { compositionSlot: 3 }),
          asset("c1r1", { compositionSlot: 1, revision: 1 }),
          asset("c1r2", { compositionSlot: 1, revision: 2 }),
        ],
      }),
    ).toBe("c1r2");
    expect(
      tileImageFor({
        mainImageAssetId: null,
        assets: [asset("s", { kind: "source", publishedAt: null, compositionSlot: null })],
      }),
    ).toBe("s");
  });

  it("never another seller's photograph", () => {
    expect(
      tileImageFor({
        mainImageAssetId: null,
        assets: [
          asset("seller", {
            kind: "source",
            publishedAt: null,
            compositionSlot: null,
            fromSeller: true,
          }),
        ],
      }),
    ).toBeNull();
  });

  it("only an asset with a stored thumbnail qualifies", () => {
    expect(
      tileImageFor({ mainImageAssetId: "m", assets: [asset("m", { hasThumbnail: false })] }),
    ).toBeNull();
  });
});

const tile = (over: Partial<StorefrontTile>): StorefrontTile => ({
  projectId: "p",
  title: "T",
  sku: null,
  storeId: "s1",
  storeName: "LifeSupply.ca",
  storeUrl: null,
  categoryId: null,
  categoryName: null,
  departmentId: null,
  departmentName: null,
  price: null,
  salePrice: null,
  priceFrom: false,
  imageAssetId: null,
  status: "approved",
  removed: false,
  listingState: null,
  updatedAt: new Date(0),
  createdAt: new Date(0),
  ...over,
});

describe("sorting and the menu", () => {
  const tiles = [
    tile({
      projectId: "a",
      title: "B gloves",
      price: 20,
      departmentName: "Wound",
      departmentId: "w",
      categoryId: "w1",
      categoryName: "Dressings",
    }),
    tile({
      projectId: "b",
      title: "A gauze",
      price: 30,
      salePrice: 10,
      departmentName: "Wound",
      departmentId: "w",
      categoryId: "w",
      categoryName: "Wound",
    }),
    tile({
      projectId: "c",
      title: "C syringe",
      price: null,
      departmentName: "Needles",
      departmentId: "n",
      categoryId: "n",
      categoryName: "Needles",
    }),
    tile({ projectId: "d", title: "D misc" }),
  ];

  it("sorts by the price a buyer pays, products with no price last", () => {
    expect(sortTiles(tiles, "price_asc").map((t) => t.projectId)).toEqual(["b", "a", "c", "d"]);
    expect(sortTiles(tiles, "price_desc").map((t) => t.projectId)).toEqual(["a", "b", "c", "d"]);
    expect(sortTiles(tiles, "name").map((t) => t.projectId)).toEqual(["b", "a", "c", "d"]);
  });

  it("groups by department A–Z with uncategorised last", () => {
    expect(sortTiles(tiles, "category").map((t) => t.projectId)).toEqual(["c", "a", "b", "d"]);
  });

  it("counts departments and their categories", () => {
    const { menu, uncategorised } = buildMenu(tiles);
    expect(uncategorised).toBe(1);
    expect(menu.map((m) => [m.name, m.count])).toEqual([
      ["Needles", 1],
      ["Wound", 2],
    ]);
    expect(menu[1]?.children).toEqual([{ id: "w1", name: "Dressings", count: 1 }]);
  });

  it("finds the top-level category and survives a cycle", () => {
    const cats = new Map([
      ["c", { parentCategoryId: "b" }],
      ["b", { parentCategoryId: "a" }],
      ["a", { parentCategoryId: null }],
      ["x", { parentCategoryId: "y" }],
      ["y", { parentCategoryId: "x" }],
    ]);
    expect(topLevelOf("c", cats)).toBe("a");
    expect(["x", "y"]).toContain(topLevelOf("x", cats));
  });

  it("an unknown sort falls back to recently updated", () => {
    expect(parseStorefrontSort("toString")).toBe("recent");
    expect(parseStorefrontSort("price_asc")).toBe("price_asc");
  });
});

describe("the storefront read", () => {
  const project = (i: number, over: Record<string, unknown> = {}) => ({
    id: `p${i}`,
    title: `Project ${i}`,
    confirmedTitle: null,
    status: "approved",
    mainImageAssetId: null,
    updatedAt: new Date(i * 1000),
    createdAt: new Date(i * 1000),
    assets: [
      {
        id: `img${i}`,
        kind: "generated",
        compositionSlot: 1,
        revision: 1,
        publishedAt: new Date(),
      },
    ],
    product: {
      name: `Product ${i}`,
      sku: `SKU-${i}`,
      url: `/product-${i}`,
      status: "active",
      deletedAt: null,
      categoryId: i % 2 ? "child" : "top2",
      store: { id: "s1", name: "LifeSupply.ca", url: "https://www.lifesupply.ca" },
      variants: [{ price: 10 + i, salePrice: null }],
    },
    ...over,
  });

  it("reads the Completed tab's own where clause, rolls categories up, and pages", async () => {
    db.projects = Array.from({ length: 60 }, (_, i) => project(i + 1));
    db.categories = [
      { id: "child", name: "Dressings", parentCategoryId: "top1" },
      { id: "top1", name: "Wound", parentCategoryId: null },
      { id: "top2", name: "Needles", parentCategoryId: null },
    ];
    db.thumbs = new Set(["img1"]);
    const result = await getCompletedStorefront({ filter: {}, sort: "price_asc", page: 1 });
    expect(db.where).toEqual(productStudioProjectWhere({ tab: "completed" }));
    expect(result.total).toBe(60);
    expect(result.tiles).toHaveLength(STOREFRONT_PAGE_SIZE);
    expect(result.pageCount).toBe(2);
    expect(result.tiles[0]).toMatchObject({
      projectId: "p1",
      price: 11,
      departmentName: "Wound",
      categoryName: "Dressings",
      imageAssetId: "img1",
      storeUrl: "https://www.lifesupply.ca/product-1",
    });
    expect(result.tiles[1]?.imageAssetId).toBeNull();
    expect(result.menu.map((m) => [m.name, m.count])).toEqual([
      ["Needles", 30],
      ["Wound", 30],
    ]);

    const wound = await getCompletedStorefront({
      filter: {},
      categoryId: "top1",
      sort: "name",
      page: 9,
    });
    expect(wound.total).toBe(30);
    expect(wound.page).toBe(1);
    const search = await getCompletedStorefront({
      filter: {},
      query: "sku-12",
      sort: "name",
      page: 1,
    });
    expect(search.tiles.map((t) => t.projectId)).toEqual(["p12"]);
  });

  it("builds only https listing addresses", () => {
    expect(absoluteListingUrl("https://www.lifesupply.ca/", "/a-b")).toBe(
      "https://www.lifesupply.ca/a-b",
    );
    expect(absoluteListingUrl(null, "https://x.example/p")).toBe("https://x.example/p");
    expect(absoluteListingUrl("http://www.lifesupply.ca", "/a")).toBeNull();
    expect(absoluteListingUrl("https://www.lifesupply.ca", "javascript:alert(1)")).toBeNull();
    expect(absoluteListingUrl("https://www.lifesupply.ca", "a-b")).toBeNull();
    expect(absoluteListingUrl("https://www.lifesupply.ca", null)).toBeNull();
  });

  it("reads only: no write, no store client, no full image bytes", () => {
    const source = readFileSync(join(__dirname, "storefront.ts"), "utf8");
    expect(source).not.toMatch(/reportThumbnail: true/);
    expect(source).not.toMatch(/\.(create|update|upsert|delete|deleteMany|updateMany)\(/);
    expect(source).not.toMatch(/integrations\/|bigcommerce/i);
    expect(source).not.toMatch(/\bdata: true/);
  });
});
