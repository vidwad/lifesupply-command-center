/**
 * Read-only state for sending a supplier price update to a store: which
 * flags are off, how many lines stand where, and which lines need a person.
 *
 * Split from send.ts so that rendering the page never loads the module that
 * holds the store's write client. Everything here is a SELECT or a flag
 * read; a test fails if this file imports the integration or the send
 * service.
 */
import { prisma } from "@/server/db/client";
import { isFeatureOn } from "@/server/services/feature-flags";

import type { Prisma } from "@prisma/client";

import { REQUIRED_SEND_FLAGS, ROLLBACK_RETRY_NOTE, UNKNOWN_OUTCOME_REASONS } from "./rules";

/**
 * The attempts of one update whose price may be live in the store and has
 * not been put back or set aside: those confirmed sent, and those whose
 * outcome is unknown (left open, or answered unclearly). One definition,
 * used by the rollback itself and by the page's count, so the page can never
 * say there is nothing to put back when the rollback would find something.
 */
export function rollbackEligibleWhere(updateId: string): Prisma.SupplierPriceSendLogWhereInput {
  return {
    supplierPriceUpdateId: updateId,
    rolledBackAt: null,
    AND: [
      { OR: [{ rollbackNote: null }, { rollbackNote: ROLLBACK_RETRY_NOTE }] },
      {
        OR: [
          { status: "sent" },
          { status: "queued" },
          { status: "failed", reason: { in: [...UNKNOWN_OUTCOME_REASONS] } },
        ],
      },
    ],
  };
}

/** Which of the required flags are off. Shared by the page and the service. */
export async function flagsBlockingSupplierPriceSend(): Promise<string[]> {
  const off: string[] = [];
  for (const flag of REQUIRED_SEND_FLAGS) {
    if (!(await isFeatureOn(flag))) off.push(flag);
  }
  return off;
}

const SEND_STATES = ["queued", "sent", "skipped", "refused", "failed", "rolled_back"] as const;
export type SendState = (typeof SEND_STATES)[number];

export type SupplierPriceSendSummary = {
  /** Approved price lines for listings the store has. */
  total: number;
  /** Not yet tried, or to be tried again. */
  waiting: number;
  counts: Record<SendState, number>;
  /** Attempts whose price may be live in the store and has not been put back. */
  canRollBack: number;
  batchRunning: boolean;
};

export async function getSupplierPriceSendSummary(
  updateId: string,
): Promise<SupplierPriceSendSummary | null> {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: updateId },
    select: { id: true, sendLeaseUntil: true },
  });
  if (!update) return null;
  const grouped = await prisma.supplierPriceUpdateItem.groupBy({
    by: ["sendStatus"],
    where: { supplierPriceUpdateId: updateId, kind: "price_update", status: "ready" },
    _count: { _all: true },
  });
  const counts = Object.fromEntries(SEND_STATES.map((state) => [state, 0])) as Record<
    SendState,
    number
  >;
  let untried = 0;
  for (const row of grouped) {
    if (row.sendStatus == null) untried = row._count._all;
    else counts[row.sendStatus] = row._count._all;
  }
  const total = untried + SEND_STATES.reduce((sum, state) => sum + counts[state], 0);
  const canRollBack = await prisma.supplierPriceSendLog.count({
    where: rollbackEligibleWhere(updateId),
  });
  return {
    total,
    waiting: untried + counts.queued + counts.failed,
    counts,
    canRollBack,
    batchRunning: update.sendLeaseUntil != null && update.sendLeaseUntil > new Date(),
  };
}

/** Lines the send left for a person, newest decision first. */
export async function listSupplierPriceSendProblems(updateId: string) {
  return prisma.supplierPriceUpdateItem.findMany({
    where: {
      supplierPriceUpdateId: updateId,
      kind: "price_update",
      sendStatus: { in: ["skipped", "refused", "failed"] },
    },
    orderBy: [{ uploadRow: "asc" }, { id: "asc" }],
    take: 200,
    select: {
      id: true,
      sku: true,
      productId: true,
      productName: true,
      currentRegularPrice: true,
      proposedPrice: true,
      sendStatus: true,
      sendNote: true,
    },
  });
}

/** The most recent writes, for the page's record of what went out. */
export async function listSupplierPriceSendLogs(updateId: string) {
  return prisma.supplierPriceSendLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: [{ createdAt: "desc" }, { id: "desc" }],
    take: 50,
    select: {
      id: true,
      sku: true,
      scope: true,
      oldPrice: true,
      newPrice: true,
      status: true,
      reason: true,
      rollbackNote: true,
      createdAt: true,
      rolledBackAt: true,
    },
  });
}

/** The most recent background runs of an update, newest first. */
export async function listSupplierPriceSendRuns(updateId: string) {
  return prisma.supplierPriceSendRun.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: [{ startedAt: "desc" }, { id: "desc" }],
    take: 10,
    select: {
      id: true,
      kind: true,
      status: true,
      startedAt: true,
      heartbeatAt: true,
      finishedAt: true,
      stopRequestedAt: true,
      batches: true,
      attempted: true,
      written: true,
      alreadyThere: true,
      skipped: true,
      refused: true,
      failed: true,
      message: true,
      startedBy: { select: { name: true, email: true } },
    },
  });
}
