/**
 * Making a new product visible at the end of an unattended run (owner
 * decision, December 31, 2026).
 *
 * THE ONLY MODULE OUTSIDE THE VISIBILITY SERVER ACTION THAT MAY NAME
 * make-visible.ts. It is called once per product, after the product's
 * publish step, and only when the run's frozen settings say "Make new
 * products visible". It does what a person would do on the publishing card,
 * through the same service with the same gates, and holds back more than a
 * person would, since nobody looks at the product first:
 *
 *   1. Only a product every requested image of which passed, with at least
 *      one image of this project on the listing now: a product published
 *      under the run's minimum, or with only its description, stays hidden.
 *   2. Only a listing never shown since it was created: one the supplier
 *      listing archive hid, or one made visible before (and so perhaps hidden
 *      again by a person), is passed over.
 *   3. The run must not have been stopped, and its switch must be on.
 *   4. The run's Approval row must exist and be approved, and its creator
 *      must still hold the publish permission now, read from the database.
 *   5. The service then checks the publish flags, that the listing was
 *      created here from a supplier's sheet, and that the store answers for
 *      the same product and SKU, and asks only for "visible and available".
 *
 * Nothing here throws for a refusal or a fault: the outcome becomes the
 * product's note, and a refusal or fault leaves the product for attention.
 */
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { isFeatureOn } from "@/server/services/feature-flags";

import { REQUIRED_AUTOPILOT_FLAGS } from "./autopilot-flags";
import { loadCurrentPermissions } from "./autopilot-publish";
import { publishesToStore, type AutopilotSettings } from "./autopilot-settings";
import { ProductStudioInputError } from "./index";
import { makeStudioListingVisible, NotSupplierCreatedListingError } from "./make-visible";
import { PUBLISH_PERMISSION, resolvePublishTarget } from "./publish-eligibility";

export type RunVisibilityOutcome =
  | { status: "not_requested" }
  | { status: "made_visible" | "already_visible" | "held_back"; message: string }
  | { status: "refused" | "failed"; message: string };

/**
 * The product's stage and note after the visibility step. Pure. A refusal
 * or a fault leaves the product for a person; anything else keeps its stage.
 */
export function applyRunVisibility<S extends string>(
  current: { stage: S; note: string },
  shown: RunVisibilityOutcome,
): { stage: S | "attention"; note: string } {
  if (shown.status === "not_requested") return current;
  const note = current.note + " " + shown.message;
  if (shown.status === "refused" || shown.status === "failed") {
    return {
      stage: "attention",
      note: note + " Make it visible from the project page once resolved.",
    };
  }
  return { stage: current.stage, note };
}

async function autopilotFlagsOff(): Promise<string[]> {
  const off: string[] = [];
  for (const flag of REQUIRED_AUTOPILOT_FLAGS) {
    if (!(await isFeatureOn(flag))) off.push(flag);
  }
  return off;
}

export async function makeVisibleForRun(args: {
  runId: string;
  approvalId: string | null;
  projectId: string;
  actorUserId: string;
  settings: AutopilotSettings;
  /** The product stopped short of its requested images (published under the minimum). */
  partial: boolean;
}): Promise<RunVisibilityOutcome> {
  if (!args.settings.makeNewProductsVisible || !publishesToStore(args.settings)) {
    return { status: "not_requested" };
  }
  try {
    if (args.partial) {
      return {
        status: "held_back",
        message: "Left hidden: not every requested image passed, so a person should look first.",
      };
    }
    const project = await prisma.productStudioProject.findUnique({
      where: { id: args.projectId },
      select: {
        assets: {
          where: { kind: "generated", publishedAt: { not: null } },
          select: { id: true },
          take: 1,
        },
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
    if (!project)
      return { status: "failed", message: "Not made visible: the project was deleted." };
    if (project.assets.length === 0) {
      return {
        status: "held_back",
        message: "Left hidden: none of this project's images is on the listing.",
      };
    }
    const { target } = resolvePublishTarget(project.product);
    if (target) {
      // Every project on this product: make-visible audits under the project,
      // so the (entityType, entityId) index serves the look-up rather than a
      // scan of the whole audit table.
      const projectIds = (
        await prisma.productStudioProject.findMany({
          where: { productId: target.productId },
          select: { id: true },
        })
      ).map((row) => row.id);
      const [archived, shownBefore] = await Promise.all([
        prisma.supplierListingArchiveLog.count({
          where: {
            storeId: target.storeId,
            bigcommerceProductId: target.sourceProductId,
            status: "sent",
          },
        }),
        prisma.auditLog.count({
          where: {
            entityType: "ProductStudioProject",
            entityId: { in: projectIds },
            action: "product_studio.listing_made_visible",
            AND: [
              { afterData: { path: ["storeId"], equals: target.storeId } },
              { afterData: { path: ["sourceProductId"], equals: target.sourceProductId } },
            ],
          },
        }),
      ]);
      if (archived > 0 || shownBefore > 0) {
        return {
          status: "held_back",
          message:
            archived > 0
              ? "Visibility left as it is: the supplier listing archive hid this listing before."
              : "Visibility left as it is: this listing was shown before, so it may have been hidden again on purpose.",
        };
      }
    }
    // The run's switch and a stop request, read again just before the write.
    const [off, run] = await Promise.all([
      autopilotFlagsOff(),
      prisma.productStudioRun.findUnique({
        where: { id: args.runId },
        select: { cancelRequestedAt: true, approvalId: true },
      }),
    ]);
    if (off.length > 0 || !run || run.cancelRequestedAt) {
      return {
        status: "refused",
        message:
          off.length > 0
            ? "Not made visible: " + off.join(", ") + " turned off."
            : "Not made visible: the run was stopped.",
      };
    }
    const approval = args.approvalId
      ? await prisma.approval.findUnique({
          where: { id: args.approvalId },
          select: { status: true, relatedEntityId: true },
        })
      : null;
    if (!approval || approval.status !== "approved" || approval.relatedEntityId !== args.runId) {
      return {
        status: "refused",
        message: "Not made visible: the run's approval record is missing or not approved.",
      };
    }
    const actorPermissions = await loadCurrentPermissions(args.actorUserId);
    if (!actorPermissions.includes(PUBLISH_PERMISSION)) {
      return {
        status: "refused",
        message: "Not made visible: the run's creator no longer holds the publish permission.",
      };
    }
    const result = await makeStudioListingVisible({
      actorUserId: args.actorUserId,
      actorPermissions,
      projectId: args.projectId,
    });
    return { status: result.status, message: result.message };
  } catch (error) {
    if (error instanceof NotSupplierCreatedListingError) {
      return {
        status: "held_back",
        message:
          "Visibility left as it is: the listing was not created here from a supplier's sheet.",
      };
    }
    if (error instanceof ProductStudioInputError) {
      return { status: "refused", message: "Not made visible: " + error.message };
    }
    const message = error instanceof Error ? error.message.slice(0, 500) : "Unknown error";
    logger.error(
      { runId: args.runId, projectId: args.projectId, message },
      "run make-visible failed",
    );
    return { status: "failed", message: "Not made visible: " + message };
  }
}
