/**
 * What a linked listing on another store would receive from a Product Studio
 * project (product owner, 2026-12-29). Pure, so the page's preview and the
 * publish service decide the same way.
 *
 * The content is the project's, already reviewed and approved:
 *
 * - each composition currently on the main listing (the latest revision of a
 *   slot, approved and published there);
 * - each store photo kept for the product that came from the main listing or
 *   from a twin that passes the name check, except one from this very
 *   listing (it is already there); a photo kept from a listing that may be
 *   another product is never sent;
 * - the description last published to the main listing.
 *
 * An item the listing already received is not sent again. A newer revision
 * of a composition replaces the listing's copy of the older one, as on the
 * main listing. Names, prices, SKUs, stock and visibility are never part of
 * it. Nothing here reads a database or a store.
 */
import { createHash } from "node:crypto";

import { isRestorePayload } from "./restore-plan";
import {
  buildImageAltText,
  latestGeneratedBySlot,
  type PublishableAsset,
} from "./publish-eligibility";

export type TwinAsset = PublishableAsset & {
  origin?: string | null;
  storeProductId?: string | null;
  keepForListing?: boolean;
};

/** A succeeded publish row written to the linked listing, oldest first. */
export type TwinLogRow = {
  kind: "image" | "description";
  assetId: string | null;
  bigCommerceImageId: number | null;
  requestPayload: unknown;
};

export type TwinImageItem = {
  assetId: string;
  label: string;
  fileName: string;
  contentType: string;
  bytes: number;
  contentHash: string;
  altText: string;
  /** The listing's copy of an older revision of this composition, replaced by this one. */
  replacesImageId: number | null;
  source: "composition" | "kept_photo";
};

export type TwinPlan = {
  images: TwinImageItem[];
  /** The HTML to write, or null when the listing already has it or there is none. */
  descriptionHtml: string | null;
  /** Items the listing already has from this project. */
  alreadyThere: { images: number; description: boolean };
  /**
   * A fingerprint of all the content the listing should carry, sent or not:
   * the images and the description. An approval covers one fingerprint; new
   * content (a revision, a kept photo, an edited description) changes it and
   * asks for the approval again.
   */
  contentFingerprint: string;
};

function descriptionOf(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = (payload as { body?: { description?: unknown } }).body;
  return typeof body?.description === "string" ? body.description : null;
}

export function planTwinPublish(args: {
  twinProductId: string;
  title: string;
  assets: readonly TwinAsset[];
  compositions: readonly { slot: number; name: string }[];
  /** The description last published to the main listing; null if none. */
  mainDescriptionHtml: string | null;
  /** The linked listing's succeeded publish rows from this project, oldest first. */
  twinLogs: readonly TwinLogRow[];
  /**
   * Listings a kept photo may have come from to be sent: the main listing
   * and twins whose name agrees with it.
   */
  trustedPhotoSources: ReadonlySet<string>;
}): TwinPlan {
  // What the listing has from this project now: a restore clears what came
  // before it, as in the Store listings card.
  const onTwin = new Map<string, number | null>();
  let twinDescription: string | null = null;
  for (const log of args.twinLogs) {
    const restore = isRestorePayload(log.requestPayload);
    if (log.kind === "image") {
      if (restore) onTwin.clear();
      else if (log.assetId) onTwin.set(log.assetId, log.bigCommerceImageId);
    } else {
      twinDescription = restore ? null : descriptionOf(log.requestPayload);
    }
  }
  const slotOf = new Map(args.assets.map((asset) => [asset.id, asset.compositionSlot] as const));

  const images: TwinImageItem[] = [];
  const content: string[] = [];
  let already = 0;
  for (const asset of latestGeneratedBySlot(args.assets)) {
    if (asset.status !== "approved" || !asset.publishedAt) continue;
    content.push("image:" + asset.id);
    if (onTwin.has(asset.id)) {
      already += 1;
      continue;
    }
    // The listing's copy of an earlier revision of the same slot, if any.
    let replacesImageId: number | null = null;
    for (const [assetId, imageId] of onTwin) {
      if (assetId !== asset.id && slotOf.get(assetId) === asset.compositionSlot && imageId) {
        replacesImageId = imageId;
      }
    }
    const composition = args.compositions.find((c) => c.slot === asset.compositionSlot);
    images.push({
      assetId: asset.id,
      label: "Composition " + String(asset.compositionSlot) + " (r" + String(asset.revision) + ")",
      fileName: asset.fileName,
      contentType: asset.contentType,
      bytes: asset.bytes,
      contentHash: asset.contentHash,
      altText: buildImageAltText({
        title: args.title,
        compositionName: composition?.name ?? "Composition " + String(asset.compositionSlot),
      }),
      replacesImageId,
      source: "composition",
    });
  }
  for (const asset of args.assets) {
    if (!asset.keepForListing || asset.origin !== "store") continue;
    if (asset.storeProductId === args.twinProductId) continue;
    if (!asset.storeProductId || !args.trustedPhotoSources.has(asset.storeProductId)) continue;
    if (asset.kind !== "kept" && asset.kind !== "source") continue;
    content.push("image:" + asset.id);
    if (onTwin.has(asset.id)) {
      already += 1;
      continue;
    }
    images.push({
      assetId: asset.id,
      label: "Kept store photo",
      fileName: asset.fileName,
      contentType: asset.contentType,
      bytes: asset.bytes,
      contentHash: asset.contentHash,
      altText: buildImageAltText({ title: args.title, compositionName: "product photo" }),
      replacesImageId: null,
      source: "kept_photo",
    });
  }
  const descriptionHtml =
    args.mainDescriptionHtml && args.mainDescriptionHtml !== twinDescription
      ? args.mainDescriptionHtml
      : null;
  if (args.mainDescriptionHtml) {
    content.push(
      "description:" + createHash("sha256").update(args.mainDescriptionHtml).digest("hex"),
    );
  }
  return {
    images,
    descriptionHtml,
    contentFingerprint: createHash("sha256").update(content.sort().join("\n")).digest("hex"),
    alreadyThere: {
      images: already,
      description: args.mainDescriptionHtml != null && args.mainDescriptionHtml === twinDescription,
    },
  };
}
