/**
 * Store photos in Product Studio (product owner, 2026-12-29).
 *
 * A listing's own photos, and those of the same SKU on another store, can be
 * brought into a project instead of being copied between stores:
 *
 * - as an authoritative source photograph, the sample research and every
 *   generated image work from, under the same rules as an upload: up to four,
 *   and only until research has run;
 * - as a photo to keep, one of the product's images beside the generated
 *   compositions. A kept photo that is not a source is stored as kind "kept",
 *   which research and generation never read, and can be added at any time.
 *
 * The photo is fetched from the store's own image host only (the bounds of
 * `fetchStoreImage`) and held as a copy; nothing is written to any store here.
 * A photo can come only from the project's linked listing or one of its twins
 * on another store, never from an arbitrary product.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { requireFeature } from "@/server/services/feature-flags";

import { fetchStoreImage, isStoreImageHost } from "./bulk";
import { prepareProductStudioIntake, ProductStudioInputError } from "./index";
import { MAX_SOURCE_PHOTOS, sourcePhotosLocked } from "./source-photos";
import { projectMatchesListing } from "./listing-identity";
import { getStoreListings } from "./store-listings";

/** The most photos one project keeps that are not also source photographs. */
export const MAX_KEPT_PHOTOS = 12;

/** The most photos brought in by one press, so one request stays short. */
export const MAX_PICKS_PER_SUBMIT = 6;

export type StorePhoto = {
  productId: string;
  storeName: string | null;
  imageId: number;
  /** The size fetched when the photo is brought in. */
  url: string;
  /** A small size for the picker, from the same store host. */
  thumbnailUrl: string;
  description: string | null;
  isThumbnail: boolean;
  /** Set when the photo is already in the project. */
  assetId: string | null;
  asSource: boolean;
  kept: boolean;
};

export type StorePhotoListing = {
  productId: string;
  storeName: string | null;
  linked: boolean;
  /**
   * The listing's name agrees with the linked listing's. A twin whose name
   * differs may be another product sharing the SKU: its photos may be kept,
   * never used as an authoritative source.
   */
  sameName: boolean;
  photos: StorePhoto[];
};

type RawImage = Record<string, unknown>;

/** The images of a listing from its synced BigCommerce payload, store hosts only. */
export function storeImagesOf(
  metadata: unknown,
): Omit<StorePhoto, "productId" | "storeName" | "assetId" | "asSource" | "kept">[] {
  const raw =
    metadata && typeof metadata === "object" ? (metadata as Record<string, unknown>).bcRaw : null;
  const images =
    raw && typeof raw === "object" ? (raw as Record<string, unknown>).images : undefined;
  if (!Array.isArray(images)) return [];
  const out: ReturnType<typeof storeImagesOf> = [];
  for (const value of images) {
    if (!value || typeof value !== "object") continue;
    const image = value as RawImage;
    if (typeof image.id !== "number") continue;
    const url = [image.url_zoom, image.url_standard].find(
      (candidate): candidate is string =>
        typeof candidate === "string" && isStoreImageHost(candidate),
    );
    if (!url) continue;
    const thumbnailUrl =
      [image.url_thumbnail, image.url_tiny, image.url_standard].find(
        (candidate): candidate is string =>
          typeof candidate === "string" && isStoreImageHost(candidate),
      ) ?? url;
    out.push({
      imageId: image.id,
      url,
      thumbnailUrl,
      description:
        typeof image.description === "string" && image.description.trim()
          ? image.description.trim().slice(0, 200)
          : null,
      isThumbnail: image.is_thumbnail === true,
    });
  }
  // The listing's main image first, then the store's order.
  return out.sort((a, b) => Number(b.isThumbnail) - Number(a.isThumbnail));
}

/** The photos of the linked listing and its twins, with what is already in the project. */
export async function listStorePhotos(projectId: string): Promise<StorePhotoListing[]> {
  const project = await prisma.productStudioProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      productId: true,
      title: true,
      confirmedTitle: true,
      assets: {
        // A store photo set aside when the project was started again
        // (2026-12-31) is not "already in the project": it can be brought in
        // again, as a new row, from the listing.
        where: { origin: "store", kind: { not: "superseded" } },
        select: {
          id: true,
          kind: true,
          storeProductId: true,
          storeImageId: true,
          keepForListing: true,
        },
      },
    },
  });
  if (!project?.productId) return [];
  const listings = await getStoreListings({ projectId, productId: project.productId });
  if (listings.length === 0) return [];
  // A project whose main listing is now another product is offered none of
  // its photos, nor its twins'.
  if (!projectMatchesListing(project, listings[0]!.name)) return [];
  const products = await prisma.product.findMany({
    where: { id: { in: listings.map((l) => l.productId) } },
    select: { id: true, metadata: true },
  });
  return listings.map((listing) => {
    const metadata = products.find((p) => p.id === listing.productId)?.metadata;
    return {
      productId: listing.productId,
      storeName: listing.storeName,
      linked: listing.linked,
      sameName: listing.sameName,
      photos: storeImagesOf(metadata).map((image) => {
        const asset = project.assets.find(
          (a) => a.storeProductId === listing.productId && a.storeImageId === image.imageId,
        );
        return {
          ...image,
          productId: listing.productId,
          storeName: listing.storeName,
          assetId: asset?.id ?? null,
          asSource: asset?.kind === "source",
          kept: asset?.keepForListing ?? false,
        };
      }),
    };
  });
}

export type StorePhotoPick = {
  productId: string;
  imageId: number;
  asSource: boolean;
  keep: boolean;
};

/** "productId:imageId" form values into picks, merging the two checkboxes. */
export function parseStorePhotoPicks(
  sourceValues: string[],
  keepValues: string[],
): StorePhotoPick[] {
  const picks = new Map<string, StorePhotoPick>();
  const read = (value: string, role: "asSource" | "keep") => {
    const match = /^([A-Za-z0-9_-]{1,64}):(\d{1,12})$/.exec(value.trim());
    if (!match) return;
    const key = `${match[1]}:${match[2]}`;
    const pick = picks.get(key) ?? {
      productId: match[1]!,
      imageId: Number(match[2]),
      asSource: false,
      keep: false,
    };
    pick[role] = true;
    picks.set(key, pick);
  };
  for (const value of sourceValues) read(value, "asSource");
  for (const value of keepValues) read(value, "keep");
  return [...picks.values()];
}

type ImportResult = {
  added: number;
  updated: number;
  failed: { imageId: number; reason: string }[];
};

/**
 * Brings the picked store photos into the project. A photo already in the
 * project is not fetched again; its keep mark is updated, and it becomes a
 * source only under the same rules as a new one.
 *
 * Two steps: every photo is fetched and checked first, writing nothing; then
 * one transaction, holding the project's row, checks the research lock and
 * the source count again and writes. A research queued, or another photo
 * added, while the photos were being fetched is seen there.
 */
export async function importStorePhotos(args: {
  projectId: string;
  actorUserId: string;
  picks: StorePhotoPick[];
}): Promise<ImportResult> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const picks = args.picks.filter((pick) => pick.asSource || pick.keep);
  if (picks.length === 0) {
    throw new ProductStudioInputError("Tick a photo as a source photograph, to keep, or both.");
  }
  if (picks.length > MAX_PICKS_PER_SUBMIT) {
    throw new ProductStudioInputError(
      `Bring in up to ${MAX_PICKS_PER_SUBMIT} photos at a time; ${picks.length} were ticked.`,
    );
  }
  const project = await prisma.productStudioProject.findUnique({
    where: { id: args.projectId },
    select: {
      id: true,
      title: true,
      shortDescription: true,
      status: true,
      _count: { select: { compositions: true } },
      assets: {
        where: { kind: { in: ["source", "kept"] } },
        select: {
          id: true,
          kind: true,
          storeProductId: true,
          storeImageId: true,
          keepForListing: true,
        },
      },
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  // The lock and the source count, checked before anything is fetched and
  // again, holding the project's row, before anything is written.
  const checkSources = (fresh: {
    status: string;
    _count: { compositions: number };
    assets: { kind: string; storeProductId: string | null; storeImageId: number | null }[];
  }) => {
    const locked = sourcePhotosLocked({
      status: fresh.status,
      compositionCount: fresh._count.compositions,
    });
    const newSources = picks.filter(
      (pick) =>
        pick.asSource &&
        fresh.assets.find(
          (a) => a.storeProductId === pick.productId && a.storeImageId === pick.imageId,
        )?.kind !== "source",
    );
    if (newSources.length > 0 && locked) {
      throw new ProductStudioInputError(
        "Source photographs are locked once research has run. Photos can still be kept for the product.",
      );
    }
    const sources = fresh.assets.filter((a) => a.kind === "source").length;
    if (sources + newSources.length > MAX_SOURCE_PHOTOS) {
      throw new ProductStudioInputError(
        `A project holds at most ${MAX_SOURCE_PHOTOS} source photographs; this one has ${sources}.`,
      );
    }
  };
  checkSources(project);
  const listings = await listStorePhotos(project.id);
  const offered = new Map<string, { photo: StorePhoto; listing: StorePhotoListing }>(
    listings.flatMap((listing) =>
      listing.photos.map(
        (photo) => [`${photo.productId}:${photo.imageId}`, { photo, listing }] as const,
      ),
    ),
  );
  for (const pick of picks) {
    const found = offered.get(`${pick.productId}:${pick.imageId}`);
    if (!found) {
      throw new ProductStudioInputError(
        "A photo can come only from this project's listing or the same SKU on another store.",
      );
    }
    if (pick.asSource && !found.listing.sameName) {
      throw new ProductStudioInputError(
        `The ${found.listing.storeName ?? "other"} listing's name differs from this project's, so it may be another product. Its photos can be kept, not used as source photographs.`,
      );
    }
  }
  const result: ImportResult = { added: 0, updated: 0, failed: [] };
  try {
    // Step 1: fetch and check each photo not yet in the project. No writes.
    const fetchedByKey = new Map<
      string,
      Awaited<ReturnType<typeof prepareProductStudioIntake>>["prepared"][number]
    >();
    for (const pick of picks) {
      const key = `${pick.productId}:${pick.imageId}`;
      const { photo } = offered.get(key)!;
      if (photo.assetId) continue;
      const fetched = await fetchStoreImage(photo.url);
      if (!fetched.ok) {
        result.failed.push({ imageId: pick.imageId, reason: fetched.reason });
        continue;
      }
      // The intake's own checks (type, size, hash, thumbnail), with the
      // project's title and description, which already passed them.
      const { prepared } = await prepareProductStudioIntake({
        title: project.title,
        shortDescription: project.shortDescription,
        files: [
          new File([fetched.data], `store-${pick.imageId}.${fetched.fileName.split(".").pop()}`, {
            type: fetched.contentType,
          }),
        ],
      });
      fetchedByKey.set(key, prepared[0]!);
    }

    // Step 2: one transaction holding the project's row.
    await prisma.$transaction(
      async (tx) => {
        await tx.$queryRaw`SELECT id FROM product_studio_projects WHERE id = ${project.id} FOR UPDATE`;
        const fresh = await tx.productStudioProject.findUniqueOrThrow({
          where: { id: project.id },
          select: {
            status: true,
            _count: { select: { compositions: true } },
            assets: {
              where: { kind: { in: ["source", "kept"] } },
              select: {
                id: true,
                kind: true,
                storeProductId: true,
                storeImageId: true,
                keepForListing: true,
              },
            },
          },
        });
        checkSources(fresh);
        const existingFor = (pick: StorePhotoPick) =>
          fresh.assets.find(
            (a) => a.storeProductId === pick.productId && a.storeImageId === pick.imageId,
          );
        let kept = fresh.assets.filter((a) => a.kind === "kept").length;
        for (const pick of picks) {
          const existing = existingFor(pick);
          if (existing) {
            const toSource = pick.asSource && existing.kind !== "source";
            await tx.productStudioAsset.update({
              where: { id: existing.id },
              data: {
                keepForListing: pick.keep || existing.keepForListing,
                ...(toSource ? { kind: "source" as const } : {}),
              },
            });
            if (toSource && existing.kind === "kept") kept -= 1;
            result.updated += 1;
            continue;
          }
          const prepared = fetchedByKey.get(`${pick.productId}:${pick.imageId}`);
          if (!prepared) continue;
          if (!pick.asSource && kept >= MAX_KEPT_PHOTOS) {
            result.failed.push({
              imageId: pick.imageId,
              reason: `At most ${MAX_KEPT_PHOTOS} kept photos.`,
            });
            continue;
          }
          await tx.productStudioAsset.create({
            data: {
              ...prepared,
              projectId: project.id,
              kind: pick.asSource ? "source" : "kept",
              status: "uploaded",
              origin: "store",
              storeProductId: pick.productId,
              storeImageId: pick.imageId,
              keepForListing: pick.keep,
            },
          });
          if (!pick.asSource) kept += 1;
          result.added += 1;
        }
      },
      { timeout: 20_000 },
    );
    return result;
  } finally {
    // Written whatever happened, with what was done.
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.store_photos_imported",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: {
        picks: picks.map((p) => ({
          productId: p.productId,
          imageId: p.imageId,
          asSource: p.asSource,
          keep: p.keep,
        })),
        ...result,
      },
    });
  }
}

export type KeptStorePhoto = {
  assetId: string;
  storeName: string | null;
  asSource: boolean;
  hasThumbnail: boolean;
};

/**
 * The store photos this project keeps, from its own records: still listed
 * here when the store has since dropped the photo or the twin was retired.
 */
export async function listKeptStorePhotos(projectId: string): Promise<KeptStorePhoto[]> {
  const assets = await prisma.productStudioAsset.findMany({
    where: {
      projectId,
      origin: "store",
      OR: [{ kind: "kept" }, { keepForListing: true }],
    },
    select: { id: true, kind: true, storeProductId: true },
    orderBy: { createdAt: "asc" },
  });
  if (assets.length === 0) return [];
  const [products, withThumb] = await Promise.all([
    prisma.product.findMany({
      where: { id: { in: assets.map((a) => a.storeProductId).filter((id): id is string => !!id) } },
      select: { id: true, store: { select: { name: true } } },
    }),
    prisma.productStudioAsset.findMany({
      where: { id: { in: assets.map((a) => a.id) }, reportThumbnail: { not: null } },
      select: { id: true },
    }),
  ]);
  return assets.map((asset) => ({
    assetId: asset.id,
    storeName: products.find((p) => p.id === asset.storeProductId)?.store?.name ?? null,
    asSource: asset.kind === "source",
    hasThumbnail: withThumb.some((row) => row.id === asset.id),
  }));
}

/**
 * Stops keeping a store photo. One that is also a source stays as a source;
 * one kept only is removed from the project (it is a copy; the store's own
 * photo is untouched).
 */
export async function stopKeepingStorePhoto(args: {
  projectId: string;
  assetId: string;
  actorUserId: string;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const asset = await prisma.productStudioAsset.findFirst({
    where: { id: args.assetId, projectId: args.projectId, origin: "store" },
    select: { id: true, kind: true, storeProductId: true, storeImageId: true },
  });
  if (!asset) throw new ProductStudioInputError("That store photo is not in this project.");
  if (asset.kind === "kept") {
    await prisma.productStudioAsset.delete({ where: { id: asset.id } });
  } else {
    await prisma.productStudioAsset.update({
      where: { id: asset.id },
      data: { keepForListing: false },
    });
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.store_photo_unkept",
    entityType: "ProductStudioProject",
    entityId: args.projectId,
    afterData: {
      assetId: asset.id,
      storeProductId: asset.storeProductId,
      storeImageId: asset.storeImageId,
      removed: asset.kind === "kept",
    },
  });
}
