/**
 * Read-only state for filing created products under a store category: the
 * words used for each product's state, which products still wait, and the
 * counts the page shows.
 *
 * Split from file.ts so that rendering the page never loads the module that
 * holds the store's write client. Everything here is a SELECT; a test fails
 * if this file imports the integration or the filing service.
 */
import { prisma } from "@/server/db/client";

import type { Prisma } from "@prisma/client";

/** Products one press may attempt, and the choices offered. */
export const FILING_BATCH_SIZES = [10, 50, 200, 500] as const;
export const MAX_FILING_BATCH = 500;
/** A batch stops taking new products after this long, whatever its size. */
export const FILING_TIME_BUDGET_MS = 12 * 60_000;
/** Rejections, or failed reads, in a row after which a batch stops. */
export const MAX_CONSECUTIVE_FILING_FAILURES = 3;

/** Given a category by this step, or created with one. */
export const FILING_FILED = "filed";
/** The store showed the product already in a category: left as it was. */
export const FILING_ALREADY = "already_filed";
/** No longer the hidden draft that was created, or gone: left alone. */
export const FILING_SKIPPED = "skipped";
/** A request is out, or its answer was not heard: read again next time. */
export const FILING_QUEUED = "queued";
/** Tried and not done: tried again by a later press. */
export const FILING_FAILED = "failed";

export const FILING_NOTE_LABELS: Record<string, string> = {
  gone: "The store no longer has this product",
  changed_since_created:
    "No longer the hidden draft that was created (shown, purchasable, or its SKU or supplier marker changed); left alone",
  no_category:
    "The store has no category that fits and no \u201cUnassigned\u201d category; nothing was sent",
  no_line: "The reviewed line for this product is gone, so its category is not known",
  duplicate_record: "A second record of a product dealt with under its first",
  duplicate_of_listing:
    "A duplicate of a listing the store already has under a SKU written differently; to be removed, not filed",
  read_failed: "The store could not be read for this product",
  store_rejected: "The store refused the category; see what it said",
  store_busy: "The store asked for fewer requests",
  not_confirmed: "The store did not confirm the category; read again next time",
};

/** A product this update created in the store, by the store's own id. */
export function createdProductsWhere(updateId: string): Prisma.SupplierProductCreateLogWhereInput {
  return {
    supplierPriceUpdateId: updateId,
    status: "sent",
    bigcommerceProductId: { not: null },
  };
}

/** Created products not yet settled as to their category. */
export function filingWaitingWhere(updateId: string): Prisma.SupplierProductCreateLogWhereInput {
  return {
    ...createdProductsWhere(updateId),
    OR: [{ categoryState: null }, { categoryState: { in: [FILING_QUEUED, FILING_FAILED] } }],
  };
}

export type SupplierProductFilingSummary = {
  created: number;
  filed: number;
  alreadyFiled: number;
  skipped: number;
  /** Not yet looked at, or to be tried again. */
  waiting: number;
  failed: number;
};

export async function getSupplierProductFilingSummary(
  updateId: string,
): Promise<SupplierProductFilingSummary> {
  const grouped = await prisma.supplierProductCreateLog.groupBy({
    by: ["categoryState"],
    where: createdProductsWhere(updateId),
    _count: { _all: true },
  });
  const count = (state: string | null): number =>
    grouped.find((row) => row.categoryState === state)?._count._all ?? 0;
  const failed = count(FILING_FAILED);
  return {
    created: grouped.reduce((sum, row) => sum + row._count._all, 0),
    filed: count(FILING_FILED),
    alreadyFiled: count(FILING_ALREADY),
    skipped: count(FILING_SKIPPED),
    waiting: count(null) + count(FILING_QUEUED) + failed,
    failed,
  };
}

/** Created products this step left alone or failed on: for a person. */
export async function listSupplierProductFilingProblems(updateId: string) {
  return prisma.supplierProductCreateLog.findMany({
    where: {
      ...createdProductsWhere(updateId),
      categoryState: { in: [FILING_SKIPPED, FILING_FAILED, FILING_QUEUED] },
    },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: 50,
    select: {
      id: true,
      sku: true,
      name: true,
      bigcommerceProductId: true,
      categoryState: true,
      categoryNote: true,
      categoryTriedAt: true,
    },
  });
}
