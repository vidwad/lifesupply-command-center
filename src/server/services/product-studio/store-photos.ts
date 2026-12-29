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
import { getStoreListings } from "./store-listings";

/** The most photos one project keeps that are not also source photographs. */
export const MAX_KEPT_PHOTOS = 12;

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
      assets: {
        where: { origin: "store" },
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

/**
 * Brings the picked store photos into the project. A photo already in the
 * project is not fetched again; its keep mark is updated, and it becomes a
 * source only under the same rules as a new one.
 */
export async function importStorePhotos(args: {
  projectId: string;
  actorUserId: string;
  picks: StorePhotoPick[];
}): Promise<{ added: number; updated: number; failed: { imageId: number; reason: string }[] }> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const picks = args.picks.filter((pick) => pick.asSource || pick.keep);
  if (picks.length === 0) {
    throw new ProductStudioInputError("Tick a photo as a source photograph, to keep, or both.");
  }
  const project = await prisma.productStudioProject.findUnique({
    where: { id: args.projectId },
    select: {
      id: true,
      status: true,
      title: true,
      shortDescription: true,
      _count: { select: { compositions: true } },
      assets: {
        where: { kind: { in: ["source", "kept"] } },
        select: {
          id: true,
          kind: true,
          origin: true,
          storeProductId: true,
          storeImageId: true,
          keepForListing: true,
        },
      },
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  const listings = await listStorePhotos(project.id);
  const offered = new Map(
    listings.flatMap((listing) =>
      listing.photos.map((photo) => [`${photo.productId}:${photo.imageId}`, photo] as const),
    ),
  );
  const locked = sourcePhotosLocked({
    status: project.status,
    compositionCount: project._count.compositions,
  });
  let sources = project.assets.filter((a) => a.kind === "source").length;
  let kept = project.assets.filter((a) => a.kind === "kept").length;

  // Every check before any fetch or write, so a refusal changes nothing.
  for (const pick of picks) {
    if (!offered.has(`${pick.productId}:${pick.imageId}`)) {
      throw new ProductStudioInputError(
        "A photo can come only from this project's listing or the same SKU on another store.",
      );
    }
  }
  const newSources = picks.filter((pick) => {
    const existing = project.assets.find(
      (a) => a.storeProductId === pick.productId && a.storeImageId === pick.imageId,
    );
    return pick.asSource && existing?.kind !== "source";
  });
  if (newSources.length > 0 && locked) {
    throw new ProductStudioInputError(
      "Source photographs are locked once research has run. Photos can still be kept for the product.",
    );
  }
  if (sources + newSources.length > MAX_SOURCE_PHOTOS) {
    throw new ProductStudioInputError(
      `A project holds at most ${MAX_SOURCE_PHOTOS} source photographs; this one has ${sources}.`,
    );
  }

  let added = 0;
  let updated = 0;
  const failed: { imageId: number; reason: string }[] = [];
  for (const pick of picks) {
    const photo = offered.get(`${pick.productId}:${pick.imageId}`)!;
    const existing = project.assets.find(
      (a) => a.storeProductId === pick.productId && a.storeImageId === pick.imageId,
    );
    if (existing) {
      const toSource = pick.asSource && existing.kind !== "source";
      const keep = pick.keep || existing.keepForListing;
      await prisma.productStudioAsset.update({
        where: { id: existing.id },
        data: { keepForListing: keep, ...(toSource ? { kind: "source" as const } : {}) },
      });
      if (toSource) {
        sources += 1;
        kept -= 1;
      }
      updated += 1;
      continue;
    }
    if (!pick.asSource && kept >= MAX_KEPT_PHOTOS) {
      failed.push({ imageId: pick.imageId, reason: `At most ${MAX_KEPT_PHOTOS} kept photos.` });
      continue;
    }
    const fetched = await fetchStoreImage(photo.url);
    if (!fetched.ok) {
      failed.push({ imageId: pick.imageId, reason: fetched.reason });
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
    await prisma.productStudioAsset.create({
      data: {
        ...prepared[0]!,
        projectId: project.id,
        kind: pick.asSource ? "source" : "kept",
        status: "uploaded",
        origin: "store",
        storeProductId: pick.productId,
        storeImageId: pick.imageId,
        keepForListing: pick.keep,
      },
    });
    if (pick.asSource) sources += 1;
    else kept += 1;
    added += 1;
  }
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
      added,
      updated,
      failed,
    },
  });
  return { added, updated, failed };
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
