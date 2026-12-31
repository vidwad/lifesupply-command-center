/**
 * Product Studio publish READ-ONLY queries and state.
 *
 * Mirrors the pricing split: a page render must never load the module that
 * owns the write path. The project page needs publish history and flag state
 * to explain itself; it has no business importing a module that, two imports
 * down, holds a BigCommerce client capable of changing a live listing.
 *
 * publish.ts may import from here, and nothing here may import the
 * BigCommerce client or the write service. Everything in this file is a
 * SELECT or a flag read.
 */
import { prisma } from "@/server/db/client";
import { isFeatureOn } from "@/server/services/feature-flags";

import { REQUIRED_PUBLISH_FLAGS } from "./publish-eligibility";
import { isRestorePayload } from "./restore-plan";

/** Which of the required flags are currently off. */
export async function flagsBlockingPublish(): Promise<string[]> {
  const off: string[] = [];
  for (const flag of REQUIRED_PUBLISH_FLAGS) {
    if (!(await isFeatureOn(flag))) off.push(flag);
  }
  return off;
}

/** Whether publishing is currently possible at all, for UI explanation. */
export async function publishFlagState(): Promise<{ enabled: boolean; disabledFlags: string[] }> {
  const disabledFlags = await flagsBlockingPublish();
  return { enabled: disabledFlags.length === 0, disabledFlags };
}

/**
 * The description HTML last written to the store for this project, from the
 * most recent succeeded description log; null when none was ever written.
 * The eligibility rules compare it with the current text to decide whether
 * an edited description needs publishing again (2026-10-26).
 */
export async function lastPublishedDescriptionHtml(
  projectId: string,
  /**
   * The listing it was written to (2026-12-29): a project can also publish to
   * linked listings on other stores, whose rows must not be taken for the
   * main listing's. Callers pass the project's own product.
   */
  productId: string | null,
  /**
   * For a copy to a linked listing (2026-12-31): a description written before
   * this time, when the project was started again with a new photograph, was
   * made from the wrong one and is not offered.
   */
  notBefore: Date | null = null,
): Promise<string | null> {
  // A restore (DAT-01n) writes description logs too; they are not publishes.
  // Ten rows is ample: a restore writes at most one description log, and a
  // second restore of the same listing has nothing left to write.
  const logs = await prisma.productStudioPublishLog.findMany({
    where: { projectId, productId, kind: "description", status: "succeeded" },
    orderBy: { writtenAt: "desc" },
    take: 10,
    select: { requestPayload: true, writtenAt: true },
  });
  // A restore newer than the last publish put the store's own description
  // back (2026-12-30): nothing of Studio's is on the listing now.
  if (logs[0] && isRestorePayload(logs[0].requestPayload)) return null;
  const log = logs.find((row) => !isRestorePayload(row.requestPayload));
  if (log && notBefore && (!log.writtenAt || log.writtenAt <= notBefore)) return null;
  const payload = log?.requestPayload;
  if (!payload || typeof payload !== "object" || Array.isArray(payload)) return null;
  const body = (payload as { body?: { description?: unknown } }).body;
  return typeof body?.description === "string" ? body.description : null;
}

/** Publish history for one project, newest first, for the project page; restore steps flagged. */
export async function listPublishLogs(projectId: string) {
  const [project, rows] = await Promise.all([
    prisma.productStudioProject.findUnique({
      where: { id: projectId },
      select: { productId: true },
    }),
    prisma.productStudioPublishLog.findMany({
      where: { projectId },
      orderBy: { createdAt: "desc" },
      select: {
        id: true,
        kind: true,
        status: true,
        assetId: true,
        bigCommerceImageId: true,
        errorMessage: true,
        writtenAt: true,
        createdAt: true,
        writtenBy: { select: { id: true, name: true, email: true } },
        asset: { select: { compositionSlot: true, revision: true, fileName: true, kind: true } },
        requestPayload: true,
        productId: true,
        store: { select: { name: true } },
      },
    }),
  ]);
  return rows.map(({ requestPayload, productId, store, ...row }) => ({
    ...row,
    restoreStep: restoreStepOf(requestPayload),
    // A row written to a linked listing on another store (2026-12-29).
    otherListingStore:
      productId && project?.productId && productId !== project.productId
        ? (store?.name ?? "another store")
        : null,
  }));
}

/** The restore step a log row records ("thumbnail", "delete_image", "description"), or null. */
function restoreStepOf(payload: unknown): string | null {
  if (!isRestorePayload(payload)) return null;
  const step = (payload as { step?: unknown }).step;
  return typeof step === "string" ? step : "restore";
}
