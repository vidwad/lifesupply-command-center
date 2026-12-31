/**
 * Linking a Product Studio project to the same product on another store, and
 * what that listing would receive (product owner, 2026-12-29).
 *
 * Linking and unlinking change only the Command Center's own record; nothing
 * here writes to a store. Sending content to a linked listing is
 * publishToTwinListing in publish.ts, under the publish switches, the Super
 * Admin permission and an approval recorded on the link.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import { mayChangeWorkOf } from "./super-admin-work";
import { ProductStudioInputError } from "./index";
import { projectMatchesListing } from "./listing-identity";
import { lastPublishedDescriptionHtml } from "./publish-read";
import { getStoreListings } from "./store-listings";
import { planTwinPublish, type TwinPlan } from "./twin-publish-plan";

export type TwinPanelRow = {
  productId: string;
  storeName: string | null;
  linked: boolean;
  approvedAt: Date | null;
  /** No approval yet, or the content changed since the last one. */
  needsApproval: boolean;
  /** Why it cannot be linked, when it cannot. */
  blockedBecause: string | null;
  plan: TwinPlan | null;
};

/** The twins of a project's listing, each with its link and, once linked, its plan. */
export async function getTwinPanel(projectId: string): Promise<TwinPanelRow[]> {
  const project = await prisma.productStudioProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      title: true,
      confirmedTitle: true,
      productId: true,
      startedAgainAt: true,
      twinListings: { select: { productId: true, approvedAt: true, approvedFingerprint: true } },
      assets: {
        select: {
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
          publishedAt: true,
          bigCommerceImageId: true,
          origin: true,
          storeProductId: true,
          keepForListing: true,
        },
      },
      compositions: { select: { slot: true, name: true } },
    },
  });
  if (!project?.productId) return [];
  const listings = await getStoreListings({ projectId, productId: project.productId });
  const main = listings[0];
  const twins = listings.slice(1);
  if (!main || twins.length === 0) return [];
  const linkedIds = project.twinListings.map((link) => link.productId);
  const [mainDescriptionHtml, logs] = await Promise.all([
    // Not a description written before the project was started again.
    lastPublishedDescriptionHtml(project.id, project.productId, project.startedAgainAt),
    linkedIds.length > 0
      ? prisma.productStudioPublishLog.findMany({
          where: { projectId: project.id, productId: { in: linkedIds }, status: "succeeded" },
          orderBy: { createdAt: "asc" },
          select: {
            productId: true,
            kind: true,
            assetId: true,
            bigCommerceImageId: true,
            requestPayload: true,
          },
        })
      : Promise.resolve([]),
  ]);
  const title = project.confirmedTitle ?? project.title;
  // Kept photos are sent only from the main listing or a same-named twin.
  const trustedPhotoSources = new Set(
    listings.filter((listing) => listing.sameName).map((listing) => listing.productId),
  );
  return twins.map((twin) => {
    const link = project.twinListings.find((l) => l.productId === twin.productId);
    const plan = link
      ? planTwinPublish({
          twinProductId: twin.productId,
          title,
          assets: project.assets,
          compositions: project.compositions,
          mainDescriptionHtml,
          twinLogs: logs.filter((log) => log.productId === twin.productId),
          trustedPhotoSources,
        })
      : null;
    return {
      productId: twin.productId,
      storeName: twin.storeName,
      linked: Boolean(link),
      approvedAt: link?.approvedAt ?? null,
      needsApproval:
        !link?.approvedAt || (plan != null && link.approvedFingerprint !== plan.contentFingerprint),
      blockedBecause: !projectMatchesListing(project, main.name)
        ? "This project's main listing is now a different product, so nothing is sent from it."
        : main.removed
          ? "The main listing has been removed from its store."
          : !twin.sameName
            ? "Its name differs from the main listing's, so it may not be the same product."
            : twin.otherProjectId
              ? "It has a Studio project of its own. Finish one project and delete the other before using one for both."
              : null,
      plan,
    };
  });
}

/** Links a twin listing to the project. Only a current, same-named twin may be linked. */
export async function linkTwinListing(args: {
  projectId: string;
  productId: string;
  actorUserId: string;
}): Promise<void> {
  const panel = await getTwinPanel(args.projectId);
  const twin = panel.find((row) => row.productId === args.productId);
  if (!twin) {
    throw new ProductStudioInputError(
      "Only the same SKU on another store can be linked to this project.",
    );
  }
  if (twin.blockedBecause) throw new ProductStudioInputError(twin.blockedBecause);
  // Another live project linking the same listing would overwrite this one's
  // description there.
  const taken = await prisma.productStudioListing.count({
    where: {
      productId: args.productId,
      projectId: { not: args.projectId },
      project: { status: { notIn: ["failed", "archived"] } },
    },
  });
  if (taken > 0) {
    throw new ProductStudioInputError(
      "Another Studio project has already linked that listing. Unlink it there first.",
    );
  }
  await prisma.productStudioListing.upsert({
    where: { projectId_productId: { projectId: args.projectId, productId: args.productId } },
    create: { projectId: args.projectId, productId: args.productId, linkedById: args.actorUserId },
    update: {},
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.twin_linked",
    entityType: "ProductStudioProject",
    entityId: args.projectId,
    afterData: { productId: args.productId, storeName: twin.storeName },
  });
}

/**
 * Unlinks a twin listing. Content already sent to it stays on the store;
 * the publish log keeps the record of it.
 */
export async function unlinkTwinListing(args: {
  projectId: string;
  productId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
}): Promise<void> {
  // A link a Super Admin made, or approved, is removed only by a Super Admin
  // (owner, 2026-12-31).
  const linkPeople = async () => {
    const link = await prisma.productStudioListing.findUnique({
      where: { projectId_productId: { projectId: args.projectId, productId: args.productId } },
      select: { linkedById: true, approvedById: true },
    });
    return link ? [link.linkedById, link.approvedById] : [];
  };
  if (!(await mayChangeWorkOf(args.actorPermissions, linkPeople))) {
    throw new ProductStudioInputError(
      "A Super Admin linked or approved this listing, so only a Super Admin can unlink it.",
    );
  }
  const removed = await prisma.productStudioListing.deleteMany({
    where: { projectId: args.projectId, productId: args.productId },
  });
  if (removed.count === 0) throw new ProductStudioInputError("That listing is not linked.");
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.twin_unlinked",
    entityType: "ProductStudioProject",
    entityId: args.projectId,
    afterData: { productId: args.productId },
  });
}
