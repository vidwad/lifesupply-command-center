/**
 * Linking the same product on another store to this project, and sending it
 * the project's approved content (product owner, 2026-12-29). Linking is for
 * any Studio user; approving and publishing are for a Super Admin, like the
 * main publish panel.
 */
import { Link2, Send } from "lucide-react";

import { getTwinPanel } from "@/server/services/product-studio/twin-links";

import { publishToTwinAction } from "../publish-actions";
import { linkTwinAction, unlinkTwinAction } from "../twin-actions";
import { PendingButton, StorePhotoForm } from "./store-photo-form";

export async function TwinControls({
  projectId,
  mayPublish,
}: {
  projectId: string;
  mayPublish: boolean;
}): Promise<React.JSX.Element | null> {
  const rows = await getTwinPanel(projectId);
  if (rows.length === 0) return null;
  return (
    <div className="space-y-3 border-t px-4 py-3">
      <p className="text-xs font-medium">The same product on other stores</p>
      {rows.map((row) => {
        const plan = row.plan;
        const compositions = plan?.images.filter((i) => i.source === "composition").length ?? 0;
        const kept = plan?.images.filter((i) => i.source === "kept_photo").length ?? 0;
        const nothing = plan != null && plan.images.length === 0 && !plan.descriptionHtml;
        return (
          <div key={row.productId} className="space-y-2 rounded-md border p-3 text-xs">
            <div className="flex flex-wrap items-center gap-2">
              <span className="font-semibold">{row.storeName ?? "Store"}</span>
              {row.linked ? (
                <span className="rounded bg-secondary px-1.5 py-0.5">Linked to this project</span>
              ) : null}
              {row.approvedAt ? (
                <span className="text-muted-foreground">
                  Same content approved {row.approvedAt.toISOString().slice(0, 10)}
                </span>
              ) : null}
            </div>
            {!row.linked ? (
              row.blockedBecause ? (
                <p className="text-muted-foreground">{row.blockedBecause}</p>
              ) : (
                <StorePhotoForm action={linkTwinAction}>
                  <input type="hidden" name="projectId" value={projectId} />
                  <input type="hidden" name="productId" value={row.productId} />
                  <p className="mb-2 text-muted-foreground">
                    Link it to use this project&rsquo;s images and description on that listing too.
                    Linking sends nothing.
                  </p>
                  <PendingButton>
                    <Link2 className="h-3.5 w-3.5" /> Link to this project
                  </PendingButton>
                </StorePhotoForm>
              )
            ) : (
              <>
                <p className="text-muted-foreground">
                  {nothing
                    ? "It already has everything published to the main listing and every kept photo."
                    : `Would receive: ${compositions} composition${compositions === 1 ? "" : "s"}, ${kept} kept store photo${kept === 1 ? "" : "s"}${plan?.descriptionHtml ? ", the description" : ""}.`}
                  {plan && (plan.alreadyThere.images > 0 || plan.alreadyThere.description)
                    ? ` Already there: ${plan.alreadyThere.images} image${plan.alreadyThere.images === 1 ? "" : "s"}${plan.alreadyThere.description ? " and the description" : ""}.`
                    : ""}{" "}
                  Only images that are published to the main listing, and store photos kept for the
                  product, are sent. Prices, name, SKU, stock and visibility are not changed.
                </p>
                {plan && plan.images.length > 0 ? (
                  <ul className="flex flex-wrap gap-1.5" aria-label="Images that would be sent">
                    {plan.images.map((image) => (
                      <li key={image.assetId}>
                        {/* eslint-disable-next-line @next/next/no-img-element -- an authenticated API route */}
                        <img
                          src={`/api/product-studio/assets/${image.assetId}`}
                          alt={image.label}
                          title={image.label}
                          loading="lazy"
                          className="h-14 w-14 rounded border bg-white object-contain"
                        />
                      </li>
                    ))}
                  </ul>
                ) : null}
                <div className="flex flex-wrap items-start gap-3">
                  {mayPublish && !nothing ? (
                    <StorePhotoForm action={publishToTwinAction} className="space-y-2">
                      <input type="hidden" name="projectId" value={projectId} />
                      <input type="hidden" name="productId" value={row.productId} />
                      {!row.needsApproval ? null : (
                        <label className="flex items-start gap-2">
                          <input
                            type="checkbox"
                            name="approve"
                            required
                            className="mt-0.5 h-3.5 w-3.5 accent-primary"
                          />
                          <span>
                            {row.approvedAt
                              ? "The content has changed since it was approved. "
                              : ""}
                            I approve the images shown and the description on{" "}
                            {row.storeName ?? "that store"}&rsquo;s listing.
                          </span>
                        </label>
                      )}
                      <PendingButton variant="destructive">
                        <Send className="h-3.5 w-3.5" /> Publish to {row.storeName ?? "that store"}
                      </PendingButton>
                      <p className="text-muted-foreground">
                        Super Admin only. Writes to the store.
                      </p>
                    </StorePhotoForm>
                  ) : null}
                  <StorePhotoForm action={unlinkTwinAction}>
                    <input type="hidden" name="projectId" value={projectId} />
                    <input type="hidden" name="productId" value={row.productId} />
                    <PendingButton variant="ghost">Unlink</PendingButton>
                  </StorePhotoForm>
                </div>
              </>
            )}
          </div>
        );
      })}
    </div>
  );
}
