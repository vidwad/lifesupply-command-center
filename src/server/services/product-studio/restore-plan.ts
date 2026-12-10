/**
 * Restoring a listing that a Product Studio publish changed (DAT-01n,
 * December 10, 2026). Pure planning only: no database, no network.
 *
 * Before store-scoped keys (DAT-01j), six LifeSupply.ca projects were
 * researched for the WellmartMedical.com product that shared their
 * BigCommerce id, and publishing sent that product's images and description
 * to the LifeSupply.ca listing. Every publish recorded the listing as it was
 * before the write (`beforeSnapshot.live`), so it can be put back.
 *
 * The plan undoes only what this system did, and only where the store still
 * shows it:
 *   - images: removes the images this project uploaded (by the ids it
 *     recorded), never any other image;
 *   - thumbnail: gives the flag back to the image that held it before, if the
 *     store still lists that image;
 *   - description: puts back the prior description only if the live one is
 *     still the one this project published. If someone edited it since, the
 *     edit wins and the plan says so.
 * And it refuses outright when the live listing's name is not the name the
 * snapshot recorded: then it is not the listing that was changed.
 */
// Structural copies of the client's snapshot types, so this pure module does
// not import the BigCommerce client at all (publish-canaries.test.ts).
type StoreImage = { id: number | null; isThumbnail: boolean; sortOrder: number | null };
type ProductContentSnapshot = {
  name: string | null;
  description: string | null;
  images: StoreImage[];
};

export type RestoreSource = {
  /** The listing before the first publish: `beforeSnapshot.live` of the earliest succeeded log. */
  original: Pick<ProductContentSnapshot, "name" | "description" | "images">;
  /** Image ids this project uploaded (succeeded image logs). */
  uploadedImageIds: readonly number[];
  /** The description html this project last published, if it published one. */
  publishedDescriptionHtml: string | null;
};

export type RestorePlan =
  | { ok: false; reason: "listing_identity_mismatch" | "nothing_published"; message: string }
  | {
      ok: true;
      /** Original thumbnail to flag again, with the sort order it had. */
      thumbnail: { imageId: number; sortOrder: number } | null;
      deleteImageIds: number[];
      description: { html: string } | null;
      notes: string[];
    };

const normaliseName = (name: string | null | undefined) =>
  (name ?? "").replace(/\s+/g, " ").trim().toLowerCase();

/** Whitespace-insensitive, so the store's own re-serialisation does not count as an edit. */
export const sameHtml = (a: string | null | undefined, b: string | null | undefined) =>
  (a ?? "").replace(/\s+/g, " ").trim() === (b ?? "").replace(/\s+/g, " ").trim();

export function planListingRestore(
  source: RestoreSource,
  live: ProductContentSnapshot,
): RestorePlan {
  if (source.uploadedImageIds.length === 0 && source.publishedDescriptionHtml == null) {
    return {
      ok: false,
      reason: "nothing_published",
      message: "This project published nothing to the store, so there is nothing to restore.",
    };
  }
  if (normaliseName(live.name) !== normaliseName(source.original.name)) {
    return {
      ok: false,
      reason: "listing_identity_mismatch",
      message:
        "The live listing is named “" +
        (live.name ?? "") +
        "”, but before the publish it was “" +
        (source.original.name ?? "") +
        "”. It is not the listing that was changed, so nothing will be restored.",
    };
  }

  const notes: string[] = [];
  const uploaded = new Set(source.uploadedImageIds);
  const liveById = new Map(
    live.images
      .filter((image): image is StoreImage & { id: number } => image.id != null)
      .map((image) => [image.id, image]),
  );

  const deleteImageIds = [...uploaded].filter((id) => liveById.has(id)).sort((a, b) => a - b);
  const gone = [...uploaded].filter((id) => !liveById.has(id));
  if (gone.length > 0) notes.push("Already removed from the store: image " + gone.join(", ") + ".");

  let thumbnail: { imageId: number; sortOrder: number } | null = null;
  const originalThumb = source.original.images.find(
    (image) => image.isThumbnail && image.id != null,
  );
  if (!originalThumb) {
    notes.push("The listing had no thumbnail before the publish; the store picks one.");
  } else if (!liveById.has(originalThumb.id!)) {
    notes.push(
      "The original thumbnail, image " +
        String(originalThumb.id) +
        ", is no longer on the store; the store picks one.",
    );
  } else if (!liveById.get(originalThumb.id!)!.isThumbnail) {
    thumbnail = { imageId: originalThumb.id!, sortOrder: originalThumb.sortOrder ?? 0 };
  }

  let description: { html: string } | null = null;
  if (source.publishedDescriptionHtml == null) {
    notes.push("This project did not publish a description.");
  } else if (sameHtml(live.description, source.original.description)) {
    notes.push("The description is already the original.");
  } else if (!sameHtml(live.description, source.publishedDescriptionHtml)) {
    notes.push(
      "The description was changed on the store after the publish, so it is left as it is; restore it by hand if it should be.",
    );
  } else {
    description = { html: source.original.description ?? "" };
  }

  return { ok: true, thumbnail, deleteImageIds, description, notes };
}
