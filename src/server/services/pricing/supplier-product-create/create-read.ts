/**
 * Read-only state for creating a supplier's new products: which flags are
 * off, the marker a new product would carry, how many lines stand where, and
 * which need a person.
 *
 * Split from create.ts so that rendering the page never loads the module
 * that holds the store's write client. Everything here is a SELECT or a flag
 * read; a test fails if this file imports the integration or the create
 * service.
 */
import { prisma } from "@/server/db/client";
import { isFeatureOn } from "@/server/services/feature-flags";

import type { Prisma } from "@prisma/client";

import { chooseMarker, REQUIRED_CREATE_FLAGS, storedMarkers } from "./rules";

export async function flagsBlockingSupplierProductCreate(): Promise<string[]> {
  const off: string[] = [];
  for (const flag of REQUIRED_CREATE_FLAGS) {
    if (!(await isFeatureOn(flag))) off.push(flag);
  }
  return off;
}

/** The lines of an update that are new products a person marked to add. */
export function createLinesWhere(updateId: string): Prisma.SupplierPriceUpdateItemWhereInput {
  return { supplierPriceUpdateId: updateId, kind: "new_product", status: "ready" };
}

/**
 * The supplier marker a product created for this update would carry: the
 * store's own commonest way of writing the update's marker, or the marker
 * itself. Null when the update has none. One grouped read of the store's
 * catalogue; called once per batch and once per page view.
 */
export async function supplierMarkerToWrite(update: {
  storeId: string;
  supplierMarkers: string | null;
}): Promise<string | null> {
  const markers = storedMarkers(update.supplierMarkers);
  if (markers.length === 0) return null;
  const grouped = await prisma.product.groupBy({
    by: ["supplierTag"],
    where: { storeId: update.storeId, deletedAt: null, supplierTag: { not: null } },
    _count: { _all: true },
  });
  return chooseMarker(
    markers,
    grouped.map((row) => ({ tag: row.supplierTag, count: row._count._all })),
  );
}

const STATES = ["queued", "sent", "skipped", "refused", "failed", "rolled_back"] as const;
export type CreateState = (typeof STATES)[number];

export type SupplierProductCreateSummary = {
  /** New products marked to add in the approved update. */
  total: number;
  /** Not yet tried, or to be tried again. */
  waiting: number;
  counts: Record<CreateState, number>;
};

export async function getSupplierProductCreateSummary(
  updateId: string,
): Promise<SupplierProductCreateSummary> {
  const grouped = await prisma.supplierPriceUpdateItem.groupBy({
    by: ["sendStatus"],
    where: createLinesWhere(updateId),
    _count: { _all: true },
  });
  const counts = Object.fromEntries(STATES.map((state) => [state, 0])) as Record<
    CreateState,
    number
  >;
  let untried = 0;
  for (const row of grouped) {
    if (row.sendStatus == null) untried = row._count._all;
    else counts[row.sendStatus] = row._count._all;
  }
  const total = untried + STATES.reduce((sum, state) => sum + counts[state], 0);
  return { total, waiting: untried + counts.queued + counts.failed, counts };
}

/** Lines a batch refused, failed on or left unsettled: for a person. */
export async function listSupplierProductCreateProblems(updateId: string) {
  return prisma.supplierPriceUpdateItem.findMany({
    where: { ...createLinesWhere(updateId), sendStatus: { in: ["queued", "refused", "failed"] } },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: 50,
    select: { id: true, sku: true, productName: true, sendStatus: true, sendNote: true },
  });
}

export async function listSupplierProductCreateLogs(updateId: string) {
  return prisma.supplierProductCreateLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 25,
    select: {
      id: true,
      sku: true,
      name: true,
      price: true,
      status: true,
      reason: true,
      bigcommerceProductId: true,
      responseBody: true,
      createdAt: true,
    },
  });
}
