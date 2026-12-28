/**
 * Read-only state for hiding a supplier's off-list listings: which flags are
 * off, how many listings stand where, and which need a person.
 *
 * Split from archive.ts so that rendering the page never loads the module
 * that holds the store's write client. Everything here is a SELECT or a flag
 * read; a test fails if this file imports the integration or the archive
 * service.
 */
import { prisma } from "@/server/db/client";
import { isFeatureOn } from "@/server/services/feature-flags";

import type { Prisma } from "@prisma/client";

import { REQUIRED_ARCHIVE_FLAGS, RESTORE_RETRY_NOTE } from "./rules";

export async function flagsBlockingSupplierListingArchive(): Promise<string[]> {
  const off: string[] = [];
  for (const flag of REQUIRED_ARCHIVE_FLAGS) {
    if (!(await isFeatureOn(flag))) off.push(flag);
  }
  return off;
}

/** The lines of an update that are listings a person marked to archive. */
export function archiveLinesWhere(updateId: string): Prisma.SupplierPriceUpdateItemWhereInput {
  return { supplierPriceUpdateId: updateId, kind: "not_on_list", status: "ready" };
}

/**
 * The attempts of one update that hid a listing which has not been put back
 * or set aside for good. One definition, used by the restore itself and by
 * the page's count.
 */
export function restoreEligibleWhere(updateId: string): Prisma.SupplierListingArchiveLogWhereInput {
  return {
    ...hiddenByUpdateWhere(updateId),
    OR: [{ restoreNote: null }, { restoreNote: RESTORE_RETRY_NOTE }],
  };
}

/** Every attempt of one update that hid a listing not yet put back. */
export function hiddenByUpdateWhere(updateId: string): Prisma.SupplierListingArchiveLogWhereInput {
  return { supplierPriceUpdateId: updateId, status: "sent", restoredAt: null };
}

const STATES = ["queued", "sent", "skipped", "refused", "failed", "rolled_back"] as const;
export type ArchiveState = (typeof STATES)[number];

export type SupplierListingArchiveSummary = {
  /** Listings marked to archive in the approved update. */
  total: number;
  /** Not yet tried, or to be tried again. */
  waiting: number;
  counts: Record<ArchiveState, number>;
  /** Hidden by this update and able to be put back. */
  canRestore: number;
};

export async function getSupplierListingArchiveSummary(
  updateId: string,
): Promise<SupplierListingArchiveSummary> {
  const grouped = await prisma.supplierPriceUpdateItem.groupBy({
    by: ["sendStatus"],
    where: archiveLinesWhere(updateId),
    _count: { _all: true },
  });
  const counts = Object.fromEntries(STATES.map((state) => [state, 0])) as Record<
    ArchiveState,
    number
  >;
  let untried = 0;
  for (const row of grouped) {
    if (row.sendStatus == null) untried = row._count._all;
    else counts[row.sendStatus] = row._count._all;
  }
  const total = untried + STATES.reduce((sum, state) => sum + counts[state], 0);
  const canRestore = await prisma.supplierListingArchiveLog.count({
    where: restoreEligibleWhere(updateId),
  });
  return { total, waiting: untried + counts.queued + counts.failed, counts, canRestore };
}

/** Listings a batch refused, failed on or left unsettled: for a person. */
export async function listSupplierListingArchiveProblems(updateId: string) {
  return prisma.supplierPriceUpdateItem.findMany({
    where: { ...archiveLinesWhere(updateId), sendStatus: { in: ["queued", "refused", "failed"] } },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: 50,
    select: { id: true, sku: true, productName: true, sendStatus: true, sendNote: true },
  });
}

export async function listSupplierListingArchiveLogs(updateId: string) {
  return prisma.supplierListingArchiveLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 25,
    select: {
      id: true,
      sku: true,
      status: true,
      reason: true,
      oldIsVisible: true,
      oldAvailability: true,
      createdAt: true,
      restoredAt: true,
      restoreNote: true,
    },
  });
}
