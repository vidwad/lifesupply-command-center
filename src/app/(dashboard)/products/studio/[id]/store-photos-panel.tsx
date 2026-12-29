/**
 * The store photos of a project's listing, and of the same SKU on the other
 * stores, to bring into the project (product owner, 2026-12-29): each as an
 * authoritative source photograph, a photo to keep for the product, or both.
 * The picker shows the store's own small image straight from its image host.
 */
import { ImagePlus } from "lucide-react";

import { MAX_SOURCE_PHOTOS } from "@/server/services/product-studio/source-photos";
import {
  listKeptStorePhotos,
  listStorePhotos,
  MAX_KEPT_PHOTOS,
  MAX_PICKS_PER_SUBMIT,
} from "@/server/services/product-studio/store-photos";

import { importStorePhotosAction, stopKeepingStorePhotoAction } from "../store-photo-actions";
import { PendingButton, StorePhotoForm } from "./store-photo-form";

export async function StorePhotosPanel({
  projectId,
  sourcesLocked,
  sourceCount,
}: {
  projectId: string;
  sourcesLocked: boolean;
  sourceCount: number;
}): Promise<React.JSX.Element | null> {
  const [listings, keptPhotos] = await Promise.all([
    listStorePhotos(projectId),
    listKeptStorePhotos(projectId),
  ]);
  const total = listings.reduce((sum, l) => sum + l.photos.length, 0);
  if (total === 0 && keptPhotos.length === 0) return null;
  const sourceRoom = Math.max(0, MAX_SOURCE_PHOTOS - sourceCount);

  return (
    <div className="space-y-3 rounded-md border p-3">
      <div className="flex items-start gap-2">
        <ImagePlus className="mt-0.5 h-4 w-4 text-muted-foreground" aria-hidden />
        <div>
          <p className="text-xs font-medium">Store photos</p>
          <p className="text-xs text-muted-foreground">
            Photos already on the store listings for this SKU. Tick <strong>Source</strong> to use
            one as an authoritative sample for research and the generated images
            {sourcesLocked
              ? " (locked now that research has run)"
              : ` (${sourceRoom} of ${MAX_SOURCE_PHOTOS} places left)`}
            , and <strong>Keep</strong> to keep it as one of the product&rsquo;s images (up to{" "}
            {MAX_KEPT_PHOTOS}), up to {MAX_PICKS_PER_SUBMIT} at a time. A copy is brought into the
            project; the stores are not changed. Kept photos stay in the project; they go to a store
            only when the product is published to another store&rsquo;s listing.
          </p>
        </div>
      </div>

      {total > 0 ? (
        <StorePhotoForm action={importStorePhotosAction} className="space-y-3">
          <input type="hidden" name="projectId" value={projectId} />
          {listings
            .filter((listing) => listing.photos.length > 0)
            .map((listing) => (
              <fieldset key={listing.productId} className="space-y-2">
                <legend className="text-xs font-semibold">
                  {listing.storeName ?? "Store"}
                  {listing.linked ? " (linked listing)" : ""} · {listing.photos.length} photo
                  {listing.photos.length === 1 ? "" : "s"}
                </legend>
                {!listing.sameName ? (
                  <p className="text-xs text-warning-foreground">
                    This listing&rsquo;s name differs from this project&rsquo;s, so it may be
                    another product sharing the SKU. Its photos can be kept, not used as source
                    photographs.
                  </p>
                ) : null}
                <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4">
                  {listing.photos.map((photo) => {
                    const value = `${photo.productId}:${photo.imageId}`;
                    const label = `${listing.storeName ?? "store"} photo ${photo.imageId}`;
                    return (
                      <li key={value} className="space-y-1 rounded-md border p-1.5">
                        <div className="aspect-square overflow-hidden rounded bg-white">
                          {/* eslint-disable-next-line @next/next/no-img-element -- the store's own image host */}
                          <img
                            src={photo.thumbnailUrl}
                            alt={photo.description ?? label}
                            loading="lazy"
                            className="h-full w-full object-contain"
                          />
                        </div>
                        <label className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            name="source"
                            value={value}
                            defaultChecked={photo.asSource}
                            disabled={
                              photo.asSource ||
                              sourcesLocked ||
                              !listing.sameName ||
                              sourceRoom === 0
                            }
                            aria-label={`Use ${label} as a source photograph`}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          Source
                        </label>
                        <label className="flex items-center gap-1.5 text-xs">
                          <input
                            type="checkbox"
                            name="keep"
                            value={value}
                            defaultChecked={photo.kept}
                            disabled={photo.kept}
                            aria-label={`Keep ${label} for the product`}
                            className="h-3.5 w-3.5 accent-primary"
                          />
                          Keep
                        </label>
                        {photo.isThumbnail ? (
                          <p className="text-[11px] text-muted-foreground">Main image on store</p>
                        ) : null}
                      </li>
                    );
                  })}
                </ul>
              </fieldset>
            ))}
          <PendingButton>Bring in ticked photos</PendingButton>
        </StorePhotoForm>
      ) : null}

      {keptPhotos.length > 0 ? (
        <div className="space-y-1 border-t pt-2">
          <p className="text-xs font-medium">Kept for the product ({keptPhotos.length})</p>
          <ul className="flex flex-wrap gap-2">
            {keptPhotos.map((photo) => (
              <li
                key={photo.assetId}
                className="flex items-center gap-1 rounded border px-1.5 py-1"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- an authenticated API route */}
                <img
                  src={`/api/product-studio/assets/${photo.assetId}${photo.hasThumbnail ? "?size=thumb" : ""}`}
                  alt=""
                  className="h-8 w-8 object-contain"
                />
                <span className="text-xs text-muted-foreground">
                  {photo.storeName}
                  {photo.asSource ? " · also a source" : ""}
                </span>
                <StorePhotoForm action={stopKeepingStorePhotoAction}>
                  <input type="hidden" name="projectId" value={projectId} />
                  <input type="hidden" name="assetId" value={photo.assetId} />
                  <PendingButton variant="ghost">Stop keeping</PendingButton>
                </StorePhotoForm>
              </li>
            ))}
          </ul>
        </div>
      ) : null}
    </div>
  );
}
