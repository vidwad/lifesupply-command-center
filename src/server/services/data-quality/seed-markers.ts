/**
 * Seed-row markers (DAT-01i, December 9, 2026). Decides whether a
 * FinancialSummary or WebsiteMetric row came from the seed scripts rather
 * than from QuickBooks or GA4, so the pages that show those figures can say
 * so. Pure: no database access; the provenance it needs is loaded by
 * `seed-provenance.ts`. It labels only: nothing here filters, changes or
 * deletes a row. Whether seed rows are filtered or deleted is the owner's
 * open decision DAT-POL-3.
 *
 * FinancialSummary: `sourceSystem = "seed"`. `prisma/seed/management.ts`
 * sets it on both create and update of every summary it writes; the two
 * QuickBooks writers (`integrations/quickbooks/sync-reports.ts` and
 * `services/imports/quickbooks.ts`) set `"quickbooks"` and overwrite it
 * when they write the same period and division; the approval side effect
 * changes only `approvalStatus`. So the column is the seed's own marker and
 * a QuickBooks figure can never carry it.
 *
 * WebsiteMetric: the source column cannot be used, because the seed writes
 * `sourceSystem: "ga4"` explicitly, the same value the real sync writes.
 * The other candidates fail too: the dates are relative to the day the
 * seed ran (a re-seed moves them, and a GA4 backfill can cover the same
 * days); `metadata` is null on every real GA4 row but the latest day; the
 * table has no import id; and the store cannot be used, because production
 * runs its BigCommerce connections on the seed's own store rows (docs/34
 * §3: three stores, all `sourceSystem = "seed"`), so a real GA4 connection
 * will be mapped to the same stores. What the seed cannot leave is GA4
 * provenance: every real row is written by `syncGa4Daily` during a GA4
 * sync for that row's store, which records an `IntegrationSyncLog` before
 * it starts, and `createdAt` is never changed by the sync's upsert. So a
 * row is seed when no GA4 sync for its store had started by the time the
 * row was created. Two limits, both stated in the PR: a seed row later
 * overwritten by a GA4 sync of the same day keeps its seed label (a sync
 * reaches back at most 90 days, so the April and May 2026 seed days cannot
 * be reached from December 2026); and a seed run against a store after its
 * first GA4 sync would not be labelled (docs/34 §4: never run the seed in
 * production).
 */

export const SEED_SOURCE_SYSTEM = "seed";

export type FinancialSummaryMarkerRow = { sourceSystem: string | null };

export function isSeedFinancialSummary(row: FinancialSummaryMarkerRow): boolean {
  return row.sourceSystem === SEED_SOURCE_SYSTEM;
}

export type WebsiteMetricMarkerRow = { storeId: string; createdAt: Date };

/** Earliest GA4 sync start per store id. A store with no GA4 sync has no entry. */
export type FirstGa4SyncByStore = ReadonlyMap<string, Date>;

export function isSeedWebsiteMetric(
  row: WebsiteMetricMarkerRow,
  firstGa4SyncByStore: FirstGa4SyncByStore,
): boolean {
  const firstSync = firstGa4SyncByStore.get(row.storeId);
  return firstSync == null || row.createdAt.getTime() < firstSync.getTime();
}

/** How many of the rows behind a figure are seed. */
export type SeedCount = { rows: number; seedRows: number };

export function countSeedRows<T>(rows: readonly T[], isSeed: (row: T) => boolean): SeedCount {
  let seedRows = 0;
  for (const row of rows) if (isSeed(row)) seedRows += 1;
  return { rows: rows.length, seedRows };
}

/**
 * What a source's connections say about it: `true` when one is configured,
 * `false` when every one is `not_configured` (or none exists), and `null`
 * otherwise (`error` or `disabled`), in which case the notices make no
 * statement about the connection.
 */
export function connectionState(statuses: readonly string[]): boolean | null {
  if (statuses.includes("configured")) return true;
  if (statuses.every((s) => s === "not_configured")) return false;
  return null;
}

/** The dashboard figures built from FinancialSummary rows. */
export const SEED_FINANCIAL_FIGURES =
  "revenue, gross profit, gross margin, operating income, cash and the six-period trend";

/** The Financials page figures built from FinancialSummary rows (DAT-01o). */
export const SEED_FINANCIALS_PAGE_FIGURES =
  "the KPIs, the six-period trend, the division comparison and the monthly table";

/**
 * The notice for the dashboard figures built from FinancialSummary rows, or
 * null when none of them is seed. It names those figures, because the rest
 * of the page is live. "QuickBooks is not configured" is said only when
 * `quickbooksConnected` is `false` (see `connectionState`).
 */
export function financialSeedNotice(
  count: SeedCount,
  quickbooksConnected: boolean | null,
  figureNames: string = SEED_FINANCIAL_FIGURES,
): string | null {
  if (count.seedRows === 0) return null;
  const figures =
    count.seedRows < count.rows ? `some of the ${figureNames} figures come` : `${figureNames} come`;
  const connection = quickbooksConnected === false ? "; QuickBooks is not configured" : "";
  return `Sample data: ${figures} from seed rows, not QuickBooks${connection}. ${seedRowsSentence(count)}`;
}

/**
 * The notice for figures built from WebsiteMetric rows, or null when none
 * of them is seed. "GA4 is not configured" is said only when `ga4Connected`
 * is `false` (see `connectionState`).
 */
export function websiteMetricSeedNotice(
  count: SeedCount,
  ga4Connected: boolean | null,
): string | null {
  if (count.seedRows === 0) return null;
  const which = count.seedRows < count.rows ? "some of these metrics are" : "these metrics are";
  const lead =
    ga4Connected === false
      ? `Sample data: GA4 is not configured; ${which} seed rows.`
      : `Sample data: ${which} seed rows, not GA4.`;
  return `${lead} ${seedRowsSentence(count)}`;
}

function seedRowsSentence(count: SeedCount): string {
  const noun = count.rows === 1 ? "row" : "rows";
  const verb = count.seedRows === 1 ? "is" : "are";
  return `${count.seedRows} of ${count.rows} ${noun} ${verb} seed.`;
}
