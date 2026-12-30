import { describe, expect, it } from "vitest";

import { filterDashboardForAi, redactReactivationForAi, withoutProductMargins } from "./index";

// Minimal stand-in for the real DashboardData. We only need fields the
// filter touches; everything else is filled with safe defaults so the cast
// stays narrow.
function makeDashboard() {
  return {
    period: { id: "p1", name: "2026-04", status: "open" },
    previousPeriod: { id: "p0", name: "2026-03" },
    revenue: { current: 1000, previous: 800, deltaPct: 0.25 },
    grossProfit: { current: 400, previous: 320, deltaPct: 0.25 },
    grossMargin: { current: 0.4, previous: 0.4 },
    operatingIncome: { current: 100, previous: 80, deltaPct: 0.25 },
    cash: { current: 50_000 },
    workingCapital: { current: 75_000 },
    operations: {
      openOrders: 3,
      exceptionOrders: 1,
      awaitingSupplier: 2,
      awaitingHumanReview: 0,
      completedThisPeriod: 12,
      cancelledThisPeriod: 1,
    },
    trend: [{ period: "2026-03", revenue: 800, grossProfit: 320, isCurrent: false }],
    storeSales: {
      windowDays: 30,
      from: "2026-03-01",
      to: "2026-03-30",
      currency: "CAD",
      otherCurrencies: ["USD"],
      sales: { current: 9000, previous: 8000, deltaPct: 0.125 },
      orders: { current: 90, previous: 80, deltaPct: 0.125 },
      averageOrder: { current: 100, previous: 100, deltaPct: 0 },
      daily: [{ date: "2026-03-01", sales: 300, orders: 3 }],
      categoryMix: [{ name: "Wound Care", sales: 9000, share: 1 }],
    },
    topProducts: [{ id: "p", name: "Walker", sku: "WK-1", revenue: 500, quantity: 5 }],
    lowMarginProducts: [{ id: "lm", name: "Cane", sku: "CN-1", revenue: 100, marginPct: 0.2 }],
    exceptions: [],
    priorityTasks: [],
    aiBriefing: null,
    campaigns: [
      {
        id: "c1",
        name: "Spring",
        status: "sent",
        sentCount: 200,
        openRate: 0.3,
        attributedRevenue: 800,
      },
    ],
    // eslint-disable-next-line @typescript-eslint/no-explicit-any
  } as any;
}

describe("filterDashboardForAi", () => {
  it("does not redact when user holds both ai context permissions and pricing.view", () => {
    const data = makeDashboard();
    const result = filterDashboardForAi(data, [
      "ai.use_financial_context",
      "ai.use_customer_context",
      "pricing.view",
    ]);
    expect(result.redactedSections).toEqual([]);
    expect(result.data.revenue.current).toBe(1000);
    expect(result.data.storeSales.sales.current).toBe(9000);
    expect(result.data.storeSales.daily).toHaveLength(1);
    expect(result.data.trend).toHaveLength(1);
    expect(result.data.topProducts.length).toBe(1);
    expect(result.data.campaigns.length).toBe(1);
  });

  it("redacts financial KPIs when user lacks ai.use_financial_context", () => {
    const data = makeDashboard();
    const result = filterDashboardForAi(data, ["ai.use_customer_context"]);
    expect(result.redactedSections).toContain("financial KPIs");
    expect(result.data.revenue.current).toBe(0);
    expect(result.data.revenue.previous).toBeNull();
    expect(result.data.revenue.deltaPct).toBeNull();
    expect(result.data.grossMargin.current).toBeNull();
    expect(result.data.cash.current).toBeNull();
    expect(result.data.workingCapital.current).toBeNull();
    // Store sales and the period trend are dollar figures as well.
    expect(result.data.storeSales).toMatchObject({
      currency: null,
      otherCurrencies: [],
      sales: { current: 0, previous: 0, deltaPct: null },
      orders: { current: 0, previous: 0, deltaPct: null },
      averageOrder: { current: 0, previous: 0, deltaPct: null },
      daily: [],
      categoryMix: [],
    });
    expect(result.data.trend).toEqual([]);
    // Operations + period are not financial — must remain visible.
    expect(result.data.operations.openOrders).toBe(3);
    expect(result.data.period?.name).toBe("2026-04");
  });

  it("redacts customer/product/campaign sections when user lacks ai.use_customer_context", () => {
    const data = makeDashboard();
    const result = filterDashboardForAi(data, ["ai.use_financial_context"]);
    expect(result.redactedSections).toContain("customer / product / campaign data");
    expect(result.data.topProducts.length).toBe(0);
    expect(result.data.lowMarginProducts.length).toBe(0);
    expect(result.data.campaigns.length).toBe(0);
    // Financials must remain visible.
    expect(result.data.revenue.current).toBe(1000);
  });

  it("redacts everything when user holds no AI context permissions", () => {
    const data = makeDashboard();
    const result = filterDashboardForAi(data, []);
    expect(result.redactedSections).toHaveLength(2);
    expect(result.data.revenue.current).toBe(0);
    expect(result.data.topProducts.length).toBe(0);
  });

  it("leaves out per-product margins without pricing.view (2026-12-29)", () => {
    const data = makeDashboard();
    const result = filterDashboardForAi(data, [
      "ai.use_financial_context",
      "ai.use_customer_context",
    ]);
    expect(result.data.lowMarginProducts).toEqual([]);
    expect(result.redactedSections).toEqual(["product margins"]);
    // Top products carry no margin and stay.
    expect(result.data.topProducts.length).toBe(1);
  });

  it("drops a briefing that carried product margins without pricing.view", () => {
    const old = {
      ...makeDashboard(),
      aiBriefing: {
        id: "b",
        output: "Low margin: Cane 20%",
        createdAt: "2026-12-29T12:00:00.000Z",
        modelName: "m",
        status: "generated",
        includesProductMargins: true,
      },
    };
    const without = filterDashboardForAi(old, [
      "ai.use_financial_context",
      "ai.use_customer_context",
    ]);
    expect(without.data.aiBriefing).toBeNull();
    expect(without.redactedSections).toContain("earlier briefing");
    const withPricing = filterDashboardForAi(old, [
      "ai.use_financial_context",
      "ai.use_customer_context",
      "pricing.view",
    ]);
    expect(withPricing.data.aiBriefing?.id).toBe("b");
    const clean = { ...old, aiBriefing: { ...old.aiBriefing, includesProductMargins: false } };
    expect(
      filterDashboardForAi(clean, ["ai.use_financial_context", "ai.use_customer_context"]).data
        .aiBriefing?.id,
    ).toBe("b");
  });

  it("the shared briefing's data carries no per-product margins", () => {
    const data = makeDashboard();
    const stripped = withoutProductMargins(data);
    expect(stripped.lowMarginProducts).toEqual([]);
    expect(stripped.topProducts.length).toBe(1);
    expect(data.lowMarginProducts.length).toBe(1);
  });

  it("does not mutate the input dashboard object", () => {
    const data = makeDashboard();
    const original = JSON.parse(JSON.stringify(data));
    filterDashboardForAi(data, []);
    expect(data).toEqual(original);
  });
});

describe("redactReactivationForAi", () => {
  const reactivation = { candidateCount: 12, activeSegmentCount: 2, topSegmentName: "Lapsed" };

  it("keeps the counts for a user with customer context", () => {
    expect(redactReactivationForAi(reactivation, ["ai.use_customer_context"])).toEqual(
      reactivation,
    );
  });

  it("zeroes the counts without customer context", () => {
    const result = redactReactivationForAi(reactivation, ["ai.use_financial_context"]);
    expect(result.candidateCount).toBe(0);
    expect(result.activeSegmentCount).toBe(0);
  });
});
