/**
 * The consolidated FinancialSummary row for a period (DAT-01m, December 10,
 * 2026). Two conventions coexist: the QuickBooks API sync (and a CSV import
 * with no division column) writes the consolidated row with
 * `divisionId = null`; the CSV import with a division column and the seed
 * write it on the "CONS" division. Forecasts and the report trends already
 * read both and prefer the null row; the dashboards and the report headline
 * read only CONS, so QuickBooks API figures never reached them. Every
 * consolidated read goes through these helpers so the rule is one rule.
 *
 * Known limits (review of PR #322): the null row is not guaranteed unique
 * per period (Postgres treats NULLs as distinct), so reads order by
 * `updatedAt` and take the latest; and the API row carries no EBITDA or
 * notes, so those read blank when it wins. A QuickBooks refresh can rewrite
 * an approved period's null row without resetting its approval: an open
 * follow-up and an owner decision.
 */
import type { Prisma } from "@prisma/client";

/** Where-clause for both consolidated conventions. `consId` null = no CONS division. */
export function consolidatedSummaryWhere(consId: string | null): Prisma.FinancialSummaryWhereInput {
  return consId ? { OR: [{ divisionId: null }, { divisionId: consId }] } : { divisionId: null };
}

/** Newest first, so the latest of several null rows wins. Pass to every consolidated findMany. */
export const CONSOLIDATED_ORDER = { updatedAt: "desc" } as const;

/** The QuickBooks row (divisionId null) if present, else the CONS row, else null. Rows newest first. */
export function pickConsolidated<T extends { divisionId: string | null }>(
  rows: readonly T[],
): T | null {
  return rows.find((row) => row.divisionId === null) ?? rows[0] ?? null;
}
