/**
 * Source provenance for the seed-row markers (DAT-01i, December 9, 2026):
 * whether QuickBooks and GA4 are configured, and when the first GA4 sync
 * started for each store. Read-only.
 *
 * Performance (docs/44): this reads only `integration_connections` (a
 * handful of rows) and the GA4 connections' sync logs through
 * `integration_sync_logs_integrationConnectionId_idx`. It never reads
 * `financial_summaries` or `website_metrics`: the pages count seed rows
 * among the rows they already load. One TTL cache shares the result for
 * thirty minutes, served stale while the next load runs, so no request
 * waits for it after the first. A GA4 sync that starts after a load is
 * reflected within the TTL; until then rows it writes would be labelled
 * seed, which errs towards the label, not away from it.
 */
import { createTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import { connectionState } from "@/server/services/data-quality/seed-markers";

export const SEED_PROVENANCE_TTL_MS = 30 * 60 * 1000;

export type SourceProvenance = {
  /** `connectionState` of the QuickBooks connections: true, false or null. */
  quickbooksConnected: boolean | null;
  /** `connectionState` of the GA4 connections: true, false or null. */
  ga4Connected: boolean | null;
  /** Earliest GA4 sync start per store id, any outcome. */
  firstGa4SyncByStore: Map<string, Date>;
};

/**
 * What the pages use when the lookup fails: no store has a GA4 sync, so
 * every metric row is labelled, and nothing is said about either
 * connection. Errs towards the label.
 */
export function unknownSourceProvenance(): SourceProvenance {
  return { quickbooksConnected: null, ga4Connected: null, firstGa4SyncByStore: new Map() };
}

const provenanceCache = createTtlCache<SourceProvenance>(SEED_PROVENANCE_TTL_MS, {
  staleWhileRevalidate: true,
});

export function getSourceProvenance(): Promise<SourceProvenance> {
  return provenanceCache.get(loadSourceProvenance);
}

/** Exported for tests; callers use `getSourceProvenance`, which caches it. */
export async function loadSourceProvenance(): Promise<SourceProvenance> {
  const connections = await prisma.integrationConnection.findMany({
    where: { integrationType: { in: ["quickbooks", "ga4"] } },
    select: {
      id: true,
      integrationType: true,
      status: true,
      storeId: true,
    },
  });

  const ga4Connections = connections.filter((c) => c.integrationType === "ga4");
  // Any sync that started counts, whatever its outcome: rows are written
  // one by one, so a sync that later failed may still have written some.
  const firstSyncs =
    ga4Connections.length === 0
      ? []
      : await prisma.integrationSyncLog.groupBy({
          by: ["integrationConnectionId"],
          where: { integrationConnectionId: { in: ga4Connections.map((c) => c.id) } },
          _min: { startedAt: true },
        });

  const storeByConnection = new Map(ga4Connections.map((c) => [c.id, c.storeId]));
  const firstGa4SyncByStore = new Map<string, Date>();
  for (const s of firstSyncs) {
    const storeId = storeByConnection.get(s.integrationConnectionId);
    const startedAt = s._min.startedAt;
    if (!storeId || !startedAt) continue;
    const known = firstGa4SyncByStore.get(storeId);
    if (!known || startedAt < known) firstGa4SyncByStore.set(storeId, startedAt);
  }

  return {
    quickbooksConnected: connectionState(
      connections.filter((c) => c.integrationType === "quickbooks").map((c) => c.status),
    ),
    ga4Connected: connectionState(ga4Connections.map((c) => c.status)),
    firstGa4SyncByStore,
  };
}
