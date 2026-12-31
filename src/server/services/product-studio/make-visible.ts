/**
 * Makes a Product Studio project's listing visible and purchasable in its
 * store (owner instruction, December 29, 2026; docs/27 §5.5.2).
 *
 * A product created from a supplier's sheet is a hidden, not purchasable
 * draft. Once its Studio project has published images or a description to
 * it, the person who may publish may also show it, from the same panel,
 * instead of going to BigCommerce to do it.
 *
 * It is offered for those products only: a listing this platform created
 * from a supplier's sheet (it has a record of creation). A listing a person
 * hid in the store, for a reason this module cannot know, is never shown
 * from here; nor is one set to pre-order, whose state is someone's choice.
 *
 * It uses the one writer that sets visibility and purchasability
 * (`integrations/bigcommerce/listing-visibility-write.ts`), which can send
 * `is_visible` and `availability` and nothing else, and it can only ask for
 * one state: shown and available. It cannot hide a listing; that stays with
 * the supplier listing archive. Before it writes it reads the listing from
 * the store, and refuses unless the store answers for the same product under
 * the SKU the project's product carries. A listing already shown and
 * available is left as it is.
 *
 * It needs what publishing needs: the three publish flags, read here, and
 * the publish permission, checked here as well as at the action. What is
 * asked for is written to the audit log before the request, and the outcome
 * after it. A person presses it for one project, or, since the owner's
 * decision of December 31, 2026, an unattended run whose creator ticked
 * "Make new products visible" calls it once per published product through
 * autopilot-visibility.ts. No other worker, script or schedule may name it.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { readLiveProduct } from "@/server/integrations/bigcommerce/listing-read";
import { writeBigCommerceListingState } from "@/server/integrations/bigcommerce/listing-visibility-write";
import { resolveStoreCredentials } from "@/server/integrations/bigcommerce/store-credentials";

import { ProductStudioInputError } from "./index";
import { listingMatchesProject } from "./listing-identity";
import { PUBLISH_PERMISSION, resolvePublishTarget } from "./publish-eligibility";
import { flagsBlockingPublish } from "./publish-read";
import { createdFromSupplierSheet } from "./visibility-read";

/**
 * The listing was not created here from a supplier's sheet, so it may have
 * been hidden on purpose: an unattended run passes over it rather than
 * stopping the product.
 */
export class NotSupplierCreatedListingError extends ProductStudioInputError {}

/** The only state this module ever asks a store for. */
const SHOWN = { isVisible: true, availability: "available" } as const;

export type MakeVisibleResult = {
  status: "made_visible" | "already_visible";
  message: string;
};

const sameSku = (a: string | null | undefined, b: string | null | undefined): boolean =>
  (a ?? "").trim().toLowerCase() === (b ?? "").trim().toLowerCase();

export async function makeStudioListingVisible(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  projectId: string;
}): Promise<MakeVisibleResult> {
  if (!args.actorPermissions.includes(PUBLISH_PERMISSION)) {
    throw new ProductStudioInputError("You do not have permission to change a store listing.");
  }
  const off = await flagsBlockingPublish();
  if (off.length > 0) {
    throw new ProductStudioInputError(
      `Publishing to the store is switched off (${off.join(", ")}). Nothing was changed.`,
    );
  }
  const project = await prisma.productStudioProject.findUnique({
    where: { id: args.projectId },
    select: {
      id: true,
      title: true,
      confirmedTitle: true,
      descriptionPublishedAt: true,
      assets: { where: { publishedAt: { not: null } }, select: { id: true }, take: 1 },
      product: {
        select: {
          id: true,
          name: true,
          sku: true,
          storeId: true,
          sourceSystem: true,
          sourceId: true,
          deletedAt: true,
          store: { select: { name: true } },
        },
      },
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  // Shown only once the project has put something on the listing: a draft
  // with the supplier's one line and no image is not what this is for.
  if (project.descriptionPublishedAt == null && project.assets.length === 0) {
    throw new ProductStudioInputError(
      "Nothing from this project has been published to the listing yet. Publish its images or description first.",
    );
  }
  const { target, reason } = resolvePublishTarget(project.product);
  if (!target) throw new ProductStudioInputError(reason ?? "This project has no store listing.");

  if (!(await createdFromSupplierSheet(target.storeId, target.sourceProductId))) {
    throw new NotSupplierCreatedListingError(
      "This listing was not created here from a supplier's sheet, so it may have been hidden on purpose. Change its visibility in BigCommerce.",
    );
  }

  const resolved = await resolveStoreCredentials(target.storeId);
  if (!resolved.ok) throw new ProductStudioInputError(resolved.reason);

  const read = await readLiveProduct({
    credentials: resolved.credentials,
    productId: target.sourceProductId,
  });
  if (!read.ok) {
    throw new ProductStudioInputError(
      read.status === 404
        ? "The store no longer has this listing. Nothing was changed."
        : `The store could not be read for this listing (${String(read.status)}). Nothing was changed.`,
    );
  }
  const live = read.product;
  // The same product the project's catalogue record names: ids repeat across
  // stores, and a listing whose SKU is not this one is not shown on trust.
  if (target.sku && !sameSku(live.sku, target.sku)) {
    throw new ProductStudioInputError(
      `The store's listing ${target.sourceProductId} has the SKU "${live.sku ?? ""}", not "${target.sku}". Nothing was changed; run a product sync and look again.`,
    );
  }
  // And the same product the project is about, by name, as publishing
  // checks before it writes: the local record and the store can agree with
  // each other while the project belongs to another product.
  const identity = [project.title, project.confirmedTitle]
    .filter((name): name is string => Boolean(name))
    .map((name) => listingMatchesProject(live.name, name))
    .reduce((best, next) => (next.ok || next.matched > best.matched ? next : best), {
      ok: false,
      words: 0,
      matched: -1,
    });
  if (!identity.ok) {
    throw new ProductStudioInputError(
      `The store's listing is named "${live.name ?? ""}", which does not look like this project's product. Nothing was changed.`,
    );
  }
  if (live.availability === "preorder") {
    throw new ProductStudioInputError(
      "The store has this listing set to pre-order. Nothing was changed; set its visibility in BigCommerce.",
    );
  }
  if (live.isVisible === true && live.availability === "available") {
    return {
      status: "already_visible",
      message: "The store already shows this listing, and it can be bought. Nothing was changed.",
    };
  }

  const before = { isVisible: live.isVisible, availability: live.availability };
  // On record before the request: what is about to be asked for.
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.listing_make_visible_requested",
    entityType: "ProductStudioProject",
    entityId: project.id,
    beforeData: before,
    afterData: {
      storeId: target.storeId,
      sourceProductId: target.sourceProductId,
      sku: live.sku,
      asked: { is_visible: SHOWN.isVisible, availability: SHOWN.availability },
    },
  });
  const wrote = await writeBigCommerceListingState({
    credentials: resolved.credentials,
    productId: target.sourceProductId,
    state: SHOWN,
  });
  const confirmed =
    wrote.ok &&
    wrote.stateAfter.isVisible === true &&
    wrote.stateAfter.availability === "available";
  await writeAudit({
    actorUserId: args.actorUserId,
    action: confirmed
      ? "product_studio.listing_made_visible"
      : "product_studio.listing_make_visible_failed",
    entityType: "ProductStudioProject",
    entityId: project.id,
    beforeData: before,
    afterData: {
      storeId: target.storeId,
      sourceProductId: target.sourceProductId,
      ...(wrote.ok ? { stateAfter: wrote.stateAfter } : { status: wrote.status }),
    },
  });
  if (!wrote.ok) {
    throw new ProductStudioInputError(
      `The store did not make the listing visible (${String(wrote.status)}). Look at it in BigCommerce before trying again.`,
    );
  }
  if (!confirmed) {
    throw new ProductStudioInputError(
      "The store answered without confirming that the listing is visible and can be bought. Look at it in BigCommerce.",
    );
  }
  return {
    status: "made_visible",
    message: `The listing is now visible on ${target.storeName ?? "the store"} and can be bought.`,
  };
}
