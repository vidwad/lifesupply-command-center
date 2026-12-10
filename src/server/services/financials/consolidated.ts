/**
 * The consolidated FinancialSummary row for a period (DAT-01m, December 10,
 * 2026). Two conventions coexist: the QuickBooks API sync writes the
 * consolidated row with `divisionId = null`, and the CSV import and the seed
 * write it on the "CONS" division. Forecasts and reports already read both
 * and prefer the API row; the dashboard and the financial dashboard read only
 * CONS, so QuickBooks API figures would never have reached them. Every
 * consolidated read goes through these two helpers so the rule is one rule.
 */
import type { Prisma } from "@prisma/client";

/** Where-clause for both consolidated conventions. `consId` null = no CONS division. */
export function consolidatedSummaryWhere(consId: string | null): Prisma.FinancialSummaryWhereInput {
  return consId ? { OR: [{ divisionId: null }, { divisionId: consId }] } : { divisionId: null };
}

/** The QuickBooks API row (divisionId null) if present, else the CONS row, else null. */
export function pickConsolidated<T extends { divisionId: string | null }>(
  rows: readonly T[],
): T | null {
  return rows.find((row) => row.divisionId === null) ?? rows[0] ?? null;
}
