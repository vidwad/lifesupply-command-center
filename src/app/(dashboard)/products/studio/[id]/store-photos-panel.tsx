/**
 * The store photos of a project's listing, and of the same SKU on the other
 * stores, to bring into the project (product owner, 2026-12-29): each as an
 * authoritative source photograph, a photo to keep for the product, or both.
 * The picker shows the store's own small image straight from its image host.
 */
import { ImagePlus } from "lucide-react";

import { MAX_SOURCE_PHOTOS } from "@/server/services/product-studio/source-photos";
import { listStorePhotos, MAX_KEPT_PHOTOS } from "@/server/services/product-studio/store-photos";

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
  const listings = await listStorePhotos(projectId);
  const total = listings.reduce((sum, l) => sum + l.photos.length, 0);
  if (total === 0) return null;
  const keptPhotos = listings.flatMap((l) => l.photos.filter((p) => p.kept && p.assetId));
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
            {MAX_KEPT_PHOTOS}). A copy is brought into the project; the stores are not changed.
          </p>
        </div>
      </div>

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
                          disabled={photo.asSource || sourcesLocked}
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
                  src={`/api/product-studio/assets/${photo.assetId}?size=thumb`}
                  alt=""
                  className="h-8 w-8 object-contain"
                />
                <span className="text-xs text-muted-foreground">
                  {photo.storeName}
                  {photo.asSource ? " · also a source" : ""}
                </span>
                <StorePhotoForm action={stopKeepingStorePhotoAction}>
                  <input type="hidden" name="projectId" value={projectId} />
                  <input type="hidden" name="assetId" value={photo.assetId ?? ""} />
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
