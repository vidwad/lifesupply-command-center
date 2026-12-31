/**
 * The backlog of Product Studio work published to one store's listing and
 * never copied to the same product on another store (product owner,
 * 2026-12-30). On December 30, 2026, 325 projects published to LifeSupply.ca
 * had a WellmartMedical.com listing of the same SKU with nothing from Studio
 * on it, and 7 the other way.
 *
 * Reads only. A candidate is a live project (not failed or archived) whose
 * main listing is live, has had Studio content published to it (a restore is
 * not a publish), and whose SKU, written the same way, is also listed live on
 * the target store; whose listing there has never received anything from this
 * project, and has no Studio project of its own nor another project linked to
 * it. The name checks, the content and every other gate are applied when each
 * one is sent, by publishToTwinListing.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { listingMatchesProject, projectMatchesListing } from "./listing-identity";

export type BacklogCandidate = {
  projectId: string;
  projectTitle: string;
  sku: string;
  mainProductId: string;
  mainName: string;
  twinProductId: string;
  twinName: string;
  /** The last time Studio content reached the main listing. */
  lastPublishedAt: Date | null;
};

export type BacklogStore = { storeId: string; storeName: string; count: number };

type Row = {
  projectId: string;
  title: string;
  confirmedTitle: string | null;
  sku: string;
  mainProductId: string;
  mainName: string;
  twinProductId: string;
  twinName: string;
  lastPublishedAt: Date | null;
};

async function readCandidates(
  targetStoreId: string | null,
): Promise<(Row & { storeId: string; storeName: string })[]> {
  return prisma.$queryRaw<(Row & { storeId: string; storeName: string })[]>`
    WITH published AS (
      SELECT l."projectId", l."productId",
        max(l."writtenAt") FILTER (
          WHERE coalesce(l."requestPayload"->>'restore', '') <> 'true'
        ) AS "lastPublishedAt",
        max(l."writtenAt") FILTER (
          WHERE l."requestPayload"->>'restore' = 'true'
        ) AS "lastRestoredAt"
      FROM product_studio_publish_logs l
      WHERE l.status = 'succeeded'
      GROUP BY l."projectId", l."productId"
    )
    SELECT p.id AS "projectId", p.title, p."confirmedTitle", m.sku,
           m.id AS "mainProductId", m.name AS "mainName",
           t.id AS "twinProductId", t.name AS "twinName",
           pub."lastPublishedAt", ts.id AS "storeId", ts.name AS "storeName"
    FROM product_studio_projects p
    JOIN products m ON m.id = p."productId" AND m."deletedAt" IS NULL
    JOIN published pub ON pub."projectId" = p.id AND pub."productId" = m.id
      -- Published, and not undone since: a restore newer than the last
      -- publish took Studio's content off the main listing.
      AND pub."lastPublishedAt" IS NOT NULL
      AND (pub."lastRestoredAt" IS NULL OR pub."lastPublishedAt" > pub."lastRestoredAt")
    JOIN products t ON t.sku = m.sku AND t."storeId" <> m."storeId" AND t."deletedAt" IS NULL
    JOIN stores ts ON ts.id = t."storeId"
    WHERE p.status NOT IN ('failed', 'archived')
      -- Started again with a new photograph (2026-12-31): nothing is copied
      -- until the main listing has been published to since.
      AND (p."startedAgainAt" IS NULL OR pub."lastPublishedAt" > p."startedAgainAt")
      AND coalesce(m.sku, '') <> ''
      ${targetStoreId ? Prisma.sql`AND t."storeId" = ${targetStoreId}` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM product_studio_publish_logs x
        WHERE x."projectId" = p.id AND x."productId" = t.id AND x.status = 'succeeded'
      )
      -- A copy that already failed, or was refused for a reason of its own,
      -- since the last publish waits for a person: it is not tried again.
      AND NOT EXISTS (
        SELECT 1 FROM product_studio_publish_logs f
        WHERE f."projectId" = p.id AND f."productId" = t.id AND f.status = 'failed'
          AND f."createdAt" > pub."lastPublishedAt"
      )
      AND NOT EXISTS (
        SELECT 1 FROM audit_logs a
        WHERE a."entityType" = 'ProductStudioProject' AND a."entityId" = p.id
          AND a.action = 'product_studio.twin_publish_refused'
          AND a."afterData"->>'twinProductId' = t.id
          AND coalesce(a."afterData"->>'refusedBecause', '') NOT IN
            ('feature_disabled', 'missing_permission', 'in_progress', 'missing_credentials', 'busy', 'pre_write_read_failed', 'not_approved')
          AND a."createdAt" > pub."lastPublishedAt"
      )
      -- Exactly one live listing of the SKU on the target store.
      AND NOT EXISTS (
        SELECT 1 FROM products t2
        WHERE t2."storeId" = t."storeId" AND t2.sku = t.sku AND t2.id <> t.id
          AND t2."deletedAt" IS NULL
      )
      AND NOT EXISTS (
        SELECT 1 FROM product_studio_projects r
        WHERE r."productId" = t.id AND r.id <> p.id AND r.status NOT IN ('failed', 'archived')
      )
      AND NOT EXISTS (
        SELECT 1 FROM product_studio_listings k
        JOIN product_studio_projects kp ON kp.id = k."projectId"
        WHERE k."productId" = t.id AND k."projectId" <> p.id
          AND kp.status NOT IN ('failed', 'archived')
      )
    ORDER BY pub."lastPublishedAt" DESC NULLS LAST, p.id, t.id
  `;
}

/** Whether a row is plainly the same product on both stores, by its names. */
function sameProduct(row: Row): boolean {
  return (
    projectMatchesListing({ title: row.title, confirmedTitle: row.confirmedTitle }, row.mainName) &&
    listingMatchesProject(row.twinName, row.mainName).ok
  );
}

/** One copy per project and per target listing, in the query's order. */
function dedupe(rows: readonly (Row & { storeId: string; storeName: string })[]) {
  const seen = new Set<string>();
  return rows.filter((row) => {
    const project = `${row.storeId}:p:${row.projectId}`;
    const twin = `t:${row.twinProductId}`;
    if (seen.has(project) || seen.has(twin)) return false;
    seen.add(project);
    seen.add(twin);
    return true;
  });
}

/** How many candidates each target store has, counted as the list counts them. */
export async function getTwinBacklogStores(): Promise<BacklogStore[]> {
  const rows = dedupe((await readCandidates(null)).filter(sameProduct));
  const byStore = new Map<string, BacklogStore>();
  for (const row of rows) {
    const entry = byStore.get(row.storeId) ?? {
      storeId: row.storeId,
      storeName: row.storeName,
      count: 0,
    };
    entry.count += 1;
    byStore.set(row.storeId, entry);
  }
  return [...byStore.values()].sort((a, b) => b.count - a.count);
}

/** The candidates for one target store, most recently published first. */
export async function listTwinBacklog(targetStoreId: string): Promise<BacklogCandidate[]> {
  if (!targetStoreId) return [];
  return dedupe((await readCandidates(targetStoreId)).filter(sameProduct)).map((row) => ({
    projectId: row.projectId,
    projectTitle: row.confirmedTitle ?? row.title,
    sku: row.sku,
    mainProductId: row.mainProductId,
    mainName: row.mainName,
    twinProductId: row.twinProductId,
    twinName: row.twinName,
    lastPublishedAt: row.lastPublishedAt,
  }));
}
