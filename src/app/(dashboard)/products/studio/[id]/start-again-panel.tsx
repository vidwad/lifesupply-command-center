import Image from "next/image";
import { History, RotateCcw } from "lucide-react";

import { Button } from "@/components/ui/button";
import {
  liveImageIdForSlot,
  type PublishableAsset,
} from "@/server/services/product-studio/publish-eligibility";
import {
  loadStartAgainState,
  startAgainBlockedBecause,
} from "@/server/services/product-studio/rerun";
import { MAX_SOURCE_PHOTOS } from "@/server/services/product-studio/source-photos";

import { startProjectAgainAction } from "../actions";
import { StudioActionForm } from "../studio-action-form";

type SetAsideAsset = {
  id: string;
  compositionSlot: number | null;
  revision: number;
  status: string;
  fileName: string;
  publishedAt: Date | null;
  bigCommerceImageId: number | null;
};

const LIVE_RUN = new Set(["queued", "running"]);

/**
 * Shown in the source photographs card once research has locked the
 * photographs (product owner, 2026-12-31). When the photograph turns out to
 * show the wrong product, the project can be started again with the right
 * one: the earlier photographs and images are set aside and kept on record,
 * and research starts again.
 */
export async function StartAgainPanel({
  projectId,
  enabled,
  liveRun,
  generatedCount,
}: {
  projectId: string;
  enabled: boolean;
  /** The unattended run holding the project, if any. */
  liveRun: { status: string } | null;
  generatedCount: number;
}): Promise<React.JSX.Element> {
  const state = await loadStartAgainState(projectId);
  const blocked =
    liveRun && LIVE_RUN.has(liveRun.status)
      ? "An unattended run is processing this project. Wait for it to finish, or stop it from the Automation Center."
      : state
        ? startAgainBlockedBecause(state)
        : "Project not found.";

  return (
    <div className="space-y-3">
      <p className="text-xs text-muted-foreground">
        Photographs are locked once research has run, because the identity analysis and every prompt
        were derived from them.
      </p>

      <details className="rounded-md border p-3" data-testid="start-again-panel">
        <summary className="cursor-pointer text-sm font-medium">
          Wrong product in the photograph? Start again with the right one
        </summary>
        <div className="mt-3 space-y-3 text-xs text-muted-foreground">
          <ul className="list-disc space-y-1 pl-5">
            <li>
              The current photographs and {generatedCount} generated image
              {generatedCount === 1 ? "" : "s"} are set aside. They stay on record below, and
              nothing new is made from them.
            </li>
            <li>
              Research runs again from the new photograph: press Research, or add the project to an
              unattended run. The earlier research stays in the AI log.
            </li>
            <li>
              Nothing changes on the store now. An image already published stays on the listing
              until the new image for its slot is published, which then replaces it. The description
              must be approved again before it is sent.
            </li>
            <li>
              Leave the file empty to start again with no photograph and search other sellers for
              the right image.
            </li>
          </ul>
          {blocked ? (
            <p className="text-foreground" role="status">
              Not available now: {blocked}
            </p>
          ) : null}
          <StudioActionForm action={startProjectAgainAction} className="space-y-2">
            <input type="hidden" name="projectId" value={projectId} />
            <label className="block font-medium text-foreground" htmlFor="start-again-photos">
              The right photograph (up to {MAX_SOURCE_PHOTOS})
            </label>
            <input
              id="start-again-photos"
              type="file"
              name="referenceImages"
              accept="image/jpeg,image/png,image/webp"
              multiple
              className="block w-full text-xs"
            />
            <label className="flex items-start gap-2">
              <input type="checkbox" name="confirm" value="yes" required className="mt-0.5" />
              <span>
                Set aside the current photographs and images and start this project again.
              </span>
            </label>
            <Button
              type="submit"
              size="sm"
              variant="outline"
              disabled={!enabled || blocked != null}
            >
              <RotateCcw /> Start again
            </Button>
            {!enabled ? <p>Product Studio is switched off.</p> : null}
          </StudioActionForm>
        </div>
      </details>
    </div>
  );
}

/**
 * What earlier restarts set aside, shown whatever the project's state, as the
 * record of what the earlier drafts were made from and of any image still on
 * the store until its slot is published again.
 */
export function SetAsideAssets({
  assets,
}: {
  /** All of the project's assets; the set-aside ones are listed. */
  assets: readonly (SetAsideAsset & PublishableAsset)[];
}): React.JSX.Element | null {
  const setAside = assets.filter((asset) => asset.kind === "superseded");
  if (setAside.length === 0) return null;
  // Only an image that is still its slot's live store image: one the store had
  // already replaced, or a newer image has replaced since, is not listed.
  const stillOnStore = setAside.filter(
    (asset) =>
      asset.compositionSlot != null &&
      asset.bigCommerceImageId != null &&
      asset.publishedAt != null &&
      liveImageIdForSlot(assets, asset.compositionSlot) === asset.bigCommerceImageId,
  );
  return (
    <details className="rounded-md border p-3" data-testid="set-aside-assets">
      <summary className="flex cursor-pointer items-center gap-2 text-sm font-medium">
        <History className="h-4 w-4 text-muted-foreground" aria-hidden />
        Set aside when the project was started again ({setAside.length})
      </summary>
      {stillOnStore.length > 0 ? (
        <p className="mt-2 text-xs text-muted-foreground">
          Still on the store until replaced:{" "}
          {stillOnStore
            .map(
              (asset) =>
                `image ${String(asset.compositionSlot)} (store image #${String(asset.bigCommerceImageId)})`,
            )
            .join(", ")}
          . Publishing a new image for the same slot replaces it.
        </p>
      ) : null}
      <ul className="mt-3 grid grid-cols-2 gap-3 md:grid-cols-4">
        {setAside.map((asset) => (
          <li key={asset.id} className="space-y-1">
            <div className="relative aspect-square overflow-hidden rounded-md border bg-muted opacity-80">
              <Image
                src={`/api/product-studio/assets/${asset.id}`}
                alt={
                  asset.compositionSlot == null
                    ? `Set-aside photograph: ${asset.fileName}`
                    : `Set-aside image ${String(asset.compositionSlot)}, revision ${String(asset.revision)}`
                }
                fill
                sizes="(max-width: 768px) 50vw, 160px"
                className="object-contain"
                unoptimized
              />
            </div>
            <p className="text-[11px] text-muted-foreground">
              {asset.compositionSlot == null
                ? "Photograph"
                : `Image ${String(asset.compositionSlot)} r${String(asset.revision)} · ${asset.status.replace("_", " ")}`}
              {asset.publishedAt && asset.bigCommerceImageId
                ? ` · published as #${String(asset.bigCommerceImageId)}`
                : ""}
            </p>
          </li>
        ))}
      </ul>
    </details>
  );
}
