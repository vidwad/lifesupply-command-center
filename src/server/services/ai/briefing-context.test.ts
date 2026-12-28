import { describe, expect, it } from "vitest";

import type { DashboardData } from "@/server/services/dashboard";
import { financialSeedNotice } from "@/server/services/data-quality/seed-markers";

import { buildBriefingContext } from "./index";

const reactivation = { candidateCount: 0, activeSegmentCount: 0, topSegmentName: null };

function makeDashboard(seedNotice: string | null): DashboardData {
  return {
    storeSales: {
      windowDays: 30,
      from: "2026-04-12",
      to: "2026-05-11",
      currency: null,
      otherCurrencies: [],
      sales: { current: 0, previous: 0, deltaPct: null },
      orders: { current: 0, previous: 0, deltaPct: null },
      averageOrder: { current: 0, previous: 0, deltaPct: null },
      daily: [],
      categoryMix: [],
    },
    period: { id: "p1", name: "2026-05 MTD", status: "open" },
    previousPeriod: { id: "p0", name: "2026-04" },
    revenue: { current: 154_900, previous: 150_000, deltaPct: 0.03 },
    grossProfit: { current: 60_000, previous: 58_000, deltaPct: 0.03 },
    grossMargin: { current: 0.39, previous: 0.39 },
    operatingIncome: { current: 10_000, previous: 9_000, deltaPct: 0.11 },
    cash: { current: null },
    workingCapital: { current: null },
    financialSource: {
      summaries: { rows: 4, seedRows: seedNotice ? 4 : 0 },
      quickbooksConnected: seedNotice ? false : null,
      seedNotice,
    },
    operations: {
      openOrders: 3,
      exceptionOrders: 0,
      awaitingSupplier: 0,
      awaitingHumanReview: 0,
      completedThisPeriod: 0,
      cancelledThisPeriod: 0,
    },
    trend: [],
    topProducts: [],
    lowMarginProducts: [],
    exceptions: [],
    priorityTasks: [],
    aiBriefing: null,
    campaigns: [],
  };
}

describe("buildBriefingContext and seed financials (DAT-01i)", () => {
  it("tells the model the consolidated financials are seed rows when they are", () => {
    const notice = financialSeedNotice({ rows: 4, seedRows: 4 }, false);
    expect(notice).not.toBeNull();
    const context = buildBriefingContext(makeDashboard(notice), reactivation);
    const lines = context.split("\n");
    const heading = lines.indexOf("## Consolidated financials");
    expect(heading).toBeGreaterThan(-1);
    expect(lines[heading + 1]).toBe(`- Data source: ${notice}`);
    expect(lines[heading + 2]).toMatch(/^- Revenue: /);
  });

  it("adds no data-source line when no summary is seed", () => {
    const context = buildBriefingContext(makeDashboard(null), reactivation);
    expect(context).not.toMatch(/Data source:/);
    expect(context).not.toMatch(/seed/i);
  });
});
