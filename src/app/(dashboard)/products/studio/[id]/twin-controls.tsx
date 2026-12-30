/**
 * Linking the same product on another store to this project, and sending it
 * the project's approved content (product owner, 2026-12-29). Linking is for
 * any Studio user; approving and publishing are for a Super Admin, like the
 * main publish panel. The Store listings card places these: the link and
 * unlink buttons in a listing's row, the publish panel under the table, only
 * when that listing has something to receive.
 */
import { Link2, Send } from "lucide-react";

import type { TwinPanelRow } from "@/server/services/product-studio/twin-links";

import { publishToTwinAction } from "../publish-actions";
import { linkTwinAction, unlinkTwinAction } from "../twin-actions";
import { PendingButton, StorePhotoForm } from "./store-photo-form";

export function TwinLinkButton({
  projectId,
  productId,
}: {
  projectId: string;
  productId: string;
}): React.JSX.Element {
  return (
    <StorePhotoForm action={linkTwinAction}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="productId" value={productId} />
      <PendingButton>
        <Link2 className="h-3.5 w-3.5" /> Link to this project
      </PendingButton>
    </StorePhotoForm>
  );
}

export function TwinUnlinkButton({
  projectId,
  productId,
}: {
  projectId: string;
  productId: string;
}): React.JSX.Element {
  return (
    <StorePhotoForm action={unlinkTwinAction}>
      <input type="hidden" name="projectId" value={projectId} />
      <input type="hidden" name="productId" value={productId} />
      <PendingButton variant="ghost">Unlink</PendingButton>
    </StorePhotoForm>
  );
}

/** What a linked listing would receive, with the approval and the publish button. */
export function TwinPublishPanel({
  projectId,
  row,
  mayPublish,
}: {
  projectId: string;
  row: TwinPanelRow;
  mayPublish: boolean;
}): React.JSX.Element | null {
  const plan = row.plan;
  if (!plan) return null;
  const store = row.storeName ?? "that store";
  const parts = [
    plan.images.length > 0
      ? `${plan.images.length} image${plan.images.length === 1 ? "" : "s"}`
      : null,
    plan.descriptionHtml ? "the description" : null,
  ].filter(Boolean);
  return (
    <div className="space-y-2 border-t bg-muted/30 px-4 py-3 text-xs">
      <p>
        <span className="font-medium">To send to {store}:</span> {parts.join(" and ")}.
      </p>
      {plan.images.length > 0 ? (
        <ul className="flex flex-wrap gap-1.5" aria-label={`Images that would be sent to ${store}`}>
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
      {mayPublish ? (
        <StorePhotoForm action={publishToTwinAction} className="space-y-2">
          <input type="hidden" name="projectId" value={projectId} />
          <input type="hidden" name="productId" value={row.productId} />
          {row.needsApproval ? (
            <label className="flex items-start gap-2">
              <input
                type="checkbox"
                name="approve"
                required
                className="mt-0.5 h-3.5 w-3.5 accent-primary"
              />
              <span>
                {row.approvedAt ? "The content has changed since it was approved. " : ""}I approve
                the images shown and the description on {store}&rsquo;s listing.
              </span>
            </label>
          ) : null}
          <div className="flex flex-wrap items-center gap-3">
            <PendingButton variant="destructive">
              <Send className="h-3.5 w-3.5" /> Publish to {store}
            </PendingButton>
            <span className="text-muted-foreground">
              Adds images and replaces the description; price, name, SKU, stock and visibility stay
              as they are.
            </span>
          </div>
        </StorePhotoForm>
      ) : (
        <p className="text-muted-foreground">A Super Admin can publish it.</p>
      )}
    </div>
  );
}
