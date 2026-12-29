/**
 * Which store listings a Product Studio project belongs to, and how they
 * compare (product owner, 2026-12-29).
 *
 * The same product is often carried by more than one store: 17,982 SKUs were
 * listed on both LifeSupply.ca and WellmartMedical.com on December 29, 2026.
 * The project page shows the listing it is linked to and the same SKU in the
 * other stores, side by side: price, photos, description, visibility, and
 * what Product Studio has published to each. That comparison says whether a
 * listing needs work done, or only a copy of work already done for its twin.
 *
 * Reads only, from what the store sync and Product Studio already hold.
 */
import { cache } from "react";

import { prisma } from "@/server/db/client";
import { looseSkuKey } from "@/lib/sku-match";

import { listingMatchesProject } from "./listing-identity";
import { isRestorePayload } from "./restore-plan";
import { absoluteListingUrl } from "./storefront";

export type ListingRow = {
  productId: string;
  storeId: string | null;
  storeName: string | null;
  name: string;
  sku: string | null;
  price: number | null;
  salePrice: number | null;
  imageCount: number;
  descriptionLength: number;
  /** "live", "hidden" (not visible), or "not_purchasable", per the last sync. */
  listingState: "live" | "hidden" | "not_purchasable";
  storeUrl: string | null;
  /** True for the listing this project is linked to. */
  linked: boolean;
  /** The store no longer lists it (only ever the linked listing; twins are live). */
  removed: boolean;
  /** For a twin: its name agrees with the linked listing's, so it is likely the same product. */
  sameName: boolean;
  /**
   * Studio images and description on this listing now, from the publish log:
   * distinct images published since the last restore, and whether a
   * description was published since the last restore of it.
   */
  studioImagesPublished: number;
  studioDescriptionPublished: boolean;
  /** Another live Studio project for this listing, if one exists. */
  otherProjectId: string | null;
};

/**
 * The SKU spellings looked up for a twin. Nearly every twin shares the exact
 * SKU (17,894 of 17,982 pairs); the rest differ in spacing or punctuation,
 * which these forms cover without a scan of the catalogue. Only listings
 * whose SKU then reduces to the same letters and digits are kept.
 */
export function skuSpellings(sku: string): string[] {
  const trimmed = sku.trim();
  if (!trimmed) return [];
  const forms = new Set<string>([
    trimmed,
    trimmed.replace(/\s+/g, ""),
    trimmed.replace(/[\s_]+/g, "-"),
    trimmed.replace(/[-_]+/g, " "),
    trimmed.replace(/[-_\s]+/g, ""),
  ]);
  for (const form of [...forms]) {
    forms.add(form.toUpperCase());
    forms.add(form.toLowerCase());
  }
  return [...forms].filter(Boolean);
}

function listingStateOf(status: string): ListingRow["listingState"] {
  return status === "draft" ? "hidden" : status === "inactive" ? "not_purchasable" : "live";
}

type LogRow = {
  productId: string | null;
  kind: "image" | "description";
  assetId: string | null;
  requestPayload: unknown;
};

/**
 * What Studio has on a listing now, from its succeeded publish rows in the
 * order written. A restore undoes Studio's work on the listing, so it clears
 * what came before it of the same kind; publishing one draft twice counts once.
 */
export function publishedNow(rows: readonly LogRow[]): { images: number; description: boolean } {
  const images = new Set<string>();
  let description = false;
  for (const row of rows) {
    const restore = isRestorePayload(row.requestPayload);
    if (row.kind === "image") {
      if (restore) images.clear();
      else if (row.assetId) images.add(row.assetId);
    } else {
      description = !restore;
    }
  }
  return { images: images.size, description };
}

const LISTING_SELECT = {
  id: true,
  name: true,
  sku: true,
  url: true,
  status: true,
  deletedAt: true,
  imageCount: true,
  descriptionLength: true,
  storeId: true,
  store: { select: { name: true, url: true } },
  variants: { select: { price: true, salePrice: true } },
} as const;

/**
 * The linked listing first, then the same SKU on the other stores. Empty
 * when the project is not linked, or the listing has no SKU (then only the
 * linked listing is returned).
 */
// React's cache matches arguments by identity, so it is keyed on the two ids.
const cachedStoreListings = cache((projectId: string, productId: string | null) =>
  readStoreListings({ projectId, productId }),
);

export function getStoreListings(args: {
  projectId: string;
  productId: string | null;
}): Promise<ListingRow[]> {
  return cachedStoreListings(args.projectId, args.productId);
}

/**
 * Read once per request: the Store listings card, the twin controls and the
 * store photos panel all ask for the same rows on one page view.
 */
async function readStoreListings(args: {
  projectId: string;
  productId: string | null;
}): Promise<ListingRow[]> {
  if (!args.productId) return [];
  const linked = await prisma.product.findUnique({
    where: { id: args.productId },
    select: LISTING_SELECT,
  });
  if (!linked) return [];
  const key = looseSkuKey(linked.sku);
  const twins =
    linked.sku && key
      ? (
          await prisma.product.findMany({
            where: {
              id: { not: linked.id },
              deletedAt: null,
              sku: { in: skuSpellings(linked.sku) },
              // Another store's listing; a second listing in the same store is
              // a duplicate, not a twin.
              ...(linked.storeId ? { storeId: { not: linked.storeId } } : {}),
            },
            select: LISTING_SELECT,
            take: 10,
          })
        ).filter((row) => looseSkuKey(row.sku) === key)
      : [];
  const rows = [linked, ...twins];
  const ids = rows.map((row) => row.id);
  const [logs, projects] = await Promise.all([
    prisma.productStudioPublishLog.findMany({
      where: { productId: { in: ids }, status: "succeeded" },
      select: { productId: true, kind: true, assetId: true, requestPayload: true },
      orderBy: { createdAt: "asc" },
    }),
    prisma.productStudioProject.findMany({
      where: {
        productId: { in: ids },
        id: { not: args.projectId },
        status: { notIn: ["failed", "archived"] },
      },
      select: { id: true, productId: true },
      orderBy: { updatedAt: "desc" },
    }),
  ]);
  return rows.map((row, index) => {
    const prices = row.variants.map((v) => Number(v.price)).filter(Number.isFinite);
    const sales = row.variants
      .map((v) => (v.salePrice == null ? null : Number(v.salePrice)))
      .filter((v): v is number => v != null && Number.isFinite(v) && v > 0);
    const price = prices.length > 0 ? Math.min(...prices) : null;
    const sale = sales.length > 0 ? Math.min(...sales) : null;
    const studio = publishedNow(logs.filter((log) => log.productId === row.id));
    const removed = row.deletedAt != null;
    return {
      productId: row.id,
      storeId: row.storeId,
      storeName: row.store?.name ?? null,
      name: row.name,
      sku: row.sku,
      price,
      salePrice: sale != null && price != null && sale < price ? sale : null,
      imageCount: row.imageCount,
      descriptionLength: row.descriptionLength,
      listingState: listingStateOf(row.status),
      storeUrl: removed ? null : absoluteListingUrl(row.store?.url ?? null, row.url),
      linked: index === 0,
      removed,
      sameName: index === 0 || listingMatchesProject(row.name, linked.name).ok,
      studioImagesPublished: studio.images,
      studioDescriptionPublished: studio.description,
      otherProjectId: projects.find((p) => p.productId === row.id)?.id ?? null,
    };
  });
}

/**
 * What the comparison shows for a twin listing, in plain words: facts, not
 * actions this page cannot yet take. Pure, so the page and the tests agree.
 */
export function twinAdvice(linked: ListingRow, twin: ListingRow): string {
  if (!twin.sameName) {
    return "The names differ from the linked listing. Check it is the same product before using one for the other.";
  }
  if (linked.removed) {
    return "The linked listing has been removed from its store; this one is still listed.";
  }
  const studioDone = linked.studioImagesPublished > 0 || linked.studioDescriptionPublished;
  const twinDone = twin.studioImagesPublished > 0 || twin.studioDescriptionPublished;
  if (twin.otherProjectId && !twinDone) {
    return "Has its own Studio project, not yet published. The same work may be under way twice.";
  }
  if (studioDone && !twinDone) {
    return "Studio work is published to the linked listing only. This listing still shows the store's own content.";
  }
  if (
    twin.imageCount > linked.imageCount &&
    (linked.imageCount === 0 || twin.imageCount >= linked.imageCount + 2)
  ) {
    return `This listing has ${twin.imageCount} store photo${twin.imageCount === 1 ? "" : "s"}; the linked listing has ${linked.imageCount}. They can be brought in under Store photos.`;
  }
  if (twinDone && !studioDone) {
    return "Studio work is published here but not to the linked listing.";
  }
  return "Comparable to the linked listing.";
}
