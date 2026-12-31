/**
 * Making a new product visible at the end of an unattended run (owner
 * decision, December 31, 2026).
 *
 * THE ONLY MODULE OUTSIDE THE VISIBILITY SERVER ACTION THAT MAY NAME
 * make-visible.ts. It is called once per product, after the product was
 * published, and only when the run's frozen settings say "Make new products
 * visible". It does what a person would do on the publishing card, through
 * the same service with the same gates:
 *
 *   1. The run's Approval row must exist and be approved.
 *   2. The run's creator must still hold the publish permission now, read
 *      from the database.
 *   3. The service checks the publish flags, that the project put something
 *      on the listing, that the listing was created here from a supplier's
 *      sheet, and that the store answers for the same product and SKU, and
 *      asks only for "visible and available".
 *
 * A listing that was not created from a supplier's sheet is passed over: it
 * may have been hidden on purpose, and that is not a failure of the product.
 */
import { logger } from "@/server/logger";

import { loadCurrentPermissions } from "./autopilot-publish";
import { publishesToStore, type AutopilotSettings } from "./autopilot-settings";
import { ProductStudioInputError } from "./index";
import { makeStudioListingVisible, NotSupplierCreatedListingError } from "./make-visible";
import { PUBLISH_PERMISSION } from "./publish-eligibility";
import { prisma } from "@/server/db/client";

export type RunVisibilityOutcome =
  | { status: "not_requested" }
  | { status: "made_visible" | "already_visible" | "not_new"; message: string }
  | { status: "refused" | "failed"; message: string };

export async function makeVisibleForRun(args: {
  runId: string;
  approvalId: string | null;
  projectId: string;
  actorUserId: string;
  settings: AutopilotSettings;
}): Promise<RunVisibilityOutcome> {
  if (!args.settings.makeNewProductsVisible || !publishesToStore(args.settings)) {
    return { status: "not_requested" };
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
  try {
    const result = await makeStudioListingVisible({
      actorUserId: args.actorUserId,
      actorPermissions,
      projectId: args.projectId,
    });
    return { status: result.status, message: result.message };
  } catch (error) {
    if (error instanceof NotSupplierCreatedListingError) {
      return {
        status: "not_new",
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
