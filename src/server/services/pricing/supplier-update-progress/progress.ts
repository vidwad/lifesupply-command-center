/**
 * Read-only state for the progress page of a supplier price update (docs/46
 * §5.6): what is running, and how many lines stand where across the three
 * things an update does in a store (prices, new products, hidden listings).
 *
 * Everything here is a SELECT. It imports no integration and no service
 * that writes; a test fails if that changes. The page polls it while
 * something is running, so it is one grouped read of the update's own lines
 * and a few small reads of its logs, taken one after another (docs/44).
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { runIsLive } from "../supplier-price-send/run-state";
import { VERIFY_STALE_MS } from "../supplier-update-verify/rules";

/** A log newer than this means a batch is, or has just been, at work. */
export const RECENT_ACTIVITY_MS = 90_000;

export type GroupedLines = {
  kind: string;
  status: string;
  sendStatus: string | null;
  n: number;
  /** Lines whose proposed price is above, or below, the price reviewed. */
  up: number;
  down: number;
  /** Lines marked sent that the store already showed at the price: never written. */
  already: number;
};

export type PartCounts = {
  /** Lines a person approved for this part. */
  approved: number;
  done: number;
  /** Not yet tried, or to be tried again. */
  waiting: number;
  skipped: number;
  refused: number;
  failed: number;
  /** Prices put back, or listings shown again. */
  undone: number;
};

export type UpdateProgress = {
  prices: PartCounts & {
    /** Among the prices sent: how many went up, went down, or did not move. */
    raised: number;
    lowered: number;
    same: number;
    /** Marked sent without a write: the store already showed the price. */
    alreadyAtPrice: number;
    /** Among the prices still waiting: how many will go up, and down. */
    toRaise: number;
    toLower: number;
    /** Listings already at the right price: no change was needed or sent. */
    noChangeNeeded: number;
  };
  newProducts: PartCounts;
  archived: PartCounts;
  /** Lines no part acts on: still to decide, blocked or set aside. */
  needsDecision: number;
  blocked: number;
  excluded: number;
};

const emptyPart = (): PartCounts => ({
  approved: 0,
  done: 0,
  waiting: 0,
  skipped: 0,
  refused: 0,
  failed: 0,
  undone: 0,
});

/** Pure: the page's counts from the update's lines, grouped. */
export function buildProgress(rows: readonly GroupedLines[]): UpdateProgress {
  const progress: UpdateProgress = {
    prices: {
      ...emptyPart(),
      raised: 0,
      lowered: 0,
      same: 0,
      alreadyAtPrice: 0,
      toRaise: 0,
      toLower: 0,
      noChangeNeeded: 0,
    },
    newProducts: emptyPart(),
    archived: emptyPart(),
    needsDecision: 0,
    blocked: 0,
    excluded: 0,
  };
  for (const row of rows) {
    if (row.status === "needs_review") progress.needsDecision += row.n;
    else if (row.status === "blocked") progress.blocked += row.n;
    else if (row.status === "excluded") progress.excluded += row.n;
    else if (row.status === "unchanged") {
      if (row.kind === "price_update") progress.prices.noChangeNeeded += row.n;
    }
    if (row.status !== "ready") continue;
    const part =
      row.kind === "price_update"
        ? progress.prices
        : row.kind === "new_product"
          ? progress.newProducts
          : row.kind === "not_on_list"
            ? progress.archived
            : null;
    if (!part) continue;
    part.approved += row.n;
    switch (row.sendStatus) {
      case "sent":
        part.done += row.n;
        break;
      case "skipped":
        part.skipped += row.n;
        break;
      case "refused":
        part.refused += row.n;
        break;
      case "rolled_back":
        part.undone += row.n;
        break;
      case "failed":
        // A failed line is tried again, so it also waits.
        part.failed += row.n;
        part.waiting += row.n;
        break;
      default:
        part.waiting += row.n;
    }
    if (row.kind === "price_update") {
      if (row.sendStatus === "sent") {
        progress.prices.raised += row.up;
        progress.prices.lowered += row.down;
        progress.prices.alreadyAtPrice += row.already;
        progress.prices.same += row.n - row.up - row.down - row.already;
      } else if (
        row.sendStatus == null ||
        row.sendStatus === "queued" ||
        row.sendStatus === "failed"
      ) {
        progress.prices.toRaise += row.up;
        progress.prices.toLower += row.down;
      }
    }
  }
  return progress;
}

export type ActivityEntry = {
  at: Date;
  part: "price" | "new_product" | "archive";
  sku: string;
  status: string;
  detail: string | null;
};

export type UpdateActivity = {
  /** The background run sending or putting back prices, when one is live. */
  run: {
    id: string;
    kind: string;
    status: string;
    startedAt: Date;
    heartbeatAt: Date | null;
    /** Seconds since the run was last heard from; null before its first batch. */
    secondsSinceHeartbeat: number | null;
    batches: number;
    attempted: number;
    written: number;
    message: string | null;
  } | null;
  /** A batch a person pressed holds the update right now. */
  batchHeld: boolean;
  /** Which parts wrote to the store in the last minute and a half. */
  active: { prices: boolean; newProducts: boolean; archived: boolean };
  latest: ActivityEntry[];
  /** True when the page should keep refreshing itself. */
  live: boolean;
};

export type SupplierUpdateProgress = {
  update: {
    id: string;
    status: string;
    fileName: string;
    multiplier: number;
    fullCatalogue: boolean;
    approvedAt: Date | null;
    store: { id: string; name: string };
  };
  progress: UpdateProgress;
  activity: UpdateActivity;
};

export async function getSupplierUpdateProgress(
  updateId: string,
  now: Date = new Date(),
): Promise<SupplierUpdateProgress | null> {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: updateId },
    select: {
      id: true,
      status: true,
      fileName: true,
      multiplier: true,
      fullCatalogue: true,
      approvedAt: true,
      sendLeaseUntil: true,
      store: { select: { id: true, name: true } },
    },
  });
  if (!update) return null;

  const grouped = await prisma.$queryRaw<
    {
      kind: string;
      status: string;
      sendStatus: string | null;
      n: bigint;
      up: bigint;
      down: bigint;
      already: bigint;
    }[]
  >(Prisma.sql`
    SELECT "kind"::text AS kind, "status"::text AS status, "sendStatus"::text AS "sendStatus",
           count(*) AS n,
           count(*) FILTER (WHERE "sendNote" IS DISTINCT FROM 'already_at_price'
                              AND "proposedPrice" > "currentRegularPrice") AS up,
           count(*) FILTER (WHERE "sendNote" IS DISTINCT FROM 'already_at_price'
                              AND "proposedPrice" < "currentRegularPrice") AS down,
           count(*) FILTER (WHERE "sendNote" = 'already_at_price') AS already
    FROM "supplier_price_update_items"
    WHERE "supplierPriceUpdateId" = ${updateId}
    GROUP BY 1, 2, 3`);
  const progress = buildProgress(
    grouped.map((row) => ({
      kind: row.kind,
      status: row.status,
      sendStatus: row.sendStatus,
      n: Number(row.n),
      up: Number(row.up),
      down: Number(row.down),
      already: Number(row.already),
    })),
  );

  // A run that died with its worker is not running, whatever its row says.
  const latestRun = await prisma.supplierPriceSendRun.findFirst({
    where: { supplierPriceUpdateId: updateId, status: { in: ["queued", "running"] } },
    orderBy: { startedAt: "desc" },
    select: {
      id: true,
      kind: true,
      status: true,
      startedAt: true,
      heartbeatAt: true,
      batches: true,
      attempted: true,
      written: true,
      message: true,
    },
  });
  const run = latestRun && runIsLive(latestRun, now) ? latestRun : null;

  const latestOf = { orderBy: { createdAt: "desc" as const }, take: 6 };
  const priceLogs = await prisma.supplierPriceSendLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    ...latestOf,
    select: { createdAt: true, sku: true, status: true, reason: true },
  });
  const createLogs = await prisma.supplierProductCreateLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    ...latestOf,
    select: { createdAt: true, sku: true, status: true, reason: true },
  });
  const archiveLogs = await prisma.supplierListingArchiveLog.findMany({
    where: { supplierPriceUpdateId: updateId },
    ...latestOf,
    select: { createdAt: true, sku: true, status: true, reason: true },
  });

  const entries = (
    part: ActivityEntry["part"],
    logs: { createdAt: Date; sku: string; status: string; reason: string | null }[],
  ): ActivityEntry[] =>
    logs.map((log) => ({
      at: log.createdAt,
      part,
      sku: log.sku,
      status: log.status,
      detail: log.reason,
    }));
  const latest = [
    ...entries("price", priceLogs),
    ...entries("new_product", createLogs),
    ...entries("archive", archiveLogs),
  ]
    .sort((a, b) => b.at.getTime() - a.at.getTime())
    .slice(0, 10);

  const recent = (logs: { createdAt: Date }[]) =>
    logs[0] != null && now.getTime() - logs[0].createdAt.getTime() < RECENT_ACTIVITY_MS;
  const active = {
    prices: recent(priceLogs),
    newProducts: recent(createLogs),
    archived: recent(archiveLogs),
  };
  const batchHeld = update.sendLeaseUntil != null && update.sendLeaseUntil > now;

  return {
    update: {
      id: update.id,
      status: update.status,
      fileName: update.fileName,
      multiplier: Number(update.multiplier),
      fullCatalogue: update.fullCatalogue,
      approvedAt: update.approvedAt,
      store: update.store,
    },
    progress,
    activity: {
      run: run
        ? {
            ...run,
            secondsSinceHeartbeat: run.heartbeatAt
              ? Math.max(0, Math.round((now.getTime() - run.heartbeatAt.getTime()) / 1000))
              : null,
          }
        : null,
      batchHeld,
      active,
      latest,
      live: run != null || batchHeld || active.prices || active.newProducts || active.archived,
    },
  };
}

/** Other approved updates, so a reader can see which store is being worked. */
export async function listRecentApprovedUpdates(
  exceptId: string,
  now: Date = new Date(),
): Promise<{ id: string; storeName: string; busy: boolean }[]> {
  const updates = await prisma.supplierPriceUpdate.findMany({
    where: { status: "approved", id: { not: exceptId } },
    orderBy: { approvedAt: "desc" },
    take: 6,
    select: {
      id: true,
      sendLeaseUntil: true,
      store: { select: { name: true } },
      sendRuns: {
        where: { status: { in: ["queued", "running"] } },
        select: { id: true },
        take: 1,
      },
    },
  });
  return updates.map((update) => ({
    id: update.id,
    storeName: update.store.name,
    busy:
      update.sendRuns.length > 0 || (update.sendLeaseUntil != null && update.sendLeaseUntil > now),
  }));
}

const VERIFICATION_SUMMARY = {
  id: true,
  status: true,
  sampleSize: true,
  checked: true,
  passed: true,
  failed: true,
  unreadable: true,
  message: true,
  startedAt: true,
  finishedAt: true,
  startedBy: { select: { name: true, email: true } },
} as const;

/**
 * The checks run on an update, newest first. Only the newest is read with
 * its lines. A check marked running for longer than a request can last
 * died with its request, and is reported as not finished.
 */
export async function listSupplierUpdateVerifications(updateId: string, now: Date = new Date()) {
  const summaries = await prisma.supplierUpdateVerification.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: { startedAt: "desc" },
    take: 5,
    select: VERIFICATION_SUMMARY,
  });
  const newest = summaries[0];
  const lines = newest
    ? await prisma.supplierUpdateVerification.findUnique({
        where: { id: newest.id },
        select: { results: true },
      })
    : null;
  return summaries.map((check, index) => ({
    ...check,
    status:
      check.status === "running" && now.getTime() - check.startedAt.getTime() > VERIFY_STALE_MS
        ? "did not finish"
        : check.status,
    results: index === 0 ? (lines?.results ?? null) : null,
  }));
}
