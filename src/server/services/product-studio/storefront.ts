/**
 * The Completed tab as a storefront (product owner, 2026-12-29): finished
 * projects shown as products in a store, with the published photo, the
 * store price and the store category, a category menu with counts, sorting
 * and a grouped view by category.
 *
 * Reads only. It shows what the Command Center already holds from the store
 * sync (price, category, visibility) and from Product Studio (the image), and
 * never asks a store for anything. The where clause is the list's own, so the
 * storefront shows exactly the projects the Completed tab counts.
 *
 * The completed set is a few hundred to a few thousand small rows, so it is
 * read once and sorted, filtered and paged in memory; images are served from
 * the stored thumbnail, never the full file.
 */
import { prisma } from "@/server/db/client";

import { productStudioProjectWhere, type ListProjectsFilter } from "./index";

export const STOREFRONT_PAGE_SIZE = 48;

export const STOREFRONT_SORTS = {
  recent: "Recently updated",
  category: "Grouped by category",
  name: "Name A–Z",
  price_asc: "Price: low to high",
  price_desc: "Price: high to low",
  newest: "Newest first",
} as const;
export type StorefrontSort = keyof typeof STOREFRONT_SORTS;

export function parseStorefrontSort(value: string | undefined): StorefrontSort {
  return value != null && Object.hasOwn(STOREFRONT_SORTS, value)
    ? (value as StorefrontSort)
    : "recent";
}

export type StorefrontTile = {
  projectId: string;
  title: string;
  sku: string | null;
  storeId: string | null;
  storeName: string | null;
  /** The listing on the store, when the store and the product both give a URL. */
  storeUrl: string | null;
  categoryId: string | null;
  categoryName: string | null;
  /** The top-level category the menu groups this product under. */
  departmentId: string | null;
  departmentName: string | null;
  price: number | null;
  salePrice: number | null;
  /** True when the listing has more than one price, so the lowest is shown as "from". */
  priceFrom: boolean;
  imageAssetId: string | null;
  status: string;
  removed: boolean;
  /** "draft" (hidden) or "inactive" (not purchasable) on the store; null when live. */
  listingState: "hidden" | "not_purchasable" | null;
  updatedAt: Date;
  createdAt: Date;
};

export type StorefrontMenuEntry = {
  id: string;
  name: string;
  count: number;
  children: { id: string; name: string; count: number }[];
};

export type StorefrontResult = {
  tiles: StorefrontTile[];
  total: number;
  page: number;
  pageCount: number;
  stores: { id: string; name: string; count: number }[];
  menu: StorefrontMenuEntry[];
  uncategorised: number;
};

type ProjectRow = Awaited<ReturnType<typeof readCompleted>>[number];

/**
 * The image a tile shows: the one chosen as the listing's main image, else
 * the latest published composition (lowest slot first), else the first
 * authoritative photograph. Only assets with a stored thumbnail qualify, and
 * a photograph taken from another seller's listing never does: the tile reads
 * as the store listing, and that image was never ours to show as it.
 */
export function tileImageFor(project: {
  mainImageAssetId: string | null;
  assets: readonly {
    id: string;
    kind: string;
    compositionSlot: number | null;
    revision: number;
    publishedAt: Date | null;
    hasThumbnail: boolean;
    fromSeller?: boolean;
  }[];
}): string | null {
  const usable = project.assets.filter((asset) => asset.hasThumbnail);
  const main = usable.find((asset) => asset.id === project.mainImageAssetId);
  if (main) return main.id;
  const published = usable
    .filter((asset) => asset.kind === "generated" && asset.publishedAt)
    .sort(
      (a, b) =>
        (a.compositionSlot ?? 99) - (b.compositionSlot ?? 99) ||
        b.revision - a.revision ||
        a.id.localeCompare(b.id),
    );
  if (published[0]) return published[0].id;
  return usable.find((asset) => asset.kind === "source" && !asset.fromSeller)?.id ?? null;
}

/** The live listing's address: https only, from a stored https URL or the store's https URL and a path. */
export function absoluteListingUrl(storeUrl: string | null, path: string | null): string | null {
  if (!path) return null;
  if (/^https:\/\//i.test(path)) return path;
  if (!storeUrl || !/^https:\/\//i.test(storeUrl) || !path.startsWith("/")) return null;
  return `${storeUrl.replace(/\/+$/, "")}${path}`;
}

async function readCompleted(filter: ListProjectsFilter) {
  return prisma.productStudioProject.findMany({
    where: productStudioProjectWhere(filter),
    select: {
      id: true,
      title: true,
      confirmedTitle: true,
      status: true,
      mainImageAssetId: true,
      updatedAt: true,
      createdAt: true,
      product: {
        select: {
          name: true,
          sku: true,
          url: true,
          status: true,
          deletedAt: true,
          categoryId: true,
          store: { select: { id: true, name: true, url: true } },
          variants: { select: { price: true, salePrice: true } },
        },
      },
      // Small rows: which assets exist and whether each has a thumbnail.
      assets: {
        where: { OR: [{ publishedAt: { not: null } }, { kind: "source" }] },
        select: {
          id: true,
          kind: true,
          compositionSlot: true,
          revision: true,
          publishedAt: true,
          sellerCandidate: { select: { id: true } },
        },
      },
    },
  });
}

async function thumbnailIds(projectIds: readonly string[]): Promise<Set<string>> {
  if (projectIds.length === 0) return new Set();
  const rows = await prisma.productStudioAsset.findMany({
    where: {
      projectId: { in: [...projectIds] },
      reportThumbnail: { not: null },
      OR: [{ publishedAt: { not: null } }, { kind: "source" }],
    },
    select: { id: true },
  });
  return new Set(rows.map((row) => row.id));
}

function toTile(
  project: ProjectRow,
  withThumb: Set<string>,
  categories: Map<string, { name: string; parentCategoryId: string | null }>,
): StorefrontTile {
  const product = project.product;
  const prices = (product?.variants ?? []).map((v) => Number(v.price)).filter(Number.isFinite);
  const sales = (product?.variants ?? [])
    .map((v) => (v.salePrice == null ? null : Number(v.salePrice)))
    .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
  const price = prices.length > 0 ? Math.min(...prices) : null;
  const salePrice = sales.length > 0 ? Math.min(...sales) : null;
  // A category whose row is not held is treated as no category, in the menu
  // and in the grouped grid alike.
  const categoryId =
    product?.categoryId && categories.has(product.categoryId) ? product.categoryId : null;
  const department = categoryId ? topLevelOf(categoryId, categories) : null;
  return {
    projectId: project.id,
    title: project.confirmedTitle ?? product?.name ?? project.title,
    sku: product?.sku ?? null,
    storeId: product?.store?.id ?? null,
    storeName: product?.store?.name ?? null,
    storeUrl: absoluteListingUrl(product?.store?.url ?? null, product?.url ?? null),
    categoryId,
    categoryName: categoryId ? (categories.get(categoryId)?.name ?? null) : null,
    departmentId: department,
    departmentName: department ? (categories.get(department)?.name ?? null) : null,
    price,
    salePrice: salePrice != null && price != null && salePrice < price ? salePrice : null,
    priceFrom: new Set(prices).size > 1,
    imageAssetId: tileImageFor({
      mainImageAssetId: project.mainImageAssetId,
      assets: project.assets.map((asset) => ({
        ...asset,
        hasThumbnail: withThumb.has(asset.id),
        fromSeller: asset.sellerCandidate != null,
      })),
    }),
    status: project.status,
    removed: Boolean(product?.deletedAt),
    listingState:
      product?.status === "draft"
        ? "hidden"
        : product?.status === "inactive"
          ? "not_purchasable"
          : null,
    updatedAt: project.updatedAt,
    createdAt: project.createdAt,
  };
}

/** The top-level ancestor of a category, guarding against a cycle in synced data. */
export function topLevelOf(
  id: string,
  categories: Map<string, { parentCategoryId: string | null }>,
): string {
  let current = id;
  const seen = new Set<string>();
  for (;;) {
    const parent = categories.get(current)?.parentCategoryId;
    if (!parent || !categories.has(parent) || seen.has(parent)) return current;
    seen.add(current);
    current = parent;
  }
}

function effectivePrice(tile: StorefrontTile): number | null {
  return tile.salePrice ?? tile.price;
}

export function sortTiles(tiles: StorefrontTile[], sort: StorefrontSort): StorefrontTile[] {
  const byName = (a: StorefrontTile, b: StorefrontTile) =>
    a.title.localeCompare(b.title) || a.projectId.localeCompare(b.projectId);
  const byPrice = (dir: 1 | -1) => (a: StorefrontTile, b: StorefrontTile) => {
    const pa = effectivePrice(a);
    const pb = effectivePrice(b);
    // A product with no price goes last either way.
    if (pa == null || pb == null) return pa == null ? (pb == null ? byName(a, b) : 1) : -1;
    return (pa - pb) * dir || byName(a, b);
  };
  const copy = [...tiles];
  switch (sort) {
    case "name":
      return copy.sort(byName);
    case "price_asc":
      return copy.sort(byPrice(1));
    case "price_desc":
      return copy.sort(byPrice(-1));
    case "newest":
      return copy.sort((a, b) => b.createdAt.getTime() - a.createdAt.getTime() || byName(a, b));
    case "category":
      // Departments A–Z (by id within a name, so a name two stores share
      // stays two groups), uncategorised last, then category, then name.
      return copy.sort(
        (a, b) =>
          (a.departmentId == null ? 1 : 0) - (b.departmentId == null ? 1 : 0) ||
          (a.departmentName ?? "").localeCompare(b.departmentName ?? "") ||
          (a.departmentId ?? "").localeCompare(b.departmentId ?? "") ||
          (a.categoryName ?? "").localeCompare(b.categoryName ?? "") ||
          byName(a, b),
      );
    default:
      return copy.sort((a, b) => b.updatedAt.getTime() - a.updatedAt.getTime() || byName(a, b));
  }
}

/** The category menu: departments with their categories, counted over the given tiles. */
export function buildMenu(tiles: readonly StorefrontTile[]): {
  menu: StorefrontMenuEntry[];
  uncategorised: number;
} {
  const departments = new Map<string, StorefrontMenuEntry>();
  let uncategorised = 0;
  for (const tile of tiles) {
    if (!tile.departmentId || !tile.categoryId) {
      uncategorised += 1;
      continue;
    }
    let entry = departments.get(tile.departmentId);
    if (!entry) {
      entry = { id: tile.departmentId, name: tile.departmentName ?? "—", count: 0, children: [] };
      departments.set(tile.departmentId, entry);
    }
    entry.count += 1;
    if (tile.categoryId !== tile.departmentId) {
      const child = entry.children.find((c) => c.id === tile.categoryId);
      if (child) child.count += 1;
      else entry.children.push({ id: tile.categoryId, name: tile.categoryName ?? "—", count: 1 });
    }
  }
  const menu = [...departments.values()].sort((a, b) => a.name.localeCompare(b.name));
  for (const entry of menu) entry.children.sort((a, b) => a.name.localeCompare(b.name));
  return { menu, uncategorised };
}

export async function getCompletedStorefront(args: {
  filter: Omit<ListProjectsFilter, "tab" | "sort" | "dir">;
  storeId?: string | null;
  /** A department or a category id; "none" for uncategorised. */
  categoryId?: string | null;
  query?: string | null;
  sort: StorefrontSort;
  page: number;
}): Promise<StorefrontResult> {
  const projects = await readCompleted({ ...args.filter, tab: "completed" });
  const categoryIds = [
    ...new Set(projects.map((p) => p.product?.categoryId).filter((id): id is string => !!id)),
  ];
  const storeIds = [
    ...new Set(projects.map((p) => p.product?.store?.id).filter((id): id is string => !!id)),
  ];
  // One read: the stores' categories (a few hundred rows), which hold every
  // ancestor, plus any category of these products kept without a store.
  const categories = new Map<string, { name: string; parentCategoryId: string | null }>();
  if (categoryIds.length > 0) {
    const rows = await prisma.category.findMany({
      where: { OR: [{ storeId: { in: storeIds } }, { id: { in: categoryIds } }] },
      select: { id: true, name: true, parentCategoryId: true },
    });
    for (const row of rows) categories.set(row.id, row);
  }
  const withThumb = await thumbnailIds(projects.map((p) => p.id));
  const all = projects.map((project) => toTile(project, withThumb, categories));

  const storeCounts = new Map<string, { id: string; name: string; count: number }>();
  // Two stores may share a top-level category name: only then, say which store.
  const idsByName = new Map<string, Set<string>>();
  for (const tile of all) {
    if (!tile.departmentId || !tile.departmentName) continue;
    const ids = idsByName.get(tile.departmentName) ?? new Set<string>();
    ids.add(tile.departmentId);
    idsByName.set(tile.departmentName, ids);
  }
  for (const tile of all) {
    if (
      tile.departmentName &&
      tile.storeName &&
      (idsByName.get(tile.departmentName)?.size ?? 0) > 1
    ) {
      tile.departmentName = `${tile.departmentName} (${tile.storeName})`;
    }
    if (!tile.storeId) continue;
    const entry = storeCounts.get(tile.storeId) ?? {
      id: tile.storeId,
      name: tile.storeName ?? "—",
      count: 0,
    };
    entry.count += 1;
    storeCounts.set(tile.storeId, entry);
  }
  const inStore = args.storeId ? all.filter((tile) => tile.storeId === args.storeId) : all;
  const needle = args.query?.trim().toLowerCase() ?? "";
  const searched = needle
    ? inStore.filter(
        (tile) =>
          tile.title.toLowerCase().includes(needle) ||
          (tile.sku ?? "").toLowerCase().includes(needle),
      )
    : inStore;
  // The menu counts what the store and the search leave, before the category.
  const { menu, uncategorised } = buildMenu(searched);
  const inCategory =
    args.categoryId === "none"
      ? searched.filter((tile) => !tile.categoryId)
      : args.categoryId
        ? searched.filter(
            (tile) => tile.categoryId === args.categoryId || tile.departmentId === args.categoryId,
          )
        : searched;

  const sorted = sortTiles(inCategory, args.sort);
  const pageCount = Math.max(1, Math.ceil(sorted.length / STOREFRONT_PAGE_SIZE));
  const page = Math.min(Math.max(1, Math.trunc(args.page) || 1), pageCount);
  return {
    tiles: sorted.slice((page - 1) * STOREFRONT_PAGE_SIZE, page * STOREFRONT_PAGE_SIZE),
    total: sorted.length,
    page,
    pageCount,
    stores: [...storeCounts.values()].sort((a, b) => a.name.localeCompare(b.name)),
    menu,
    uncategorised,
  };
}
