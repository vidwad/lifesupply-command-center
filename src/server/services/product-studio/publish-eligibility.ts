/**
 * Product Studio publish eligibility — pure rules, no Prisma, no HTTP.
 *
 * Shared by the write service (to refuse) and the project page (to explain),
 * so the two can never disagree about what is required. Everything here is
 * a function of the rows passed in.
 *
 * What may be published (product owner, 2026-10-22):
 *   - a generated draft that a reviewer approved AND a Super Admin then
 *     marked "approved for upload", once per draft;
 *   - the full description, once a Super Admin marked it "approved for
 *     upload", once per project.
 * Internal approval alone publishes nothing. The upload mark alone publishes
 * nothing. Only the explicit publish action, under three flags and the
 * Super Admin-only permission, sends anything to the store.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { PERMISSIONS } from "@/lib/permissions";

import { MAX_IMAGE_ALT_LENGTH } from "@/server/integrations/bigcommerce/catalog-publish";

import { stripListingLinks } from "./listing-copy";
import { listingToHtml } from "./listing-format";

/**
 * All three must be on. external.writebacks is the platform gate for any
 * BigCommerce write; product_studio.publish is this capability's own; both
 * sit in the kill set, so tripping the kill switch stops this path.
 */
export const REQUIRED_PUBLISH_FLAGS = [
  FEATURE_FLAGS.PRODUCT_STUDIO,
  FEATURE_FLAGS.PRODUCT_STUDIO_PUBLISH,
  FEATURE_FLAGS.EXTERNAL_WRITEBACKS,
] as const;

/** Held by Super Admin and, since 2026-12-31, the Admin role (prisma/seed/auth.ts). */
export const PUBLISH_PERMISSION = PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE;

/** Batch sizes for copying the backlog to the other store (2026-12-30). */
export const TWIN_BACKLOG_BATCH_SIZES = [5, 10] as const;
export const MAX_TWIN_BACKLOG_BATCH = 10;

export function canUserPublish(user: { permissions: readonly string[] } | null | undefined) {
  return Boolean(user?.permissions.includes(PUBLISH_PERMISSION));
}

export type LinkedProduct = {
  id: string;
  name: string;
  sku: string | null;
  storeId: string | null;
  sourceSystem: string | null;
  sourceId: string | null;
  store?: { name: string } | null;
  /**
   * Set when the store no longer lists the product (store-removal.ts,
   * 2026-11-11): the publish read got a 404, or a full catalogue walk did not
   * return it. Such a product is no publish target.
   */
  deletedAt?: Date | null;
};

/** Why a product the store no longer lists cannot be published to. */
export function removedListingReason(product: {
  name: string;
  store?: { name: string } | null;
}): string {
  return (
    'Product "' +
    product.name +
    '" is no longer listed on ' +
    (product.store?.name ?? "its store") +
    ". The store removed the listing, so there is nothing to publish to. The images stay with " +
    "this project; if the item is still sold under another listing, start a new project from " +
    "that product."
  );
}

export type PublishTarget = {
  storeId: string;
  storeName: string | null;
  productId: string;
  productName: string;
  sku: string | null;
  /** The BigCommerce product id, as text. */
  sourceProductId: string;
};

/**
 * The store product this project would write to. A project links to a
 * catalogue product only through its optional product record, and that
 * record must have been synced from BigCommerce for a store with an id.
 */
export function resolvePublishTarget(product: LinkedProduct | null | undefined): {
  target: PublishTarget | null;
  reason: string | null;
} {
  if (!product) {
    return {
      target: null,
      reason:
        "This project is not linked to a catalogue product. Start a project from a product page " +
        "to publish to its store listing.",
    };
  }
  if (product.deletedAt) {
    return { target: null, reason: removedListingReason(product) };
  }
  if (!product.storeId) {
    return {
      target: null,
      reason: 'Product "' + product.name + '" has no store, so there is nowhere to publish to.',
    };
  }
  const system = product.sourceSystem?.trim().toLowerCase() ?? "";
  const sourceId = product.sourceId?.trim() ?? "";
  if (system !== "bigcommerce" || !sourceId) {
    return {
      target: null,
      reason:
        'Product "' +
        product.name +
        '" is not mapped to a BigCommerce product id, so it cannot be published to.',
    };
  }
  return {
    target: {
      storeId: product.storeId,
      storeName: product.store?.name ?? null,
      productId: product.id,
      productName: product.name,
      sku: product.sku,
      sourceProductId: sourceId,
    },
    reason: null,
  };
}

export type PublishableAsset = {
  id: string;
  kind: "source" | "generated" | "kept" | "superseded";
  compositionSlot: number | null;
  revision: number;
  status: string;
  fileName: string;
  contentType: string;
  bytes: number;
  contentHash: string;
  uploadApprovedAt: Date | null;
  publishedAt: Date | null;
  bigCommerceImageId?: number | null;
};

export type PublishCandidate =
  | {
      kind: "image";
      assetId: string;
      slot: number;
      revision: number;
      fileName: string;
      contentType: string;
      bytes: number;
      contentHash: string;
      altText: string;
      /**
       * The store image a previous revision of this slot put on the listing,
       * which this upload replaces (2026-10-26); null for a first publish.
       */
      replacesImageId: number | null;
      /** Uploaded as the listing's main image, first in order (2026-10-26). */
      isMainImage: boolean;
    }
  | {
      /** An already-published draft promoted to the listing's main image. */
      kind: "main_image";
      assetId: string;
      slot: number;
      revision: number;
      imageId: number;
    }
  | { kind: "description"; text: string; replaces: boolean };

/** What the synced store payload says about the listing's images. */
export type StoreImageState = { imageCount: number; thumbnailImageId: number | null };

/**
 * Which draft becomes the main image (product owner, 2026-10-26): the chosen
 * one if it is a latest approved draft; otherwise, when the store has no
 * image at all, the first draft being published; otherwise none, so the
 * store keeps its current main image.
 */
export function resolveMainImageAssetId(args: {
  mainImageAssetId: string | null;
  assets: readonly PublishableAsset[];
  store: StoreImageState;
  /** Assets about to be uploaded, in order. */
  uploading: readonly { assetId: string }[];
}): string | null {
  const latest = latestGeneratedBySlot(args.assets);
  if (args.mainImageAssetId) {
    const chosen = latest.find((asset) => asset.id === args.mainImageAssetId);
    if (chosen && chosen.status === "approved") return chosen.id;
  }
  if (args.store.imageCount === 0) return args.uploading[0]?.assetId ?? null;
  return null;
}

/**
 * The store image currently on the listing for a slot: the most recently
 * published revision that recorded an image id. Null when none was published.
 * A draft set aside when the project was started again (2026-12-31) counts:
 * its image is still on the store until the new one for the slot replaces it.
 */
export function liveImageIdForSlot(
  assets: readonly PublishableAsset[],
  slot: number,
): number | null {
  let latest: PublishableAsset | null = null;
  for (const asset of assets) {
    if (asset.kind !== "generated" && asset.kind !== "superseded") continue;
    if (asset.compositionSlot !== slot) continue;
    if (asset.bigCommerceImageId == null || !asset.publishedAt) continue;
    if (!latest || asset.publishedAt > latest.publishedAt!) latest = asset;
  }
  return latest?.bigCommerceImageId ?? null;
}

/**
 * Whether the description on the store differs from what would be sent now:
 * never published, or edited since (the comparison is on the HTML that was
 * last written, recorded in the publish log).
 */
export function descriptionNeedsPublish(args: {
  text: string;
  descriptionPublishedAt: Date | null;
  publishedDescriptionHtml: string | null;
}): boolean {
  if (!args.text) return false;
  if (!args.descriptionPublishedAt) return true;
  // Published but with no record of what was sent: nothing can be shown to
  // have changed, so it is not resent.
  if (args.publishedDescriptionHtml == null) return false;
  return args.publishedDescriptionHtml !== descriptionToHtml(args.text);
}

/** The latest revision of each generated slot, which is the only one that counts. */
export function latestGeneratedBySlot<T extends PublishableAsset>(assets: readonly T[]): T[] {
  const bySlot = new Map<number, T>();
  for (const asset of assets) {
    if (asset.kind !== "generated" || asset.compositionSlot == null) continue;
    const current = bySlot.get(asset.compositionSlot);
    if (!current || asset.revision > current.revision) bySlot.set(asset.compositionSlot, asset);
  }
  return [...bySlot.values()].sort((a, b) => a.compositionSlot! - b.compositionSlot!);
}

/** Whether a draft may carry the upload mark at all. */
export function assetCanBeMarked(
  asset: PublishableAsset,
  all: readonly PublishableAsset[],
): { ok: true } | { ok: false; reason: string } {
  if (asset.kind !== "generated" || asset.compositionSlot == null) {
    return { ok: false, reason: "Only generated draft images can be marked for upload." };
  }
  if (asset.status !== "approved") {
    return { ok: false, reason: "Approve the draft in review before marking it for upload." };
  }
  const latest = latestGeneratedBySlot(all).find(
    (item) => item.compositionSlot === asset.compositionSlot,
  );
  if (latest && latest.id !== asset.id) {
    return { ok: false, reason: "A newer revision of this composition exists; mark that one." };
  }
  if (asset.publishedAt) {
    return {
      ok: false,
      reason:
        "This draft has already been published. To change it, revise the image and mark the " +
        "new revision; publishing it replaces this one on the store.",
    };
  }
  return { ok: true };
}

export function buildImageAltText(args: { title: string; compositionName: string }): string {
  const text = (args.title.trim() + " — " + args.compositionName.trim()).trim();
  return text.length > MAX_IMAGE_ALT_LENGTH ? text.slice(0, MAX_IMAGE_ALT_LENGTH - 1) + "…" : text;
}

/**
 * Everything marked for upload and not yet published, in the order it will
 * be sent: images by slot, then the description.
 */
export function selectPublishItems(args: {
  project: {
    title: string;
    confirmedTitle: string | null;
    longDescription: string | null;
    descriptionUploadApprovedAt: Date | null;
    descriptionPublishedAt: Date | null;
  };
  assets: readonly PublishableAsset[];
  compositions: readonly { slot: number; name: string }[];
  /** The HTML last written to the store, from the publish log; null if none. */
  publishedDescriptionHtml?: string | null;
  /** The draft chosen as the main image; null keeps the store's, or defaults. */
  mainImageAssetId?: string | null;
  /** The listing's images per the last sync; defaults to "none". */
  store?: StoreImageState;
}): PublishCandidate[] {
  const items: PublishCandidate[] = [];
  const title = args.project.confirmedTitle ?? args.project.title;
  const store = args.store ?? { imageCount: 0, thumbnailImageId: null };
  const latest = latestGeneratedBySlot(args.assets);
  const uploading = latest.filter(
    (asset) => asset.status === "approved" && asset.uploadApprovedAt && !asset.publishedAt,
  );
  const mainId = resolveMainImageAssetId({
    mainImageAssetId: args.mainImageAssetId ?? null,
    assets: args.assets,
    store,
    uploading: uploading.map((asset) => ({ assetId: asset.id })),
  });
  for (const asset of uploading) {
    const composition = args.compositions.find((item) => item.slot === asset.compositionSlot);
    items.push({
      kind: "image",
      assetId: asset.id,
      slot: asset.compositionSlot!,
      revision: asset.revision,
      fileName: asset.fileName,
      contentType: asset.contentType,
      bytes: asset.bytes,
      contentHash: asset.contentHash,
      altText: buildImageAltText({
        title,
        compositionName: composition?.name ?? "Composition " + String(asset.compositionSlot),
      }),
      replacesImageId: liveImageIdForSlot(args.assets, asset.compositionSlot!),
      isMainImage: asset.id === mainId,
    });
  }
  // A chosen draft that is already on the store is promoted in place, unless
  // the store already shows it as the main image.
  const chosenPublished = mainId
    ? latest.find((asset) => asset.id === mainId && asset.publishedAt && asset.bigCommerceImageId)
    : null;
  if (chosenPublished && chosenPublished.bigCommerceImageId !== store.thumbnailImageId) {
    items.push({
      kind: "main_image",
      assetId: chosenPublished.id,
      slot: chosenPublished.compositionSlot!,
      revision: chosenPublished.revision,
      imageId: chosenPublished.bigCommerceImageId!,
    });
  }
  // Stripped again here, not only at research time, so a project researched
  // before the no-links rule never publishes a link to another seller.
  const text = stripListingLinks(args.project.longDescription ?? "");
  if (
    args.project.descriptionUploadApprovedAt &&
    descriptionNeedsPublish({
      text,
      descriptionPublishedAt: args.project.descriptionPublishedAt,
      publishedDescriptionHtml: args.publishedDescriptionHtml ?? null,
    })
  ) {
    items.push({
      kind: "description",
      text,
      replaces: args.project.descriptionPublishedAt != null,
    });
  }
  return items;
}

export type PublishVerdict =
  | { allowed: true; items: PublishCandidate[]; target: PublishTarget }
  | {
      allowed: false;
      reason: "missing_target" | "nothing_marked" | "project_busy";
      message: string;
    };

export function canPublish(args: {
  target: PublishTarget | null;
  targetReason: string | null;
  items: PublishCandidate[];
  busy: boolean;
}): PublishVerdict {
  if (!args.target) {
    return {
      allowed: false,
      reason: "missing_target",
      message: args.targetReason ?? "This project has no BigCommerce product to publish to.",
    };
  }
  if (args.busy) {
    return {
      allowed: false,
      reason: "project_busy",
      message: "The worker is still processing this project. Publish once it is idle.",
    };
  }
  if (args.items.length === 0) {
    return {
      allowed: false,
      reason: "nothing_marked",
      message:
        "Nothing is marked for upload. Mark approved images or the description as approved for " +
        "upload first.",
    };
  }
  return { allowed: true, items: args.items, target: args.target };
}

/**
 * The description is stored as plain prose. BigCommerce renders the field
 * as HTML, so each paragraph becomes a <p> with its characters escaped: the
 * text can carry no markup of its own, and nothing in it can become a tag.
 */
export function descriptionToHtml(text: string): string {
  // Titles, bullet lists and paragraphs, through the one parser the page
  // uses too (2026-10-26), so the store shows the structure the owner saw.
  return listingToHtml(text);
}
