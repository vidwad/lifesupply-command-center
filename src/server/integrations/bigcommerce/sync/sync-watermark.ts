/**
 * Where an incremental BigCommerce sync starts reading (DAT-01a, 2026-12-09).
 *
 * WHY THIS EXISTS. Until this module, the three sync entities (products,
 * orders, customers) all read and wrote the one
 * `IntegrationConnection.lastSuccessfulSyncAt`. Product incrementals ran
 * about daily, so an orders or customers incremental only looked back a few
 * hours, to the last *products* success, and every account that registered
 * between two customer runs was never read. Production on December 9, 2026:
 * the registered accounts behind 56% of recent LifeSupply.ca sale orders were
 * missing from `customers`, and the four customer incrementals since
 * October 1 had processed eleven records between them.
 *
 * The watermark is now derived per connection AND per entity, from the latest
 * successful `IntegrationSyncLog` of that entity in either mode, using its
 * `startedAt` less a fixed overlap rather than its completion time, so rows
 * modified while a run was in flight, or across a small clock difference
 * between Render and BigCommerce, are re-read by the next run. Re-reads are
 * free: every sync upserts.
 *
 * There is deliberately no fallback to the connection field. That field is by
 * construction advanced by whichever entity last succeeded, so falling back to
 * it would recreate the defect exactly where it matters. An entity with no
 * successful run on record walks the whole store, as an incremental with no
 * watermark always has. The connection field is still written for the Admin
 * page's "last successful sync" display.
 *
 * Partial runs (some rows failed) do not advance the watermark, as before: the
 * next incremental re-reads from the last clean run so nothing is skipped.
 */
import { type PrismaClient, SyncStatus } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { bigCommerceTimestamp } from "../timestamps";

export type SyncEntity = "products" | "orders" | "customers";
export type SyncMode = "full" | "incremental";

/** Where the window start came from; recorded in the sync log's metadata. */
export type SinceSource = "entity_run" | "none";

export type IncrementalSince = {
  /** BigCommerce-formatted lower bound, or undefined for a full walk. */
  sinceIso: string | undefined;
  sinceSource: SinceSource;
};

/** How far before the last run's start the next window opens. */
export const WATERMARK_OVERLAP_MS = 5 * 60 * 1000;

/** The `syncType` values the dispatcher writes for one entity. */
export function syncTypesForEntity(entity: SyncEntity): string[] {
  return [`${entity}.full`, `${entity}.incremental`];
}

/**
 * Pure: pick the window start from what is on record. A full run never has a
 * lower bound. An incremental starts a little before the entity's own last
 * successful run began; with none on record it walks everything.
 */
export function resolveIncrementalSince(args: {
  mode: SyncMode;
  latestEntityRunStartedAt: Date | null;
}): IncrementalSince {
  if (args.mode !== "incremental" || !args.latestEntityRunStartedAt) {
    return { sinceIso: undefined, sinceSource: "none" };
  }
  const since = new Date(args.latestEntityRunStartedAt.getTime() - WATERMARK_OVERLAP_MS);
  return { sinceIso: bigCommerceTimestamp(since), sinceSource: "entity_run" };
}

type WatermarkDb = Pick<PrismaClient, "integrationSyncLog">;

/**
 * Read the record and resolve the window start for one connection and entity.
 * The lookup is bounded by the connection index and returns one row.
 */
export async function loadIncrementalSince(args: {
  connectionId: string;
  entity: SyncEntity;
  mode: SyncMode;
  db?: WatermarkDb;
}): Promise<IncrementalSince> {
  if (args.mode !== "incremental") {
    return { sinceIso: undefined, sinceSource: "none" };
  }
  const db = args.db ?? prisma;
  const latestRun = await db.integrationSyncLog.findFirst({
    where: {
      integrationConnectionId: args.connectionId,
      syncType: { in: syncTypesForEntity(args.entity) },
      status: SyncStatus.success,
    },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  return resolveIncrementalSince({
    mode: args.mode,
    latestEntityRunStartedAt: latestRun?.startedAt ?? null,
  });
}
