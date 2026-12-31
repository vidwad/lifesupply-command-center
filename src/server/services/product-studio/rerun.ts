/**
 * Starting a project again with a new photograph (product owner, 2026-12-31).
 *
 * A project's photographs are locked once research has run, because the
 * identity analysis and every prompt were derived from them (source-photos.ts).
 * When the photograph turns out to be the wrong product, an unattended run
 * having taken a seller's image of a similar one, the project can be started
 * again instead of abandoned:
 *
 * - its photographs and generated drafts are set aside as "superseded", not
 *   deleted: they stay on record as what the earlier drafts were made from,
 *   and research, generation, review and publishing never read them again;
 * - a store photo kept for the product stays kept, as on "Replace all";
 * - the research briefs are removed and the project goes back to draft, so
 *   research (by hand, or in an unattended run) starts from the new
 *   photograph; the earlier research stays in the AI output log;
 * - the description's upload mark and the main-image choice are cleared, so
 *   nothing reaches the store that a person has not approved after the
 *   restart;
 * - nothing is sent to the store here. A draft that was published stays on
 *   the listing until the new image for its slot is published, which then
 *   replaces it (publish-eligibility.ts, liveImageIdForSlot);
 * - `startedAgainAt` is set: until the main listing is published to after
 *   it, nothing of the project's is copied to a linked listing on another
 *   store (twin-backlog.ts, publishToTwinListing), since what the main
 *   listing has was made from the wrong photograph.
 *
 * The new photograph is uploaded with the restart, or, when none is given,
 * the project is left with no photograph and the seller-image search is
 * offered again.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { requireFeature } from "@/server/services/feature-flags";

import { prepareProductStudioIntake, ProductStudioInputError } from "./index";
import { mainImageChosenBy, mayChangeWorkOf } from "./super-admin-work";
import { MAX_SOURCE_PHOTOS } from "./source-photos";
import { isCompositionLocked } from "./workflow-progress";

/** How long a queued publish row is taken to mean a publish is still going. */
export const PUBLISH_IN_FLIGHT_MS = 15 * 60_000;

export type StartAgainState = {
  status: string;
  compositions: readonly { status: string; updatedAt: Date }[];
  generatedCount: number;
  /** A seller-image search queued or running on the project. */
  imageSearchRunning: boolean;
  /** A publish row still queued within PUBLISH_IN_FLIGHT_MS. */
  publishInFlight: boolean;
  /** A linked listing on another store held by a copy in progress. */
  twinPublishing: boolean;
  /** The unattended run linked to the project is queued or running. */
  liveRun?: boolean;
};

/**
 * Why the project cannot be started again now, or null when it can. Pure, so
 * the page shows the same reason the service would give. An unattended run
 * holding the project is checked separately (assertNotUnderAutopilot).
 */
export function startAgainBlockedBecause(
  state: StartAgainState,
  now: Date = new Date(),
): string | null {
  if (state.status === "archived") return "The project is archived.";
  if (state.liveRun) {
    return (
      "An unattended run is processing this project. Wait for it to finish, or stop it from " +
      "the Automation Center."
    );
  }
  if (state.compositions.length === 0 && state.generatedCount === 0) {
    return "Research has not run yet, so the photographs can still be added or replaced directly.";
  }
  if (["research_queued", "researching"].includes(state.status)) {
    return "Research is running. Wait for it to finish.";
  }
  if (state.compositions.some((item) => isCompositionLocked(item, now))) {
    return "An image is being generated. Wait for it to finish.";
  }
  if (state.imageSearchRunning) return "A seller-image search is running. Wait for it to finish.";
  if (state.publishInFlight) {
    return "A publish to the store is in progress. Wait for it to finish.";
  }
  if (state.twinPublishing) {
    return "A copy to a linked listing on another store is in progress. Wait for it to finish.";
  }
  return null;
}

/**
 * Whether an unattended run worked on the project: it is linked to a run, or
 * a run reviewed one of its drafts (autoReviewedAt), which outlasts the run's
 * record. Pure.
 */
export function isFromUnattendedRun(project: {
  autopilotRunId: string | null;
  assets: readonly { autoReviewedAt: Date | null }[];
}): boolean {
  return (
    project.autopilotRunId != null || project.assets.some((asset) => asset.autoReviewedAt != null)
  );
}

type Db = Pick<
  typeof prisma,
  | "productStudioProject"
  | "productStudioImageSearch"
  | "productStudioPublishLog"
  | "productStudioListing"
  | "productStudioRun"
>;

/**
 * Reads what startAgainBlockedBecause needs, for the page and the service;
 * inside the restart's transaction, through its client, after the row lock.
 */
export async function loadStartAgainState(
  projectId: string,
  db: Db = prisma,
): Promise<
  | (StartAgainState & {
      autopilotRunId: string | null;
      title: string;
      shortDescription: string;
    })
  | null
> {
  const project = await db.productStudioProject.findUnique({
    where: { id: projectId },
    select: {
      status: true,
      title: true,
      shortDescription: true,
      autopilotRunId: true,
      compositions: { select: { status: true, updatedAt: true } },
      _count: { select: { assets: { where: { kind: "generated" } } } },
    },
  });
  if (!project) return null;
  const since = new Date(Date.now() - PUBLISH_IN_FLIGHT_MS);
  const [searches, queuedPublishes, twins, run] = await Promise.all([
    db.productStudioImageSearch.count({
      where: { projectId, status: { in: ["queued", "running"] } },
    }),
    db.productStudioPublishLog.count({
      where: { projectId, status: "queued", createdAt: { gte: since } },
    }),
    db.productStudioListing.count({
      where: { projectId, publishingUntil: { gt: new Date() } },
    }),
    project.autopilotRunId
      ? db.productStudioRun.findUnique({
          where: { id: project.autopilotRunId },
          select: { status: true },
        })
      : Promise.resolve(null),
  ]);
  return {
    status: project.status,
    title: project.title,
    shortDescription: project.shortDescription,
    autopilotRunId: project.autopilotRunId,
    compositions: project.compositions,
    generatedCount: project._count.assets,
    imageSearchRunning: searches > 0,
    publishInFlight: queuedPublishes > 0,
    twinPublishing: twins > 0,
    liveRun: run != null && ["queued", "running"].includes(run.status),
  };
}

export async function startProjectAgain(args: {
  projectId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  /** The new photograph(s); none leaves the project ready for a seller-image search. */
  files: File[];
}): Promise<{ setAside: number; photographs: number }> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const state = await loadStartAgainState(args.projectId);
  if (!state) throw new ProductStudioInputError("Project not found.");
  const blocked = startAgainBlockedBecause(state);
  if (blocked) throw new ProductStudioInputError(blocked);
  if (args.files.length > MAX_SOURCE_PHOTOS) {
    throw new ProductStudioInputError(
      "Upload at most " + String(MAX_SOURCE_PHOTOS) + " photographs.",
    );
  }
  // Validated before anything changes: a bad file leaves the project as it was.
  const prepared =
    args.files.length > 0
      ? (
          await prepareProductStudioIntake({
            title: state.title,
            shortDescription: state.shortDescription,
            files: args.files,
          })
        ).prepared
      : [];

  const result = await prisma.$transaction(
    async (tx) => {
      // Hold the project's row, then check everything again: a research, a
      // generation, a seller search, a run or a publish that started after the
      // first read must not have its photographs set aside under it.
      await tx.$queryRaw`SELECT id FROM product_studio_projects WHERE id = ${args.projectId} FOR UPDATE`;
      const fresh = await loadStartAgainState(args.projectId, tx);
      if (!fresh) throw new ProductStudioInputError("Project not found.");
      const stillBlocked = startAgainBlockedBecause(fresh);
      if (stillBlocked) throw new ProductStudioInputError(stillBlocked);
      const before = await tx.productStudioProject.findUniqueOrThrow({
        where: { id: args.projectId },
        select: {
          status: true,
          mainImageAssetId: true,
          descriptionUploadApprovedAt: true,
          descriptionUploadApprovedById: true,
          autopilotRunId: true,
          assets: {
            where: { kind: { in: ["source", "generated"] } },
            select: {
              id: true,
              kind: true,
              compositionSlot: true,
              revision: true,
              status: true,
              contentHash: true,
              origin: true,
              keepForListing: true,
              publishedAt: true,
              bigCommerceImageId: true,
              uploadApprovedAt: true,
              uploadApprovedById: true,
              autoReviewedAt: true,
            },
          },
        },
      });
      // A restart clears upload marks and the main-image choice; a Super
      // Admin's are cleared only by a Super Admin (owner, 2026-12-31). Marks
      // on drafts already published are part of the record, not cleared.
      // A project an unattended run worked on may be started again by an
      // Admin whoever started the run (owner, 2026-12-31): its marks were the
      // run's. Known by its run link, or by drafts the run reviewed, which
      // stay when the run's record is deleted.
      const fromUnattendedRun = isFromUnattendedRun(before);
      const marksCleared = async () => [
        before.descriptionUploadApprovedAt ? before.descriptionUploadApprovedById : null,
        ...before.assets
          .filter((a) => a.kind === "generated" && a.uploadApprovedAt && !a.publishedAt)
          .map((a) => a.uploadApprovedById),
        before.mainImageAssetId ? await mainImageChosenBy(args.projectId) : null,
      ];
      if (!fromUnattendedRun && !(await mayChangeWorkOf(args.actorPermissions, marksCleared))) {
        throw new ProductStudioInputError(
          "A Super Admin marked this project's content for upload or chose its main image, so only a Super Admin can start it again.",
        );
      }
      // A store photo kept for the product stays kept (as on "Replace all").
      const keptIds = before.assets
        .filter((a) => a.kind === "source" && a.origin === "store" && a.keepForListing)
        .map((a) => a.id);
      const setAside = before.assets.filter((a) => !keptIds.includes(a.id));
      if (keptIds.length > 0) {
        await tx.productStudioAsset.updateMany({
          where: { id: { in: keptIds } },
          data: { kind: "kept" },
        });
      }
      if (setAside.length > 0) {
        await tx.productStudioAsset.updateMany({
          where: { id: { in: setAside.map((a) => a.id) } },
          data: { kind: "superseded" },
        });
      }
      await tx.productStudioComposition.deleteMany({ where: { projectId: args.projectId } });
      await tx.productStudioProject.update({
        where: { id: args.projectId },
        data: {
          status: "draft",
          errorMessage: null,
          startedAgainAt: new Date(),
          mainImageAssetId: null,
          descriptionUploadApprovedAt: null,
          descriptionUploadApprovedById: null,
        },
      });
      if (prepared.length > 0) {
        await tx.productStudioAsset.createMany({
          data: prepared.map((asset) => ({
            ...asset,
            projectId: args.projectId,
            kind: "source" as const,
            status: "uploaded" as const,
          })),
        });
      }
      return { before, keptIds, setAside };
      // Up to four photographs of 8 MiB on a small database (store-photos.ts
      // allows the same).
    },
    { timeout: 20_000 },
  );

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.project_started_again",
    entityType: "ProductStudioProject",
    entityId: args.projectId,
    beforeData: {
      status: result.before.status,
      mainImageAssetId: result.before.mainImageAssetId,
      descriptionUploadApproved: result.before.descriptionUploadApprovedAt != null,
      setAside: result.setAside.map((a) => ({
        assetId: a.id,
        kind: a.kind,
        slot: a.compositionSlot,
        revision: a.revision,
        status: a.status,
        contentHash: a.contentHash,
        bigCommerceImageId: a.publishedAt ? a.bigCommerceImageId : null,
      })),
      keptStorePhotos: result.keptIds,
    },
    afterData: {
      status: "draft",
      sourceImageCount: prepared.length,
      sourceImageHashes: prepared.map((asset) => asset.contentHash),
    },
  });
  return { setAside: result.setAside.length, photographs: prepared.length };
}
