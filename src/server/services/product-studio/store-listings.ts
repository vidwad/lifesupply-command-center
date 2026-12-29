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
import { prisma } from "@/server/db/client";
import { looseSkuKey } from "@/lib/sku-match";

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
  /** Studio images and description published to this listing, from the publish log. */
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

function absoluteUrl(storeUrl: string | null, path: string | null): string | null {
  if (!path) return null;
  if (/^https:\/\//i.test(path)) return path;
  if (!storeUrl || !/^https:\/\//i.test(storeUrl) || !path.startsWith("/")) return null;
  return `${storeUrl.replace(/\/+$/, "")}${path}`;
}

const LISTING_SELECT = {
  id: true,
  name: true,
  sku: true,
  url: true,
  status: true,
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
export async function getStoreListings(args: {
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
    prisma.productStudioPublishLog.groupBy({
      by: ["productId", "kind"],
      where: { productId: { in: ids }, status: "succeeded" },
      _count: { _all: true },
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
    const count = (kind: "image" | "description") =>
      logs.find((log) => log.productId === row.id && log.kind === kind)?._count._all ?? 0;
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
      storeUrl: absoluteUrl(row.store?.url ?? null, row.url),
      linked: index === 0,
      studioImagesPublished: count("image"),
      studioDescriptionPublished: count("description") > 0,
      otherProjectId: projects.find((p) => p.productId === row.id)?.id ?? null,
    };
  });
}

/**
 * What the comparison suggests for a twin listing, in plain words. Pure, so
 * the page and the tests agree.
 */
export function twinAdvice(linked: ListingRow, twin: ListingRow): string {
  const studioDone = linked.studioImagesPublished > 0 || linked.studioDescriptionPublished;
  const twinDone = twin.studioImagesPublished > 0 || twin.studioDescriptionPublished;
  if (twin.otherProjectId && !twinDone) {
    return "Has its own Studio project. Finish one and use it for both, rather than working twice.";
  }
  if (studioDone && !twinDone) {
    return "Studio work is published to the linked listing only. This listing needs a copy of it, not a new project.";
  }
  if (twin.imageCount > linked.imageCount + 1) {
    return "This listing has more store photos. They can be brought into this project as source photographs.";
  }
  if (twinDone && !studioDone) {
    return "Studio work is published here but not to the linked listing.";
  }
  return "Comparable to the linked listing.";
}
