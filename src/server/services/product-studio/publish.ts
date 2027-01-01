/**
 * Product Studio publishing to BigCommerce (product owner, 2026-10-22).
 *
 * THE ONLY MODULE IN THE APPLICATION THAT CHANGES A STOREFRONT LISTING'S
 * IMAGES OR DESCRIPTION, and the second external write-back after the
 * sale-price writeback. The controls are stacked the same way:
 *
 *   1. product_studio.enabled, product_studio.publish and external.writebacks
 *      must ALL be on. The last two sit in the kill set, so tripping it stops
 *      writes here.
 *   2. The caller must hold products.approve_bigcommerce_update, which Super
 *      Admin and the Admin role hold. Reviewing a draft is explicitly not enough, and neither
 *      is marking it for upload.
 *   3. Only drafts that a reviewer approved AND an Admin then marked
 *      "approved for upload" are sent, each once; the description likewise.
 *   4. A ProductStudioPublishLog row exists BEFORE each request goes out,
 *      carrying the store's prior description and image list, so a crash
 *      mid-write still leaves evidence of what was there.
 *   5. A pre-write read of the live product must succeed. Without it there is
 *      no record to restore from. A 404 on that read is the store saying the
 *      listing is gone (2026-11-11): the catalogue product is retired through
 *      store-removal.ts, so no later run or publish targets it again.
 *
 * One project per call, items sent one after another, and the run stops at
 * the first failure. There is no scheduler, no bulk path and no Inngest
 * function in this file. Two callers exist: the publish server actions (a
 * person pressing "Publish" on one project), and since 2026-10-27 the
 * unattended-run publish module, autopilot-publish.ts, which calls this once
 * per product at the end of that product's run, only when the run's frozen
 * settings ask for publishing, under an Approval row the Super Admin wrote
 * when creating the run, and with that person's permissions re-read from the
 * database at the moment of publishing. Every gate below applies to both.
 *
 * Publishing adds images and replaces the description. It changes the
 * thumbnail only for the image chosen as main, and removes an existing image
 * only when it is this project's own earlier upload being replaced. Name,
 * price, SKU, inventory and visibility are untouched, and the client module
 * offers no method that could change them.
 *
 * The one exception is restoreProductStudioListing (DAT-01n, 2026-12-10),
 * which undoes a project's own publish from its recorded before-snapshot:
 * it removes only images this project uploaded, gives the thumbnail flag back
 * to the image that held it, and puts back the prior description if nobody
 * edited it since. Its only caller is scripts/catalog/restore-studio-listing.ts,
 * dry run by default.
 *
 * publishToTwinListing (2026-12-29) sends the same approved content to a
 * linked listing of the same product on another store: the compositions
 * already on the main listing, the store photos kept for the product, and
 * the description, each once. Same gates as publishing, plus a link to that
 * listing and a Super Admin's approval of the same content there. It adds
 * images and replaces the description, removes only its own earlier copy of
 * a composition that a newer revision replaces, and never changes the
 * thumbnail, name, price, SKU, stock or visibility.
 *
 * copyTwinBacklog (2026-12-30) works through the projects whose content was
 * published to one store and never copied to the same product on another, a
 * batch a Super Admin presses at a time: each project is linked and sent
 * through publishToTwinListing, so every gate above applies to each one, and
 * the batch stops at the first write that fails. No schedule, no worker.
 *
 * READ-ONLY helpers live in publish-read.ts so a page render never loads this
 * module. Only the publish server actions, autopilot-publish.ts and that
 * restore script may import this file.
 */
import { listingMatchesProject, projectMatchesListing } from "./listing-identity";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import {
  buildDescriptionRequestPayload,
  buildImageDeleteRequestPayload,
  buildImageRequestPayload,
  buildImageUpdateRequestPayload,
  deleteBigCommerceProductImage,
  readBigCommerceProductContent,
  updateBigCommerceProductImage,
  uploadBigCommerceProductImage,
  writeBigCommerceProductDescription,
} from "@/server/integrations/bigcommerce/catalog-publish";
import { storeImageCount, storeThumbnailImageId } from "@/server/services/products";
import { retireProductsRemovedFromStore } from "@/server/services/products/store-removal";
import { resolveStoreCredentials } from "@/server/integrations/bigcommerce/store-credentials";
import { logger } from "@/server/logger";

import { ProductStudioInputError } from "./index";
import { stripListingLinks } from "./listing-copy";
import {
  assetCanBeMarked,
  canPublish,
  descriptionNeedsPublish,
  descriptionToHtml,
  latestGeneratedBySlot,
  PUBLISH_PERMISSION,
  resolvePublishTarget,
  selectPublishItems,
  type PublishCandidate,
  type PublishTarget,
  MAX_TWIN_BACKLOG_BATCH,
} from "./publish-eligibility";
import { flagsBlockingPublish, lastPublishedDescriptionHtml } from "./publish-read";
import {
  isRestorePayload,
  planListingRestore,
  type RestorePlan,
  type RestoreSource,
} from "./restore-plan";
import { listTwinBacklog } from "./twin-backlog";
import { linkTwinListing } from "./twin-links";
import { planTwinPublish } from "./twin-publish-plan";
import {
  mainImageMark,
  mayChangeProjectWork,
  mayChangeWorkOf,
  SUPER_ADMIN_WORK_MESSAGE,
} from "./super-admin-work";
import { isWorkflowBusy } from "./workflow-progress";
import { looseSkuKey } from "@/lib/sku-match";

const json = (value: unknown) => JSON.parse(JSON.stringify(value ?? null)) as never;

const ASSET_SELECT = {
  id: true,
  kind: true,
  compositionSlot: true,
  revision: true,
  status: true,
  fileName: true,
  contentType: true,
  bytes: true,
  contentHash: true,
  uploadApprovedAt: true,
  uploadApprovedById: true,
  publishedAt: true,
  bigCommerceImageId: true,
} as const;

async function loadProject(projectId: string) {
  const row = await prisma.productStudioProject.findUnique({
    where: { id: projectId },
    include: {
      product: {
        select: {
          id: true,
          name: true,
          sku: true,
          storeId: true,
          sourceSystem: true,
          sourceId: true,
          metadata: true,
          deletedAt: true,
          store: { select: { name: true } },
        },
      },
      assets: { select: ASSET_SELECT },
      compositions: { select: { slot: true, name: true, status: true } },
    },
  });
  if (!row) throw new ProductStudioInputError("Project not found.");
  return row;
}

type Loaded = Awaited<ReturnType<typeof loadProject>>;

function auditContext(row: Loaded, target: PublishTarget | null) {
  return {
    projectId: row.id,
    projectTitle: row.confirmedTitle ?? row.title,
    productId: row.productId,
    storeId: target?.storeId ?? null,
    sku: target?.sku ?? null,
    bigCommerceProductId: target?.sourceProductId ?? null,
  };
}

async function auditRefusal(args: {
  actorUserId: string;
  row: Loaded;
  target: PublishTarget | null;
  reason: string;
  message: string;
}): Promise<void> {
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.publish_refused",
    entityType: "ProductStudioProject",
    entityId: args.row.id,
    beforeData: { status: args.row.status },
    afterData: {
      ...auditContext(args.row, args.target),
      refusedBecause: args.reason,
      message: args.message,
    },
  });
}

function requirePublishPermission(actorPermissions: readonly string[]): boolean {
  // Re-asserted here, independently of the action layer: this module must
  // not be callable with a project and no proof of authority.
  return actorPermissions.includes(PUBLISH_PERMISSION);
}

// ---------------------------------------------------------------------------
// Marking for upload: internal state only, nothing leaves the Command Center.
// ---------------------------------------------------------------------------

/**
 * Sets or clears the "approved for upload" mark on one approved draft. Needs
 * the publish permission because the mark decides what the publish action
 * sends; it is the selection step of the same approval.
 */
export async function setAssetUploadMark(args: {
  assetId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  marked: boolean;
}): Promise<void> {
  if (!requirePublishPermission(args.actorPermissions)) {
    throw new ProductStudioInputError(
      "Only an Admin or Super Admin can mark Product Studio content for upload to BigCommerce.",
    );
  }
  const asset = await prisma.productStudioAsset.findUnique({
    where: { id: args.assetId },
    select: { ...ASSET_SELECT, projectId: true, uploadApprovedById: true },
  });
  if (!asset) throw new ProductStudioInputError("Draft not found.");
  // A Super Admin's mark set by hand is changed only by a Super Admin
  // (owner, 2026-12-31); a run's mark is the run's work.
  if (
    asset.uploadApprovedAt &&
    !(await mayChangeProjectWork(args.actorPermissions, asset.projectId, [
      { userId: asset.uploadApprovedById, at: asset.uploadApprovedAt },
    ]))
  ) {
    throw new ProductStudioInputError(SUPER_ADMIN_WORK_MESSAGE);
  }
  if (args.marked) {
    const siblings = await prisma.productStudioAsset.findMany({
      where: { projectId: asset.projectId },
      select: ASSET_SELECT,
    });
    const verdict = assetCanBeMarked(asset, siblings);
    if (!verdict.ok) throw new ProductStudioInputError(verdict.reason);
  } else if (asset.publishedAt) {
    throw new ProductStudioInputError(
      "This draft has already been published; its mark is part of the record.",
    );
  }
  // Only if the mark is still as read: a Super Admin's mark set in between
  // is not overwritten.
  const changed = await prisma.productStudioAsset.updateMany({
    where: {
      id: asset.id,
      uploadApprovedAt: asset.uploadApprovedAt,
      uploadApprovedById: asset.uploadApprovedById,
    },
    data: args.marked
      ? { uploadApprovedAt: new Date(), uploadApprovedById: args.actorUserId }
      : { uploadApprovedAt: null, uploadApprovedById: null },
  });
  if (changed.count === 0) {
    throw new ProductStudioInputError("The mark changed meanwhile. Reload the page and try again.");
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.marked ? "product_studio.upload_mark_set" : "product_studio.upload_mark_cleared",
    entityType: "ProductStudioAsset",
    entityId: asset.id,
    afterData: {
      projectId: asset.projectId,
      compositionSlot: asset.compositionSlot,
      revision: asset.revision,
      note: "Internal selection only. Nothing was sent to any store.",
    },
  });
}

/**
 * Chooses which draft becomes the listing's main image on the store
 * (2026-10-26), or clears the choice so the store keeps its current one
 * (or, when it has none, the first published draft takes it). Internal
 * state only; the publish action applies it.
 */
export async function setMainImage(args: {
  projectId: string;
  assetId: string | null;
  actorUserId: string;
  actorPermissions: readonly string[];
}): Promise<void> {
  if (!requirePublishPermission(args.actorPermissions)) {
    throw new ProductStudioInputError(
      "Only an Admin or Super Admin can choose the main image for BigCommerce.",
    );
  }
  const project = await prisma.productStudioProject.findUnique({
    where: { id: args.projectId },
    select: {
      id: true,
      mainImageAssetId: true,
      mainImageChosenById: true,
      mainImageChosenAt: true,
      assets: { select: ASSET_SELECT },
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  // A Super Admin's choice made by hand is changed only by a Super Admin
  // (owner, 2026-12-31); a run's choice is the run's work.
  if (!(await mayChangeProjectWork(args.actorPermissions, project.id, mainImageMark(project)))) {
    throw new ProductStudioInputError(SUPER_ADMIN_WORK_MESSAGE);
  }
  if (args.assetId) {
    const latest = latestGeneratedBySlot(project.assets);
    const chosen = latest.find((asset) => asset.id === args.assetId);
    if (!chosen) {
      throw new ProductStudioInputError(
        "Choose the latest revision of a composition on this project.",
      );
    }
    if (chosen.status !== "approved") {
      throw new ProductStudioInputError(
        "Approve the draft in review before making it the main image.",
      );
    }
  }
  // Only if the choice is still as read: a Super Admin's choice made in
  // between is not overwritten.
  const chosen = await prisma.productStudioProject.updateMany({
    where: {
      id: project.id,
      mainImageAssetId: project.mainImageAssetId,
      mainImageChosenById: project.mainImageChosenById,
      mainImageChosenAt: project.mainImageChosenAt,
    },
    data: {
      mainImageAssetId: args.assetId,
      mainImageChosenById: args.assetId ? args.actorUserId : null,
      mainImageChosenAt: args.assetId ? new Date() : null,
    },
  });
  if (chosen.count === 0) {
    throw new ProductStudioInputError(
      "The main image changed meanwhile. Reload the page and try again.",
    );
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.assetId ? "product_studio.main_image_set" : "product_studio.main_image_cleared",
    entityType: "ProductStudioProject",
    entityId: project.id,
    beforeData: { mainImageAssetId: project.mainImageAssetId },
    afterData: {
      mainImageAssetId: args.assetId,
      note: "Internal choice only. Applied on the next publish; nothing was sent.",
    },
  });
}

/** Sets or clears the "approved for upload" mark on the full description. */
export async function setDescriptionUploadMark(args: {
  projectId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  marked: boolean;
}): Promise<void> {
  if (!requirePublishPermission(args.actorPermissions)) {
    throw new ProductStudioInputError(
      "Only an Admin or Super Admin can mark Product Studio content for upload to BigCommerce.",
    );
  }
  const project = await prisma.productStudioProject.findUnique({
    where: { id: args.projectId },
    select: {
      id: true,
      productId: true,
      longDescription: true,
      descriptionPublishedAt: true,
      descriptionUploadApprovedAt: true,
      descriptionUploadApprovedById: true,
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  if (
    project.descriptionUploadApprovedAt &&
    !(await mayChangeProjectWork(args.actorPermissions, project.id, [
      { userId: project.descriptionUploadApprovedById, at: project.descriptionUploadApprovedAt },
    ]))
  ) {
    throw new ProductStudioInputError(SUPER_ADMIN_WORK_MESSAGE);
  }
  const text = stripListingLinks(project.longDescription ?? "");
  if (args.marked && !text) {
    throw new ProductStudioInputError(
      "This project has no full description yet. Run research or write one on the project page.",
    );
  }
  // A published description may be marked again once it has been edited
  // (2026-10-26): publishing then replaces the store's copy. While the text
  // still matches what the store has, there is nothing to send.
  if (
    args.marked &&
    project.descriptionPublishedAt &&
    !descriptionNeedsPublish({
      text,
      descriptionPublishedAt: project.descriptionPublishedAt,
      publishedDescriptionHtml: await lastPublishedDescriptionHtml(project.id, project.productId),
    })
  ) {
    throw new ProductStudioInputError(
      "The store already has this description. Edit it first; the edited text can then be marked " +
        "and published to replace it.",
    );
  }
  // Only if the mark is still as read (a Super Admin's set in between stays).
  const changed = await prisma.productStudioProject.updateMany({
    where: {
      id: project.id,
      descriptionUploadApprovedAt: project.descriptionUploadApprovedAt,
      descriptionUploadApprovedById: project.descriptionUploadApprovedById,
    },
    data: args.marked
      ? { descriptionUploadApprovedAt: new Date(), descriptionUploadApprovedById: args.actorUserId }
      : { descriptionUploadApprovedAt: null, descriptionUploadApprovedById: null },
  });
  if (changed.count === 0) {
    throw new ProductStudioInputError("The mark changed meanwhile. Reload the page and try again.");
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.marked ? "product_studio.upload_mark_set" : "product_studio.upload_mark_cleared",
    entityType: "ProductStudioProject",
    entityId: project.id,
    afterData: { field: "longDescription", note: "Internal selection only. Nothing was sent." },
  });
}

// ---------------------------------------------------------------------------
// The publish action.
// ---------------------------------------------------------------------------

export type PublishItemResult = {
  kind: PublishCandidate["kind"];
  label: string;
  status: "succeeded" | "failed";
  message: string;
  logId: string;
};

export type PublishResult = {
  status: "succeeded" | "failed";
  items: PublishItemResult[];
  message: string;
};

/**
 * Publishes everything marked for upload on one project to its BigCommerce
 * product. Images first, by slot, then the description; the run stops at the
 * first failure so a partial result is never silently completed.
 */
export async function publishProductStudioProject(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  projectId: string;
}): Promise<PublishResult> {
  const row = await loadProject(args.projectId);

  // ---- Gate 1: permission, re-asserted independently of the action layer ----
  if (!requirePublishPermission(args.actorPermissions)) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: null,
      reason: "missing_permission",
      message: "Caller lacks products.approve_bigcommerce_update.",
    });
    throw new ProductStudioInputError(
      "You do not have permission to publish to BigCommerce. Approving a draft does not grant it.",
    );
  }

  // ---- Gate 2: all three flags -------------------------------------------
  const off = await flagsBlockingPublish();
  if (off.length > 0) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: null,
      reason: "feature_disabled",
      message: "Disabled flags: " + off.join(", "),
    });
    throw new ProductStudioInputError(
      "Publishing is disabled. These flags must all be on: " +
        off.join(", ") +
        ". If the kill switch was tripped, that is why.",
    );
  }

  // ---- Gate 3: eligibility ------------------------------------------------
  const { target, reason: targetReason } = resolvePublishTarget(row.product);
  const items = selectPublishItems({
    project: row,
    assets: row.assets,
    compositions: row.compositions,
    publishedDescriptionHtml: await lastPublishedDescriptionHtml(row.id, row.productId),
    mainImageAssetId: row.mainImageAssetId,
    store: {
      imageCount: storeImageCount(row.product?.metadata),
      thumbnailImageId: storeThumbnailImageId(row.product?.metadata),
    },
  });
  const verdict = canPublish({
    target,
    targetReason,
    items,
    busy: isWorkflowBusy({
      status: row.status,
      compositions: row.compositions,
      assets: row.assets,
    }),
  });
  if (!verdict.allowed) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target,
      reason: verdict.reason,
      message: verdict.message,
    });
    throw new ProductStudioInputError(verdict.message);
  }
  const resolvedTarget = verdict.target;

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.publish_requested",
    entityType: "ProductStudioProject",
    entityId: row.id,
    beforeData: { status: row.status },
    afterData: {
      ...auditContext(row, resolvedTarget),
      items: verdict.items.map((item) =>
        item.kind === "image"
          ? { kind: "image", slot: item.slot, assetId: item.assetId, main: item.isMainImage }
          : item.kind === "main_image"
            ? { kind: "main_image", slot: item.slot, assetId: item.assetId, imageId: item.imageId }
            : { kind: "description" },
      ),
    },
  });

  // ---- Gate 4: credentials for THIS store --------------------------------
  const credentialOutcome = await resolveStoreCredentials(resolvedTarget.storeId);
  if (!credentialOutcome.ok) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: resolvedTarget,
      reason: "missing_credentials",
      message: credentialOutcome.reason,
    });
    throw new ProductStudioInputError(credentialOutcome.reason);
  }
  const credentials = credentialOutcome.credentials;

  // ---- Gate 5: pre-write read, so rollback evidence exists ---------------
  const before = await readBigCommerceProductContent({
    credentials,
    productId: resolvedTarget.sourceProductId,
  });
  if (!before.ok && before.status === 404) {
    // The store says the listing does not exist (2026-11-11). That is the
    // store's own word, so the catalogue product is retired here and now:
    // the products list, the link search and every later run stop offering
    // it, and the project page says why. Nothing was sent.
    await retireProductsRemovedFromStore({
      productIds: [resolvedTarget.productId],
      noticedBy: "publish_read_404",
      actorUserId: args.actorUserId,
      evidence: { projectId: row.id, storeId: resolvedTarget.storeId, message: before.message },
    });
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: resolvedTarget,
      reason: "listing_removed",
      message: before.message,
    });
    throw new ProductStudioInputError(
      "The store no longer lists this product: BigCommerce answered that product " +
        resolvedTarget.sourceProductId +
        " does not exist on " +
        (resolvedTarget.storeName ?? "the store") +
        ". It is now marked as removed from the store here, and nothing was sent. The images stay " +
        "with this project; if the item is still sold under another listing, start a new project " +
        "from that product.",
    );
  }
  if (!before.ok) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: resolvedTarget,
      reason: "pre_write_read_failed",
      message: before.message,
    });
    throw new ProductStudioInputError(
      "Could not read the current BigCommerce listing, so there would be no record to restore " +
        "from. Refusing to publish. " +
        before.message,
    );
  }
  // The live listing must look like the product this project was started
  // from (DAT-01j): a row that two stores once shared could have switched
  // products between the project's creation and now.
  // A manual project's typed title may differ from the listing; its
  // confirmed title (the researched product name) is tried as well.
  const identity = [row.title, row.confirmedTitle]
    .filter((name): name is string => Boolean(name))
    .map((name) => listingMatchesProject(before.snapshot.name, name))
    .reduce((best, next) => (next.ok || next.matched > best.matched ? next : best));
  if (!identity.ok) {
    const message =
      "The live listing is named \u201c" +
      (before.snapshot.name ?? "") +
      "\u201d, but the name this project recorded is \u201c" +
      (row.confirmedTitle ?? row.title) +
      "\u201d.";
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: resolvedTarget,
      reason: "listing_identity_mismatch",
      message:
        message + " (" + String(identity.matched) + " of " + String(identity.words) + " words)",
    });
    throw new ProductStudioInputError(
      message +
        " They do not look like the same product, so nothing was sent to " +
        (resolvedTarget.storeName ?? "the store") +
        ". Check which product this project belongs to; if it was started from another " +
        "listing, start a new project from the right product.",
    );
  }
  const beforeSnapshot = json({
    capturedAt: new Date().toISOString(),
    bigCommerceProductId: resolvedTarget.sourceProductId,
    live: before.snapshot,
  });
  const existingImageCount = before.snapshot.images.length;

  const results: PublishItemResult[] = [];
  const common = {
    projectId: row.id,
    projectTitle: row.confirmedTitle ?? row.title,
    storeId: resolvedTarget.storeId,
    productId: resolvedTarget.productId,
    sourceProductId: resolvedTarget.sourceProductId,
    writtenById: args.actorUserId,
  };

  for (const [index, item] of verdict.items.entries()) {
    if (item.kind === "image") {
      const label = "Composition " + String(item.slot) + " (r" + String(item.revision) + ")";
      // A revision of a published image replaces it (2026-10-26): the new
      // file takes the old image's position and thumbnail flag, and the old
      // image is removed afterwards. The old image is identified only by the
      // id this system recorded when it uploaded it, and only if the store
      // still lists it.
      const replaced =
        item.replacesImageId != null
          ? (before.snapshot.images.find((image) => image.id === item.replacesImageId) ?? null)
          : null;
      const request = {
        productId: resolvedTarget.sourceProductId,
        fileName: item.fileName,
        contentType: item.contentType,
        contentHash: item.contentHash,
        bytes: item.bytes,
        altText: item.altText,
        // The chosen main image goes first and takes the thumbnail flag; the
        // store clears the flag on its previous main image itself.
        sortOrder: item.isMainImage ? 0 : (replaced?.sortOrder ?? existingImageCount + index),
        isThumbnail: item.isMainImage || replaced?.isThumbnail === true,
      };
      // The log row exists before the request goes out.
      const log = await prisma.productStudioPublishLog.create({
        data: {
          ...common,
          assetId: item.assetId,
          kind: "image",
          status: "queued",
          requestPayload: json({
            ...buildImageRequestPayload(request),
            replaces: replaced
              ? {
                  imageId: replaced.id,
                  isThumbnail: replaced.isThumbnail,
                  sortOrder: replaced.sortOrder,
                  then: buildImageDeleteRequestPayload({
                    productId: resolvedTarget.sourceProductId,
                    imageId: replaced.id!,
                  }),
                }
              : null,
          }),
          beforeSnapshot,
        },
        select: { id: true },
      });
      // Read again with the bytes (2026-12-31): a project started again, a
      // rejection or a cleared mark after this publish began means the draft
      // is no longer approved for upload, and it is not sent.
      const bytes = await prisma.productStudioAsset.findUnique({
        where: { id: item.assetId },
        select: { data: true, kind: true, status: true, uploadApprovedAt: true },
      });
      const stillApproved =
        bytes != null &&
        bytes.kind === "generated" &&
        bytes.status === "approved" &&
        bytes.uploadApprovedAt != null;
      const outcome = stillApproved
        ? await uploadBigCommerceProductImage({ credentials, request, data: bytes.data })
        : ({
            ok: false,
            status: "refused",
            message: bytes
              ? "This draft is no longer approved for upload (it was set aside, rejected or unmarked after the publish began). Nothing was sent."
              : "Draft bytes not found.",
            response: null,
          } as const);
      if (!outcome.ok) {
        await prisma.productStudioPublishLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            errorMessage: outcome.message,
            responsePayload: json(outcome.response ?? null),
          },
        });
        await writeAudit({
          actorUserId: args.actorUserId,
          action: "product_studio.publish_failed",
          entityType: "ProductStudioAsset",
          entityId: item.assetId,
          afterData: {
            ...auditContext(row, resolvedTarget),
            logId: log.id,
            error: outcome.message,
          },
        });
        logger.error(
          { projectId: row.id, assetId: item.assetId, logId: log.id, status: outcome.status },
          "product studio image publish failed",
        );
        results.push({
          kind: "image",
          label,
          status: "failed",
          message: outcome.message,
          logId: log.id,
        });
        break;
      }
      const writtenAt = new Date();
      // Only after the replacement is on the store is the old image removed,
      // so a failed upload never leaves the listing one image short.
      let removal: { ok: boolean; message: string | null; response: unknown } | null = null;
      if (replaced?.id != null) {
        const removed = await deleteBigCommerceProductImage({
          credentials,
          productId: resolvedTarget.sourceProductId,
          imageId: replaced.id,
        });
        removal = removed.ok
          ? { ok: true, message: null, response: removed.response }
          : { ok: false, message: removed.message, response: removed.response ?? null };
      }
      await prisma.productStudioPublishLog.update({
        where: { id: log.id },
        data: {
          status: "succeeded",
          writtenAt,
          bigCommerceImageId: outcome.imageId,
          responsePayload: json({ upload: outcome.response, removal }),
          errorMessage:
            removal && !removal.ok
              ? "Replacement uploaded, but the previous image #" +
                String(replaced?.id) +
                " could not be removed: " +
                (removal.message ?? "unknown error") +
                ". Remove it from the BigCommerce control panel."
              : null,
        },
      });
      await prisma.productStudioAsset.update({
        where: { id: item.assetId },
        data: { publishedAt: writtenAt, bigCommerceImageId: outcome.imageId },
      });
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "product_studio.publish_succeeded",
        entityType: "ProductStudioAsset",
        entityId: item.assetId,
        afterData: {
          ...auditContext(row, resolvedTarget),
          logId: log.id,
          bigCommerceImageId: outcome.imageId,
          replacedImageId: replaced?.id ?? null,
          replacedImageRemoved: removal ? removal.ok : null,
        },
      });
      results.push({
        kind: "image",
        label,
        status: "succeeded",
        message: replaced
          ? "Replaced image #" +
            String(replaced.id) +
            " with image id " +
            String(outcome.imageId ?? "unknown") +
            (removal && !removal.ok
              ? ", but the old image could not be removed: " + (removal.message ?? "unknown error")
              : "") +
            "."
          : "Added to the listing as image id " + String(outcome.imageId ?? "unknown") + ".",
        logId: log.id,
      });
      continue;
    }

    if (item.kind === "main_image") {
      // A draft already on the store becomes its main image in place
      // (2026-10-26): one PUT setting the thumbnail flag and first position.
      const label = "Composition " + String(item.slot) + " (r" + String(item.revision) + ")";
      const update = {
        productId: resolvedTarget.sourceProductId,
        imageId: item.imageId,
        isThumbnail: true,
        sortOrder: 0,
      };
      const log = await prisma.productStudioPublishLog.create({
        data: {
          ...common,
          assetId: item.assetId,
          kind: "image",
          status: "queued",
          requestPayload: json({ ...buildImageUpdateRequestPayload(update), promotesToMain: true }),
          beforeSnapshot,
        },
        select: { id: true },
      });
      // Read again (2026-12-31): a draft set aside when the project was
      // started again after this publish began is not made the main image.
      const promoted = await prisma.productStudioAsset.findUnique({
        where: { id: item.assetId },
        select: { kind: true, status: true },
      });
      const outcome =
        promoted?.kind === "generated" && promoted.status === "approved"
          ? await updateBigCommerceProductImage({ credentials, ...update })
          : ({
              ok: false,
              status: "refused",
              message:
                "This draft is no longer approved (it was set aside or rejected after the publish began), so it was not made the main image.",
              response: null,
            } as const);
      if (!outcome.ok) {
        await prisma.productStudioPublishLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            errorMessage: outcome.message,
            responsePayload: json(outcome.response ?? null),
          },
        });
        await writeAudit({
          actorUserId: args.actorUserId,
          action: "product_studio.publish_failed",
          entityType: "ProductStudioAsset",
          entityId: item.assetId,
          afterData: {
            ...auditContext(row, resolvedTarget),
            logId: log.id,
            error: outcome.message,
          },
        });
        results.push({
          kind: "main_image",
          label,
          status: "failed",
          message: "Could not make it the main image: " + outcome.message,
          logId: log.id,
        });
        break;
      }
      await prisma.productStudioPublishLog.update({
        where: { id: log.id },
        data: {
          status: "succeeded",
          writtenAt: new Date(),
          bigCommerceImageId: item.imageId,
          responsePayload: json(outcome.response),
        },
      });
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "product_studio.publish_succeeded",
        entityType: "ProductStudioAsset",
        entityId: item.assetId,
        afterData: {
          ...auditContext(row, resolvedTarget),
          logId: log.id,
          bigCommerceImageId: item.imageId,
          promotedToMain: true,
        },
      });
      results.push({
        kind: "main_image",
        label,
        status: "succeeded",
        message: "Now the listing's main image (image id " + String(item.imageId) + ").",
        logId: log.id,
      });
      continue;
    }

    // The description.
    const html = descriptionToHtml(item.text);
    const log = await prisma.productStudioPublishLog.create({
      data: {
        ...common,
        kind: "description",
        status: "queued",
        requestPayload: json(
          buildDescriptionRequestPayload({ productId: resolvedTarget.sourceProductId, html }),
        ),
        beforeSnapshot,
      },
      select: { id: true },
    });
    // Read again (2026-12-31): a project started again, or a mark cleared or
    // an edit made after this publish began, means the description is no
    // longer approved for upload, and it is not sent.
    const current = await prisma.productStudioProject.findUnique({
      where: { id: row.id },
      select: { descriptionUploadApprovedAt: true, longDescription: true },
    });
    const descriptionStillApproved =
      current?.descriptionUploadApprovedAt != null &&
      current.longDescription != null &&
      descriptionToHtml(stripListingLinks(current.longDescription)) === html;
    const outcome = descriptionStillApproved
      ? await writeBigCommerceProductDescription({
          credentials,
          productId: resolvedTarget.sourceProductId,
          html,
        })
      : ({
          ok: false,
          status: "refused",
          message:
            "The description is no longer approved for upload (the project was started again, or the text or its mark changed after the publish began). Nothing was sent.",
          response: null,
        } as const);
    if (!outcome.ok) {
      await prisma.productStudioPublishLog.update({
        where: { id: log.id },
        data: {
          status: "failed",
          errorMessage: outcome.message,
          responsePayload: json(outcome.response ?? null),
        },
      });
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "product_studio.publish_failed",
        entityType: "ProductStudioProject",
        entityId: row.id,
        afterData: { ...auditContext(row, resolvedTarget), logId: log.id, error: outcome.message },
      });
      logger.error(
        { projectId: row.id, logId: log.id, status: outcome.status },
        "product studio description publish failed",
      );
      results.push({
        kind: "description",
        label: "Full description",
        status: "failed",
        message: outcome.message,
        logId: log.id,
      });
      break;
    }
    const writtenAt = new Date();
    await prisma.productStudioPublishLog.update({
      where: { id: log.id },
      data: { status: "succeeded", writtenAt, responsePayload: json(outcome.response) },
    });
    await prisma.productStudioProject.update({
      where: { id: row.id },
      data: { descriptionPublishedAt: writtenAt },
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.publish_succeeded",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: { ...auditContext(row, resolvedTarget), logId: log.id, field: "description" },
    });
    results.push({
      kind: "description",
      label: "Full description",
      status: "succeeded",
      message: "The listing's description was replaced.",
      logId: log.id,
    });
  }

  // The local Product row is deliberately not updated: BigCommerce owns
  // description and image status, and the next sync brings them back.
  const failed = results.filter((item) => item.status === "failed");
  const sent = results.length - failed.length;
  const remaining = verdict.items.length - results.length;
  // A project whose content reached the store is approved (product owner,
  // 2026-10-28): what a Super Admin chose to publish is the listing now,
  // whatever drafts were rejected along the way. Only a complete, successful
  // publish does this, and only from needs_review; a failure leaves the
  // status alone so the page still says what is outstanding.
  if (failed.length === 0 && sent > 0 && row.status === "needs_review") {
    await prisma.productStudioProject.update({
      where: { id: row.id },
      data: { status: "approved" },
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.project_approved_on_publish",
      entityType: "ProductStudioProject",
      entityId: row.id,
      beforeData: { status: row.status },
      afterData: { status: "approved", publishedItems: sent },
    });
  }
  return {
    status: failed.length > 0 ? "failed" : "succeeded",
    items: results,
    message:
      failed.length > 0
        ? String(sent) +
          " item" +
          (sent === 1 ? "" : "s") +
          " published, then " +
          failed[0]!.label +
          " failed" +
          (remaining > 0 ? " and " + String(remaining) + " more were not attempted" : "") +
          ". Fix the cause and publish again; what succeeded is not resent."
        : String(sent) + " item" + (sent === 1 ? "" : "s") + " published to BigCommerce.",
  };
}

// ---------------------------------------------------------------------------
// Restoring a listing a publish changed (DAT-01n, 2026-12-10)
// ---------------------------------------------------------------------------

export type RestoreStep = {
  kind: "thumbnail" | "delete_image" | "description";
  imageId: number | null;
  status: "succeeded" | "failed";
  message: string | null;
};

export type RestoreResult = {
  projectId: string;
  storeId: string;
  sourceProductId: string;
  liveName: string | null;
  applied: boolean;
  plan: Extract<RestorePlan, { ok: true }>;
  steps: RestoreStep[];
};

/**
 * Puts a listing back the way it was before this project's publish, using
 * the before-snapshot the publish recorded. Same gates as publishing
 * (permission, all three flags, store credentials, a live read first), the
 * pure plan in restore-plan.ts decides what to undo, and every write gets its
 * log row before it goes out. Order: the original thumbnail first, so
 * removing the Studio images never leaves the store to choose one; then the
 * Studio images; then the description. Stops at the first failure.
 *
 * `apply: false` reads and plans only. On success the project's upload and
 * publish marks are cleared, so nothing sends that content again.
 */
export async function restoreProductStudioListing(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  projectId: string;
  apply: boolean;
  /**
   * The listing to restore (2026-12-29): the project's own product by
   * default, or a linked listing on another store that it published to.
   */
  productId?: string | null;
}): Promise<RestoreResult> {
  const row = await loadProject(args.projectId);
  const targetProductId = args.productId ?? row.productId;
  const restoringMain = targetProductId === row.productId;

  if (!requirePublishPermission(args.actorPermissions)) {
    await auditRefusal({
      actorUserId: args.actorUserId,
      row,
      target: null,
      reason: "missing_permission",
      message: "Restore: caller lacks " + PUBLISH_PERMISSION + ".",
    });
    throw new ProductStudioInputError(
      "Restoring a listing needs the same permission as publishing to it.",
    );
  }
  // Undoing a Super Admin's publish is a Super Admin's call (owner, 2026-12-31).
  if (targetProductId) {
    // Who published to this listing; an earlier restore is not a publish.
    const writers = async () =>
      (
        await prisma.productStudioPublishLog.findMany({
          where: { projectId: row.id, productId: targetProductId, status: "succeeded" },
          select: { writtenById: true, requestPayload: true },
        })
      )
        .filter((log) => !isRestorePayload(log.requestPayload))
        .map((log) => log.writtenById);
    // A restore of the main listing also clears the pending upload marks and
    // the description's mark; a Super Admin's set by hand stay theirs.
    const pendingMarks = restoringMain
      ? [
          ...row.assets
            .filter((asset) => asset.uploadApprovedAt && !asset.publishedAt)
            .map((asset) => ({ userId: asset.uploadApprovedById, at: asset.uploadApprovedAt })),
          ...(row.descriptionUploadApprovedAt
            ? [{ userId: row.descriptionUploadApprovedById, at: row.descriptionUploadApprovedAt }]
            : []),
        ]
      : [];
    if (
      !(await mayChangeWorkOf(args.actorPermissions, writers)) ||
      !(await mayChangeProjectWork(args.actorPermissions, row.id, pendingMarks))
    ) {
      throw new ProductStudioInputError(
        "A Super Admin published to this listing, so only a Super Admin can restore it.",
      );
    }
  }
  if (args.apply) {
    const off = await flagsBlockingPublish();
    if (off.length > 0) {
      await auditRefusal({
        actorUserId: args.actorUserId,
        row,
        target: null,
        reason: "feature_disabled",
        message: "Restore: disabled flags: " + off.join(", "),
      });
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "product_studio.restore_refused",
        entityType: "ProductStudioProject",
        entityId: row.id,
        afterData: {
          projectId: row.id,
          apply: true,
          refusedBecause: "feature_disabled",
          disabledFlags: off,
        },
      });
      throw new ProductStudioInputError(
        "Restoring writes to the store, so these flags must all be on: " + off.join(", ") + ".",
      );
    }
  }

  // Every succeeded write this project made, oldest first. Restores are
  // logged too (marked `restore: true`) and are not themselves undone.
  const logs = (
    await prisma.productStudioPublishLog.findMany({
      where: { projectId: row.id, productId: targetProductId, status: "succeeded" },
      orderBy: { createdAt: "asc" },
      select: {
        kind: true,
        storeId: true,
        sourceProductId: true,
        bigCommerceImageId: true,
        requestPayload: true,
        beforeSnapshot: true,
      },
    })
  ).filter((log) => !isRestorePayload(log.requestPayload));
  // Every refusal leaves an audit row, as a publish refusal does.
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.restore_refused",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: { projectId: row.id, apply: args.apply, refusedBecause: reason, message },
    });
    throw new ProductStudioInputError(message);
  };
  const first = logs[0];
  const original = first ? snapshotLive(first.beforeSnapshot) : null;
  if (!first || !original) {
    return refuse(
      "no_snapshot",
      "This project has no succeeded publish with a before-snapshot, so there is nothing to restore from.",
    );
  }
  const storeId = first.storeId;
  const sourceProductId = first.sourceProductId;
  if (logs.some((log) => log.storeId !== storeId || log.sourceProductId !== sourceProductId)) {
    return refuse(
      "multiple_listings",
      "This project published to more than one listing; restore it by hand from its publish log.",
    );
  }
  const descriptionLogs = logs.filter((log) => log.kind === "description");
  const lastDescription = descriptionLogs[descriptionLogs.length - 1];
  const source: RestoreSource = {
    original,
    uploadedImageIds: logs
      .filter((log) => log.kind === "image" && log.bigCommerceImageId != null)
      .map((log) => log.bigCommerceImageId!),
    publishedDescriptionHtml: lastDescription
      ? payloadDescription(lastDescription.requestPayload)
      : null,
  };

  const credentialOutcome = await resolveStoreCredentials(storeId);
  if (!credentialOutcome.ok) return refuse("missing_credentials", credentialOutcome.reason);
  const credentials = credentialOutcome.credentials;
  const live = await readBigCommerceProductContent({ credentials, productId: sourceProductId });
  if (!live.ok) {
    return refuse(
      "pre_write_read_failed",
      "Could not read the live listing, so nothing will be restored. " + live.message,
    );
  }

  const plan = planListingRestore(source, live.snapshot);
  const context = {
    projectId: row.id,
    projectTitle: row.confirmedTitle ?? row.title,
    storeId,
    bigCommerceProductId: sourceProductId,
    liveName: live.snapshot.name,
  };
  if (!plan.ok) {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.restore_refused",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: { ...context, refusedBecause: plan.reason, message: plan.message },
    });
    throw new ProductStudioInputError(plan.message);
  }
  const result: RestoreResult = {
    projectId: row.id,
    storeId,
    sourceProductId,
    liveName: live.snapshot.name,
    applied: false,
    plan,
    steps: [],
  };
  if (!args.apply) return result;
  if (!plan.thumbnail && plan.deleteImageIds.length === 0 && !plan.description) {
    // Nothing left to undo: no write, no audit noise.
    result.applied = true;
    return result;
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.restore_requested",
    entityType: "ProductStudioProject",
    entityId: row.id,
    afterData: { ...context, plan },
  });

  const beforeSnapshot = json({
    capturedAt: new Date().toISOString(),
    bigCommerceProductId: sourceProductId,
    live: live.snapshot,
  });
  const common = {
    projectId: row.id,
    projectTitle: row.confirmedTitle ?? row.title,
    storeId,
    productId: targetProductId,
    sourceProductId,
    writtenById: args.actorUserId,
    beforeSnapshot,
  };
  // One write: its log row first, then the call, then the outcome on the row.
  const step = async (
    kind: RestoreStep["kind"],
    imageId: number | null,
    payload: unknown,
    send: () => Promise<
      { ok: true; response: unknown } | { ok: false; message: string; response?: unknown }
    >,
  ): Promise<boolean> => {
    const log = await prisma.productStudioPublishLog.create({
      data: {
        ...common,
        kind: kind === "description" ? "description" : "image",
        bigCommerceImageId: imageId,
        status: "queued",
        requestPayload: json({ restore: true, step: kind, ...(payload as object) }),
      },
      select: { id: true },
    });
    const outcome = await send();
    await prisma.productStudioPublishLog.update({
      where: { id: log.id },
      data: outcome.ok
        ? { status: "succeeded", responsePayload: json(outcome.response), writtenAt: new Date() }
        : {
            status: "failed",
            errorMessage: outcome.message,
            responsePayload: json(outcome.response ?? null),
          },
    });
    result.steps.push({
      kind,
      imageId,
      status: outcome.ok ? "succeeded" : "failed",
      message: outcome.ok ? null : outcome.message,
    });
    return outcome.ok;
  };

  let ok = true;
  if (plan.thumbnail) {
    const request = {
      productId: sourceProductId,
      imageId: plan.thumbnail.imageId,
      isThumbnail: true,
      sortOrder: plan.thumbnail.sortOrder,
    };
    ok = await step("thumbnail", request.imageId, buildImageUpdateRequestPayload(request), () =>
      updateBigCommerceProductImage({ credentials, ...request }),
    );
  }
  for (const imageId of plan.deleteImageIds) {
    if (!ok) break;
    const request = { productId: sourceProductId, imageId };
    ok = await step("delete_image", imageId, buildImageDeleteRequestPayload(request), () =>
      deleteBigCommerceProductImage({ credentials, ...request }),
    );
  }
  if (ok && plan.description) {
    const request = { productId: sourceProductId, html: plan.description.html };
    ok = await step("description", null, buildDescriptionRequestPayload(request), () =>
      writeBigCommerceProductDescription({ credentials, ...request }),
    );
  }
  result.applied = ok;

  if (ok && restoringMain) {
    // Nothing should send this content to the listing again. A linked
    // listing's restore leaves these marks alone: they are the main listing's.
    await prisma.productStudioAsset.updateMany({
      where: { projectId: row.id, bigCommerceImageId: { in: [...source.uploadedImageIds] } },
      data: {
        uploadApprovedAt: null,
        uploadApprovedById: null,
        publishedAt: null,
        bigCommerceImageId: null,
      },
    });
    // Drafts marked for upload but never sent lose the mark too.
    await prisma.productStudioAsset.updateMany({
      where: { projectId: row.id, publishedAt: null, uploadApprovedAt: { not: null } },
      data: { uploadApprovedAt: null, uploadApprovedById: null },
    });
    await prisma.productStudioProject.update({
      where: { id: row.id },
      data: {
        descriptionUploadApprovedAt: null,
        descriptionUploadApprovedById: null,
        descriptionPublishedAt: null,
      },
    });
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: ok ? "product_studio.listing_restored" : "product_studio.restore_failed",
    entityType: "ProductStudioProject",
    entityId: row.id,
    afterData: { ...context, steps: result.steps, notes: plan.notes },
  });
  if (!ok) {
    logger.error({ projectId: row.id, steps: result.steps }, "product studio restore failed");
  }
  return result;
}

function payloadDescription(payload: unknown): string | null {
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = (payload as { body?: { description?: unknown } }).body;
  return typeof body?.description === "string" ? body.description : null;
}

function snapshotLive(snapshot: unknown): RestoreSource["original"] | null {
  if (!snapshot || typeof snapshot !== "object") return null;
  const live = (snapshot as { live?: unknown }).live;
  if (!live || typeof live !== "object") return null;
  const record = live as { name?: unknown; sku?: unknown; description?: unknown; images?: unknown };
  if (!Array.isArray(record.images)) return null;
  return {
    name: typeof record.name === "string" ? record.name : null,
    sku: typeof record.sku === "string" ? record.sku : null,
    description: typeof record.description === "string" ? record.description : null,
    images: record.images as RestoreSource["original"]["images"],
  };
}

// ---------------------------------------------------------------------------
// Publishing to a linked listing on another store (2026-12-29).
// ---------------------------------------------------------------------------

/** How long a publish to a linked listing holds it; a crashed run frees it after this. */
const TWIN_PUBLISH_HOLD_MS = 10 * 60_000;

export type TwinPublishResult = {
  status: "succeeded" | "failed" | "nothing_to_send";
  items: PublishItemResult[];
  message: string;
};

/**
 * Sends the project's approved content to a linked listing of the same
 * product on another store. `approve` records the Super Admin's approval of
 * the same content on that listing, once, before anything is sent; without a
 * recorded approval nothing goes out. Images first, then the description;
 * the run stops at the first failure.
 */
export async function publishToTwinListing(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  projectId: string;
  productId: string;
  approve: boolean;
}): Promise<TwinPublishResult> {
  const row = await loadProject(args.projectId);
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.twin_publish_refused",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: {
        projectId: row.id,
        twinProductId: args.productId,
        refusedBecause: reason,
        message,
      },
    });
    throw new ProductStudioInputError(message);
  };

  if (!requirePublishPermission(args.actorPermissions)) {
    return refuse(
      "missing_permission",
      "Publishing to another store's listing needs the same permission as publishing.",
    );
  }
  const off = await flagsBlockingPublish();
  if (off.length > 0) {
    return refuse(
      "feature_disabled",
      "Publishing is disabled. These flags must all be on: " + off.join(", ") + ".",
    );
  }
  const link = await prisma.productStudioListing.findUnique({
    where: { projectId_productId: { projectId: row.id, productId: args.productId } },
    select: { id: true, approvedAt: true, approvedFingerprint: true },
  });
  if (!link) return refuse("not_linked", "Link that listing to this project first.");
  const main = row.product;
  if (!main || main.deletedAt) {
    return refuse("main_listing_missing", "The main listing is missing or removed from its store.");
  }
  // Started again with a new photograph (2026-12-31): what the main listing
  // has was made from the wrong one, so nothing is copied from it until the
  // main listing is published to again.
  if (row.startedAgainAt) {
    // A restore step is not a publish of new content, so it does not count.
    const sinceRestart = await prisma.productStudioPublishLog.findMany({
      where: {
        projectId: row.id,
        productId: main.id,
        status: "succeeded",
        createdAt: { gt: row.startedAgainAt },
      },
      select: { requestPayload: true },
      take: 50,
    });
    if (!sinceRestart.some((log) => !isRestorePayload(log.requestPayload))) {
      return refuse(
        "started_again",
        "This project was started again with a new photograph. Publish the new content to the main listing first; then it can be copied here.",
      );
    }
  }
  // The main listing must still be the product this project was made for.
  if (!projectMatchesListing(row, main.name)) {
    return refuse(
      "main_listing_mismatch",
      "This project's main listing is now a different product, so nothing is sent from it.",
    );
  }
  const twin = await prisma.product.findUnique({
    where: { id: args.productId },
    select: {
      id: true,
      name: true,
      sku: true,
      storeId: true,
      sourceSystem: true,
      sourceId: true,
      metadata: true,
      deletedAt: true,
      store: { select: { name: true } },
    },
  });
  // The same product on another store: a different store, the same SKU, a
  // name that agrees with the main listing's.
  if (
    !twin ||
    twin.id === main.id ||
    twin.storeId === main.storeId ||
    !looseSkuKey(twin.sku) ||
    looseSkuKey(twin.sku) !== looseSkuKey(main.sku) ||
    !listingMatchesProject(twin.name, main.name).ok
  ) {
    return refuse(
      "not_a_twin",
      "That listing is not the same product on another store, so nothing was sent.",
    );
  }
  const { target, reason: targetReason } = resolvePublishTarget(twin);
  if (!target) return refuse("no_target", targetReason ?? "That listing cannot be published to.");
  // Two projects writing one listing would overwrite each other's description.
  // Its own project, or another project that has linked it too.
  const rival = await prisma.productStudioProject.count({
    where: {
      id: { not: row.id },
      status: { notIn: ["failed", "archived"] },
      OR: [{ productId: twin.id }, { twinListings: { some: { productId: twin.id } } }],
    },
  });
  if (rival > 0) {
    return refuse(
      "twin_has_own_project",
      "That listing has a Studio project of its own. Finish one project and delete the other first.",
    );
  }
  if (isWorkflowBusy({ status: row.status, compositions: row.compositions, assets: row.assets })) {
    return refuse("busy", "Wait for the worker to finish with this project.");
  }

  // One publish to a listing at a time: a second press finds it held. Taken
  // before the plan is read, so a run that just finished is seen in the plan.
  const holdUntil = new Date(Date.now() + TWIN_PUBLISH_HOLD_MS);
  const claimed = await prisma.productStudioListing.updateMany({
    where: {
      id: link.id,
      OR: [{ publishingUntil: null }, { publishingUntil: { lt: new Date() } }],
    },
    data: { publishingUntil: holdUntil },
  });
  if (claimed.count === 0) {
    return refuse(
      "in_progress",
      "A publish to that listing is already running. Wait for it to finish.",
    );
  }
  try {
    const twinAssets = await prisma.productStudioAsset.findMany({
      where: { projectId: row.id },
      select: { ...ASSET_SELECT, origin: true, storeProductId: true, keepForListing: true },
    });
    // A kept photo is sent only if it came from the main listing or from a
    // listing that is plainly the same product: the same SKU, an agreeing name.
    const photoSourceIds = [
      ...new Set(
        twinAssets
          .map((asset) => asset.storeProductId)
          .filter((id): id is string => !!id && id !== main.id),
      ),
    ];
    const photoSources =
      photoSourceIds.length > 0
        ? await prisma.product.findMany({
            // Live listings only, as the project page counts them.
            where: { id: { in: photoSourceIds }, deletedAt: null },
            select: { id: true, name: true, sku: true },
          })
        : [];
    const trustedPhotoSources = new Set([
      main.id,
      ...photoSources
        .filter(
          (source) =>
            looseSkuKey(source.sku) === looseSkuKey(main.sku) &&
            listingMatchesProject(source.name, main.name).ok,
        )
        .map((source) => source.id),
    ]);
    const plan = planTwinPublish({
      twinProductId: twin.id,
      title: row.confirmedTitle ?? row.title,
      assets: twinAssets,
      compositions: row.compositions,
      // Not a description written before the project was started again.
      mainDescriptionHtml: await lastPublishedDescriptionHtml(row.id, main.id, row.startedAgainAt),
      twinLogs: await prisma.productStudioPublishLog.findMany({
        where: { projectId: row.id, productId: twin.id, status: "succeeded" },
        orderBy: { createdAt: "asc" },
        select: { kind: true, assetId: true, bigCommerceImageId: true, requestPayload: true },
      }),
      trustedPhotoSources,
    });
    // An approval covers the content it was given for; new content asks again.
    const approvalNeeded = !link.approvedAt || link.approvedFingerprint !== plan.contentFingerprint;
    if (approvalNeeded && !args.approve) {
      return refuse(
        "not_approved",
        link.approvedAt
          ? "The content has changed since it was approved for that listing. Tick the box to approve it again."
          : "Tick the box to approve the same images and description on that listing.",
      );
    }
    if (plan.images.length === 0 && !plan.descriptionHtml) {
      return {
        status: "nothing_to_send",
        items: [],
        message:
          "That listing already has everything published to the main listing and every kept photo.",
      };
    }

    const context = {
      projectId: row.id,
      twinProductId: twin.id,
      storeId: target.storeId,
      sku: target.sku,
      bigCommerceProductId: target.sourceProductId,
    };
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.twin_publish_requested",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: {
        ...context,
        images: plan.images.map((item) => ({ assetId: item.assetId, source: item.source })),
        description: plan.descriptionHtml != null,
      },
    });

    const credentialOutcome = await resolveStoreCredentials(target.storeId);
    if (!credentialOutcome.ok) return refuse("missing_credentials", credentialOutcome.reason);
    const credentials = credentialOutcome.credentials;

    const before = await readBigCommerceProductContent({
      credentials,
      productId: target.sourceProductId,
    });
    if (!before.ok && before.status === 404) {
      await retireProductsRemovedFromStore({
        productIds: [twin.id],
        noticedBy: "publish_read_404",
        actorUserId: args.actorUserId,
        evidence: { projectId: row.id, storeId: target.storeId, message: before.message },
      });
      return refuse(
        "listing_removed",
        "The store no longer lists that product, so nothing was sent; it is now marked removed here.",
      );
    }
    if (!before.ok) {
      return refuse(
        "pre_write_read_failed",
        "Could not read that listing, so there would be no record to restore from. " +
          before.message,
      );
    }
    if (!listingMatchesProject(before.snapshot.name, main.name).ok) {
      return refuse(
        "listing_identity_mismatch",
        "That listing is now named \u201c" +
          (before.snapshot.name ?? "") +
          "\u201d, which does not look like \u201c" +
          main.name +
          "\u201d, so nothing was sent.",
      );
    }
    if (!before.snapshot.sku || looseSkuKey(before.snapshot.sku) !== looseSkuKey(main.sku)) {
      return refuse(
        "listing_sku_mismatch",
        "That listing's SKU is now " +
          (before.snapshot.sku || "empty") +
          ", not " +
          (main.sku ?? "") +
          ", so nothing was sent.",
      );
    }
    // Every check passed: the approval is recorded now, before the first write.
    if (approvalNeeded) {
      await prisma.productStudioListing.update({
        where: { id: link.id },
        data: {
          approvedAt: new Date(),
          approvedById: args.actorUserId,
          approvedFingerprint: plan.contentFingerprint,
        },
      });
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "product_studio.twin_content_approved",
        entityType: "ProductStudioProject",
        entityId: row.id,
        afterData: {
          twinProductId: twin.id,
          storeId: target.storeId,
          storeName: target.storeName,
          fingerprint: plan.contentFingerprint,
          images: plan.images.map((item) => item.assetId),
          description: plan.descriptionHtml != null,
        },
      });
    }
    const beforeSnapshot = json({
      capturedAt: new Date().toISOString(),
      bigCommerceProductId: target.sourceProductId,
      live: before.snapshot,
    });
    const existingImageCount = before.snapshot.images.length;
    const common = {
      projectId: row.id,
      projectTitle: row.confirmedTitle ?? row.title,
      storeId: target.storeId,
      productId: twin.id,
      sourceProductId: target.sourceProductId,
      writtenById: args.actorUserId,
    };
    const results: PublishItemResult[] = [];
    let failed = false;

    for (const [index, item] of plan.images.entries()) {
      // Only this project's own earlier copy on this listing, and only if the
      // store still lists it, is replaced.
      const replaced =
        item.replacesImageId != null
          ? (before.snapshot.images.find((image) => image.id === item.replacesImageId) ?? null)
          : null;
      const request = {
        productId: target.sourceProductId,
        fileName: item.fileName,
        contentType: item.contentType,
        contentHash: item.contentHash,
        bytes: item.bytes,
        altText: item.altText,
        sortOrder: replaced?.sortOrder ?? existingImageCount + index,
        isThumbnail: replaced?.isThumbnail === true,
      };
      const log = await prisma.productStudioPublishLog.create({
        data: {
          ...common,
          assetId: item.assetId,
          kind: "image",
          status: "queued",
          requestPayload: json({
            ...buildImageRequestPayload(request),
            twin: true,
            source: item.source,
            replaces: replaced ? { imageId: replaced.id } : null,
          }),
          beforeSnapshot,
        },
        select: { id: true },
      });
      const bytes = await prisma.productStudioAsset.findUnique({
        where: { id: item.assetId },
        select: { data: true },
      });
      const outcome = bytes
        ? await uploadBigCommerceProductImage({ credentials, request, data: bytes.data })
        : ({
            ok: false,
            status: "refused",
            message: "Image bytes not found.",
            response: null,
          } as const);
      if (!outcome.ok) {
        await prisma.productStudioPublishLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            errorMessage: outcome.message,
            responsePayload: json(outcome.response ?? null),
          },
        });
        results.push({
          kind: "image",
          label: item.label,
          status: "failed",
          message: outcome.message,
          logId: log.id,
        });
        failed = true;
        break;
      }
      let removal: { ok: boolean; message: string | null } | null = null;
      if (replaced?.id != null) {
        const removed = await deleteBigCommerceProductImage({
          credentials,
          productId: target.sourceProductId,
          imageId: replaced.id,
        });
        removal = removed.ok
          ? { ok: true, message: null }
          : { ok: false, message: removed.message };
      }
      await prisma.productStudioPublishLog.update({
        where: { id: log.id },
        data: {
          status: "succeeded",
          writtenAt: new Date(),
          bigCommerceImageId: outcome.imageId,
          responsePayload: json({ upload: outcome.response, removal }),
          errorMessage:
            removal && !removal.ok
              ? "Uploaded, but the earlier copy #" +
                String(replaced?.id) +
                " could not be removed: " +
                (removal.message ?? "unknown error")
              : null,
        },
      });
      results.push({
        kind: "image",
        label: item.label,
        status: "succeeded",
        message: "Added as image id " + String(outcome.imageId ?? "unknown") + ".",
        logId: log.id,
      });
    }

    if (!failed && plan.descriptionHtml) {
      const request = { productId: target.sourceProductId, html: plan.descriptionHtml };
      const log = await prisma.productStudioPublishLog.create({
        data: {
          ...common,
          kind: "description",
          status: "queued",
          requestPayload: json({ ...buildDescriptionRequestPayload(request), twin: true }),
          beforeSnapshot,
        },
        select: { id: true },
      });
      const outcome = await writeBigCommerceProductDescription({ credentials, ...request });
      await prisma.productStudioPublishLog.update({
        where: { id: log.id },
        data: outcome.ok
          ? { status: "succeeded", writtenAt: new Date(), responsePayload: json(outcome.response) }
          : {
              status: "failed",
              errorMessage: outcome.message,
              responsePayload: json(outcome.response ?? null),
            },
      });
      results.push({
        kind: "description",
        label: "Description",
        status: outcome.ok ? "succeeded" : "failed",
        message: outcome.ok ? "Description written." : outcome.message,
        logId: log.id,
      });
      failed = !outcome.ok;
    }

    await writeAudit({
      actorUserId: args.actorUserId,
      action: failed
        ? "product_studio.twin_publish_failed"
        : "product_studio.twin_publish_succeeded",
      entityType: "ProductStudioProject",
      entityId: row.id,
      afterData: { ...context, items: results },
    });
    if (failed) logger.error({ ...context, items: results }, "product studio twin publish failed");
    const sent = results.filter((item) => item.status === "succeeded").length;
    return {
      status: failed ? "failed" : "succeeded",
      items: results,
      message: failed
        ? `Stopped at a failure after ${sent} item${sent === 1 ? "" : "s"}. Nothing after it was sent.`
        : `Sent ${sent} item${sent === 1 ? "" : "s"} to ${target.storeName ?? "the store"}.`,
    };
  } finally {
    // Only this run's own hold: a run past its time must not free another's.
    await prisma.productStudioListing.updateMany({
      where: { id: link.id, publishingUntil: holdUntil },
      data: { publishingUntil: null },
    });
  }
}

// ---------------------------------------------------------------------------
// The backlog of content never copied to the other store (2026-12-30).
// ---------------------------------------------------------------------------

export { TWIN_BACKLOG_BATCH_SIZES } from "./publish-eligibility";

/** A batch stops starting new projects after this long. */
const TWIN_BACKLOG_TIME_BUDGET_MS = 10 * 60_000;

export type TwinBacklogItem = {
  projectId: string;
  title: string;
  sku: string;
  status: "sent" | "nothing_to_send" | "refused" | "failed";
  message: string;
};

export type TwinBacklogResult = {
  items: TwinBacklogItem[];
  stoppedBecause: "done" | "write_failed" | "time" | "switched_off" | "error";
};

/** One batch per target store at a time, in this process (one web instance). */
const runningBacklogStores = new Set<string>();

/**
 * Links and publishes the next `limit` backlog projects to their listing on
 * the target store, one after another. The ticked box is the Super Admin's
 * approval of each project's content on its listing there, recorded per link
 * as publishToTwinListing records it. A refusal (a name check, a twin with
 * its own project) is noted, the link this batch made for it is removed, and
 * the batch goes on; a write that fails, the publish switches turning off,
 * or an unexpected error stops it. The batch audit is written whatever
 * happened.
 */
export async function copyTwinBacklog(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  targetStoreId: string;
  limit: number;
  approve: boolean;
}): Promise<TwinBacklogResult> {
  if (!requirePublishPermission(args.actorPermissions)) {
    throw new ProductStudioInputError(
      "Copying to another store needs the same permission as publishing.",
    );
  }
  if (!args.approve) {
    throw new ProductStudioInputError(
      "Tick the box to approve each project's content on its listing in that store.",
    );
  }
  const store = args.targetStoreId
    ? await prisma.store.findUnique({
        where: { id: args.targetStoreId },
        select: { id: true, platform: true },
      })
    : null;
  if (!store || store.platform !== "bigcommerce") {
    throw new ProductStudioInputError("Choose the store to copy to.");
  }
  const off = await flagsBlockingPublish();
  if (off.length > 0) {
    throw new ProductStudioInputError(
      "Publishing is disabled. These flags must all be on: " + off.join(", ") + ".",
    );
  }
  if (runningBacklogStores.has(store.id)) {
    throw new ProductStudioInputError(
      "A batch to that store is already running. Wait for it to finish.",
    );
  }
  runningBacklogStores.add(store.id);
  // A row when a batch starts, so a merge can see one is running (CLAUDE.md).
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.twin_backlog_batch_started",
    entityType: "Store",
    entityId: store.id,
    afterData: { limit: args.limit },
  });
  const limit = Math.min(Math.max(1, Math.trunc(args.limit) || 0), MAX_TWIN_BACKLOG_BATCH);
  const deadline = Date.now() + TWIN_BACKLOG_TIME_BUDGET_MS;
  const items: TwinBacklogItem[] = [];
  let stoppedBecause: TwinBacklogResult["stoppedBecause"] = "done";
  try {
    const candidates = (await listTwinBacklog(store.id)).slice(0, limit);
    for (const candidate of candidates) {
      if (Date.now() > deadline) {
        stoppedBecause = "time";
        break;
      }
      // The kill switch is read before each project, not only once.
      if ((await flagsBlockingPublish()).length > 0) {
        stoppedBecause = "switched_off";
        break;
      }
      const base = {
        projectId: candidate.projectId,
        title: candidate.projectTitle,
        sku: candidate.sku,
      };
      const hadLink = await prisma.productStudioListing.findUnique({
        where: {
          projectId_productId: {
            projectId: candidate.projectId,
            productId: candidate.twinProductId,
          },
        },
        select: { id: true },
      });
      try {
        await linkTwinListing({
          projectId: candidate.projectId,
          productId: candidate.twinProductId,
          actorUserId: args.actorUserId,
        });
        const result = await publishToTwinListing({
          actorUserId: args.actorUserId,
          actorPermissions: args.actorPermissions,
          projectId: candidate.projectId,
          productId: candidate.twinProductId,
          approve: true,
        });
        items.push({
          ...base,
          status:
            result.status === "succeeded"
              ? "sent"
              : result.status === "nothing_to_send"
                ? "nothing_to_send"
                : "failed",
          message: result.message,
        });
        if (result.status === "failed") {
          stoppedBecause = "write_failed";
          break;
        }
      } catch (error) {
        if (!(error instanceof ProductStudioInputError)) {
          items.push({
            ...base,
            status: "failed",
            message: error instanceof Error ? error.message : "Unexpected error.",
          });
          stoppedBecause = "error";
          logger.error({ err: error, ...base }, "twin backlog batch stopped on an error");
          break;
        }
        items.push({ ...base, status: "refused", message: error.message });
        // A link this batch made for a project it then could not send is
        // removed, so it neither shows as chosen nor blocks another project.
        if (!hadLink) {
          await prisma.productStudioListing.deleteMany({
            where: { projectId: candidate.projectId, productId: candidate.twinProductId },
          });
        }
      }
    }
    return { items, stoppedBecause };
  } catch (error) {
    stoppedBecause = "error";
    throw error;
  } finally {
    runningBacklogStores.delete(store.id);
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.twin_backlog_batch",
      entityType: "Store",
      entityId: store.id,
      afterData: {
        limit,
        stoppedBecause,
        counts: {
          sent: items.filter((i) => i.status === "sent").length,
          nothingToSend: items.filter((i) => i.status === "nothing_to_send").length,
          refused: items.filter((i) => i.status === "refused").length,
          failed: items.filter((i) => i.status === "failed").length,
        },
        projects: items.map((i) => ({
          projectId: i.projectId,
          status: i.status,
          message: i.status === "sent" ? null : i.message.slice(0, 300),
        })),
      },
    });
  }
}
