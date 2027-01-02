/**
 * Media budgets against spend (MI-04e, docs/49 §15). Reads only.
 *
 * A media budget is a target row with metric `media_budget`: an amount in a
 * currency over its dates, for the whole store or one platform, set on the
 * targets page. For a period it counts pro rata by day (a 31-day budget of
 * 3,100 is 100 a day), and only in its own currency: a CAD budget is never
 * compared with USD spend. With no budget, or one covering only part of the
 * period, the comparison is withheld with the reason, never shown as zero.
 */
import { prisma } from "@/server/db/client";
import {
  estimate,
  missing,
  notConnected,
  shareOfBudget,
  type Figure,
} from "@/server/services/product-intelligence/metrics";

export const BUDGET_METRIC = "media_budget";

const DAY_MS = 86_400_000;
const day = (iso: string) => Date.parse(iso + "T00:00:00Z");

export type BudgetRow = {
  scope: string;
  scopeRef: string | null;
  value: number;
  currency: string | null;
  periodStart: Date;
  periodEnd: Date;
};

/**
 * Pure: the budget for one scope and currency over the period (inclusive
 * days), pro rata by day, and how many of the period's days a budget covers.
 */
export function budgetForPeriod(
  rows: readonly BudgetRow[],
  target: { scope: "store" | "channel"; scopeRef: string | null; currency: string },
  from: string,
  to: string,
): { amount: number; daysCovered: number; periodDays: number } {
  const start = day(from);
  const end = day(to);
  const periodDays = Math.round((end - start) / DAY_MS) + 1;
  const covered = new Set<number>();
  let amount = 0;
  for (const row of rows) {
    if (row.scope !== target.scope || (row.scopeRef ?? null) !== target.scopeRef) continue;
    if (row.currency?.toUpperCase() !== target.currency.toUpperCase()) continue;
    const rowStart = row.periodStart.getTime();
    const rowEnd = row.periodEnd.getTime();
    const rowDays = Math.round((rowEnd - rowStart) / DAY_MS) + 1;
    const a = Math.max(start, rowStart);
    const b = Math.min(end, rowEnd);
    if (b < a || rowDays <= 0) continue;
    const overlap = Math.round((b - a) / DAY_MS) + 1;
    amount += (row.value * overlap) / rowDays;
    for (let t = a; t <= b; t += DAY_MS) covered.add(t);
  }
  return { amount: Math.round(amount * 100) / 100, daysCovered: covered.size, periodDays };
}

/**
 * Pure: the budget figure and spend as a share of it. Withheld when no
 * budget is set, when budgets cover only part of the period, or when spend
 * itself is not whole.
 */
export function budgetFigures(
  budget: { amount: number; daysCovered: number; periodDays: number },
  spend: Figure,
): { budget: Figure; used: Figure } {
  if (budget.daysCovered === 0) {
    const none = notConnected("No media budget is set for these dates");
    return { budget: none, used: none };
  }
  if (budget.daysCovered < budget.periodDays) {
    const part = missing(
      `A budget covers ${budget.daysCovered} of the period's ${budget.periodDays} days`,
    );
    return { budget: part, used: part };
  }
  const budgetFigure = estimate(budget.amount, ["Pro rata by day over each budget's dates"]);
  if (spend.kind === "unavailable") return { budget: budgetFigure, used: spend };
  if (spend.coverage < 1) {
    return {
      budget: budgetFigure,
      used: missing("Spend is imported for only part of the period"),
    };
  }
  return { budget: budgetFigure, used: shareOfBudget(spend, budgetFigure) };
}

/** The store's media budgets overlapping the period, in force (not replaced). */
export async function budgetsInForce(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<BudgetRow[]> {
  const rows = await prisma.marketingTarget.findMany({
    where: {
      storeId: input.storeId,
      metric: BUDGET_METRIC,
      supersededAt: null,
      periodStart: { lte: new Date(input.to + "T00:00:00Z") },
      periodEnd: { gte: new Date(input.from + "T00:00:00Z") },
    },
    select: {
      scope: true,
      scopeRef: true,
      value: true,
      currency: true,
      periodStart: true,
      periodEnd: true,
    },
    orderBy: { periodStart: "asc" },
    take: 500,
  });
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}
