/**
 * The Product Intelligence metric contract (PI-01, December 30, 2026): the
 * development prompt's §4.4 fixture, its aggregate-ratio case and its §4.3
 * zero and missing-data table. Synthetic figures only.
 */
import { describe, expect, it } from "vitest";

import {
  breakEvenRoasFloorOf,
  netSalesOf,
  productMarginFigure,
  sourceStatuses,
  storeEconomics,
  type StoreFacts,
} from "./economics";
import {
  acos,
  actual,
  attributedContributionProxy,
  blendedSalesPerAdDollar,
  breakEvenAcos,
  breakEvenRoas,
  clickThroughRate,
  contributionAfterAdvertising,
  contributionBeforeAdvertising,
  contributionMargin,
  costPerAttributedPurchase,
  costPerClick,
  displayFigure,
  estimate,
  grossMargin,
  grossProfit,
  incrementalMarketingRoi,
  missing,
  NO_CONTROLLED_TEST,
  newCustomerCac,
  notConnected,
  paidConversionRate,
  roas,
  sumOf,
  tacos,
  type Figure,
} from "./metrics";

const value = (f: Figure) => {
  if (f.kind !== "value") throw new Error(`expected a value, got ${f.reason}: ${f.note}`);
  return f.value;
};
const reasonOf = (f: Figure) => (f.kind === "unavailable" ? f.reason : null);

describe("§4.4 fixture: one product, one store, CAD", () => {
  const nps = actual(20_000);
  const cogs = actual(12_000);
  const direct = actual(1_200);
  const spend = actual(1_000);
  const attributed = actual(8_000);
  const purchases = actual(40);
  const clicks = actual(2_000);
  const impressions = actual(100_000);

  it("gross profit $8,000 at 40%", () => {
    const gp = grossProfit(nps, cogs);
    expect(value(gp)).toBe(8_000);
    expect(value(grossMargin(gp, nps))).toBeCloseTo(0.4, 10);
  });

  it("contribution $6,800 (34%) before media and $5,800 (29%) after", () => {
    const before = contributionBeforeAdvertising(nps, cogs, direct);
    expect(value(before)).toBe(6_800);
    expect(value(contributionMargin(before, nps))).toBeCloseTo(0.34, 10);
    const after = contributionAfterAdvertising(before, spend);
    expect(value(after)).toBe(5_800);
    expect(value(contributionMargin(after, nps))).toBeCloseTo(0.29, 10);
  });

  it("ACoS 12.50%, ROAS 8.00x, TACoS 5.00%, blended 20.00x (not ROAS)", () => {
    expect(value(acos(spend, attributed))).toBeCloseTo(0.125, 10);
    expect(value(roas(spend, attributed))).toBeCloseTo(8, 10);
    expect(value(tacos(spend, nps))).toBeCloseTo(0.05, 10);
    expect(value(blendedSalesPerAdDollar(nps, spend))).toBeCloseTo(20, 10);
  });

  it("CTR 2.00%, CPC $0.50, paid conversion 2.00%, $25.00 per attributed purchase", () => {
    expect(value(clickThroughRate(clicks, impressions))).toBeCloseTo(0.02, 10);
    expect(value(costPerClick(spend, clicks))).toBeCloseTo(0.5, 10);
    expect(value(paidConversionRate(purchases, clicks))).toBeCloseTo(0.02, 10);
    expect(value(costPerAttributedPurchase(spend, purchases))).toBeCloseTo(25, 10);
  });

  it("at an assumed 34% marginal margin: break-even ACoS 34%, ROAS 2.94x, proxy $1,720 (an estimate)", () => {
    const margin = estimate(0.34);
    expect(value(breakEvenAcos(margin))).toBeCloseTo(0.34, 10);
    expect(value(breakEvenRoas(margin))).toBeCloseTo(2.941, 3);
    const proxy = attributedContributionProxy(attributed, margin, spend);
    expect(value(proxy)).toBeCloseTo(1_720, 6);
    expect(proxy.kind === "value" && proxy.basis).toBe("estimate");
    expect(proxy.kind === "value" && proxy.notes).toContain("Attributed, not incremental");
  });

  it("CAC and incremental ROI are unavailable without the evidence", () => {
    expect(reasonOf(newCustomerCac(spend, missing("No verified new-customer count")))).toBe(
      "missing",
    );
    expect(reasonOf(incrementalMarketingRoi(NO_CONTROLLED_TEST, spend))).toBe("needs_evidence");
  });
});

describe("aggregate ratios come from totals, never an average of ratios", () => {
  it("A: $100 for $1,000 (10x); B: $900 for $900 (1x) gives 1.90x and 52.63%, not 5.5x", () => {
    const spend = sumOf([actual(100), actual(900)]);
    const attributed = sumOf([actual(1_000), actual(900)]);
    expect(value(roas(spend, attributed))).toBeCloseTo(1.9, 10);
    expect(value(acos(spend, attributed))).toBeCloseTo(0.526316, 6);
    expect(value(roas(spend, attributed))).not.toBeCloseTo(5.5, 1);
  });

  it("a total over part of the scope is not the total", () => {
    expect(reasonOf(sumOf([actual(100), notConnected("Microsoft Advertising")]))).toBe(
      "not_connected",
    );
  });
});

describe("§4.3 zero and missing-data behaviour", () => {
  it("spend > 0 with no attributed sales: ROAS 0x, ACoS has none", () => {
    expect(value(roas(actual(500), actual(0)))).toBe(0);
    const a = acos(actual(500), actual(0));
    expect(reasonOf(a)).toBe("undefined");
    expect(displayFigure(a, "percent").text).toBe("No attributed sales");
  });

  it("no spend with attributed sales: ACoS 0%, ROAS has none", () => {
    expect(value(acos(actual(0), actual(800)))).toBe(0);
    expect(reasonOf(roas(actual(0), actual(800)))).toBe("undefined");
  });

  it("both zero: ROAS and ACoS are N/A, not zero", () => {
    expect(reasonOf(roas(actual(0), actual(0)))).toBe("undefined");
    expect(reasonOf(acos(actual(0), actual(0)))).toBe("undefined");
  });

  it("spend > 0 with no sales: TACoS has none; no spend with sales: TACoS 0%", () => {
    const t = tacos(actual(300), actual(0));
    expect(reasonOf(t)).toBe("undefined");
    expect(displayFigure(t, "percent").text).toBe("Spend with no sales");
    expect(value(tacos(actual(0), actual(5_000)))).toBe(0);
  });

  it("missing spend or sales is never treated as zero", () => {
    const spend = notConnected("No advertising platform is connected");
    for (const f of [
      acos(spend, actual(1_000)),
      roas(spend, actual(1_000)),
      tacos(spend, actual(1_000)),
      contributionAfterAdvertising(actual(5_000), spend),
    ]) {
      expect(reasonOf(f)).toBe("not_connected");
      expect(displayFigure(f, "percent").available).toBe(false);
      expect(displayFigure(f, "percent").text).not.toMatch(/\d/);
    }
  });

  it("a negative denominator gives no ratio", () => {
    expect(reasonOf(tacos(actual(100), actual(-50)))).toBe("undefined");
  });

  it("no known cost: gross profit, margin, contribution and break-even are unknown", () => {
    const cogs = missing("No known cost");
    const gp = grossProfit(actual(1_000), cogs);
    expect(reasonOf(gp)).toBe("missing");
    expect(reasonOf(grossMargin(gp, actual(1_000)))).toBe("missing");
    expect(reasonOf(contributionBeforeAdvertising(actual(1_000), cogs, actual(10)))).toBe(
      "missing",
    );
    expect(reasonOf(breakEvenRoas(grossMargin(gp, actual(1_000))))).toBe("missing");
  });

  it("margin at or below zero: no finite break-even", () => {
    expect(reasonOf(breakEvenRoas(actual(0)))).toBe("not_attainable");
    expect(reasonOf(breakEvenRoas(actual(-0.1)))).toBe("not_attainable");
    expect(reasonOf(breakEvenAcos(actual(-0.1)))).toBe("not_attainable");
  });

  it("not connected outranks missing when both lack", () => {
    expect(reasonOf(sumOf([missing("cost"), notConnected("ads")]))).toBe("not_connected");
  });
});

describe("estimates and coverage travel with the figure", () => {
  it("an estimated input makes an estimated result, at the least coverage", () => {
    const f = grossProfit(estimate(1_000, [], 0.35), estimate(600, ["current cost"], 0.35));
    expect(f.kind === "value" && f.basis).toBe("estimate");
    expect(f.kind === "value" && f.coverage).toBe(0.35);
    const shown = displayFigure(f, "currency");
    expect(shown.detail).toContain("estimate");
    expect(shown.detail).toContain("covers 35%");
    expect(shown.detail).toContain("current cost");
  });

  it("an actual and an estimate combine to an estimate, whichever comes first (review S5)", () => {
    for (const f of [
      grossProfit(actual(1_000), estimate(600, [], 0.35)),
      grossProfit(estimate(1_000, [], 0.35), actual(600)),
    ]) {
      expect(f.kind === "value" && f.basis).toBe("estimate");
      expect(f.kind === "value" && f.coverage).toBe(0.35);
    }
  });

  it("coverage is the least of the inputs', not the most", () => {
    const f = contributionBeforeAdvertising(
      actual(1_000),
      estimate(500, [], 0.5),
      actual(100, [], 1),
    );
    expect(f.kind === "value" && f.coverage).toBe(0.5);
    const g = grossProfit(estimate(1_000, [], 0.9), estimate(600, [], 0.4));
    expect(g.kind === "value" && g.coverage).toBe(0.4);
  });

  it("two actuals stay actual", () => {
    const f = grossProfit(actual(1_000), actual(600));
    expect(f.kind === "value" && f.basis).toBe("actual");
    expect(f.kind === "value" && f.coverage).toBe(1);
  });

  it("a negative denominator is said apart from a zero one (review N4)", () => {
    expect(displayFigure(tacos(actual(10), actual(-5)), "percent").text).toBe(
      "Net sales below zero",
    );
    expect(displayFigure(roas(actual(-10), actual(50)), "multiple").text).toBe(
      "Spend below zero (credits)",
    );
    expect(displayFigure(acos(actual(10), actual(-50)), "percent").text).toBe(
      "Attributed sales below zero",
    );
    expect(displayFigure(grossMargin(actual(10), actual(-5)), "percent").text).toBe(
      "Net sales below zero",
    );
  });

  it("a multiple shows as 8.00x and a share as a percentage", () => {
    expect(displayFigure(actual(8), "multiple").text).toBe("8.00x");
    expect(displayFigure(actual(0.125), "percent", 2).text).toBe("12.50%");
  });
});

const storeFacts = (over: Partial<StoreFacts> = {}): StoreFacts => ({
  grossSales: 100_000,
  costedSales: 35_000,
  costedCogs: 21_000,
  anyDraftCost: false,
  orderSync: "current",
  orderDiscounts: 0,
  discountedOrders: 0,
  partialRefunds: 0,
  refundedOrders: 0,
  lines: 1_000,
  linesWithOrderCost: 4,
  ...over,
});

describe("store economics with today's data", () => {
  it("gross profit and margin are estimates over the costed sales only", () => {
    const e = storeEconomics(storeFacts());
    expect(value(e.grossProfit)).toBe(14_000);
    expect(value(e.grossMargin)).toBeCloseTo(0.4, 10);
    expect(e.grossProfit.kind === "value" && e.grossProfit.basis).toBe("estimate");
    expect(e.grossProfit.kind === "value" && e.grossProfit.coverage).toBeCloseTo(0.35, 10);
    expect(displayFigure(e.grossProfit, "currency").detail).toContain(
      "current cost, not historical cost of goods",
    );
  });

  it("with no advertising source every advertising figure is not connected", () => {
    const e = storeEconomics(storeFacts());
    for (const f of [
      e.adSpend,
      e.attributedSales,
      e.acos,
      e.roas,
      e.tacos,
      e.blended,
      e.contributionAfterAds,
      e.contributionMarginAfterAds,
    ]) {
      expect(reasonOf(f)).toBe("not_connected");
    }
  });

  it("contribution before advertising waits on direct selling costs", () => {
    expect(reasonOf(storeEconomics(storeFacts()).contributionBeforeAds)).toBe("not_connected");
  });

  it("with no cost known anywhere, gross profit is unknown, not zero", () => {
    const e = storeEconomics(storeFacts({ costedSales: 0, costedCogs: 0 }));
    expect(reasonOf(e.grossProfit)).toBe("missing");
    expect(reasonOf(e.breakEvenRoasFloor)).toBe("missing");
  });

  it("advertising data, once supplied, flows through the same contract", () => {
    const e = storeEconomics(storeFacts(), {
      spend: 1_000,
      attributedSales: 8_000,
      clicks: 2_000,
      impressions: 100_000,
      purchases: 40,
    });
    expect(value(e.roas)).toBeCloseTo(8, 10);
    expect(value(e.tacos)).toBeCloseTo(0.01, 10);
    // Still unavailable: direct selling costs are not connected.
    expect(reasonOf(e.contributionAfterAds)).toBe("not_connected");
  });

  it("net sales are the line sales, marked an estimate while deductions are unallocated", () => {
    expect(netSalesOf(storeFacts())).toEqual(actual(100_000, ["live catalogue listings only"]));
    const net = netSalesOf(storeFacts({ orderDiscounts: 140, discountedOrders: 4 }));
    expect(net.kind === "value" && net.basis).toBe("estimate");
    expect(net.kind === "value" && net.notes).toContain(
      "order discounts and coupons on 4 orders (store-wide) not yet deducted",
    );
    const both = netSalesOf(
      storeFacts({ orderDiscounts: 1, discountedOrders: 1, partialRefunds: 5, refundedOrders: 1 }),
    );
    expect(both.kind === "value" && both.notes).toEqual([
      "live catalogue listings only",
      "order discounts and coupons on 1 order (store-wide) not yet deducted",
      "partial refunds on 1 order (store-wide) not yet deducted",
    ]);
  });

  it("no recorded sales is said as such, not left a bare zero", () => {
    const net = netSalesOf(storeFacts({ grossSales: 0, costedSales: 0, costedCogs: 0 }));
    expect(net.kind === "value" && net.notes).toContain("no recorded sales in the available data");
    expect(displayFigure(net, "currency").detail).toContain(
      "no recorded sales in the available data",
    );
  });

  it("a store never synced shows sales as not connected, never as $0 (review S1)", () => {
    const e = storeEconomics(storeFacts({ orderSync: "none", grossSales: 0, costedSales: 0 }));
    for (const f of [e.grossSales, e.netSales, e.grossProfit, e.grossMargin]) {
      expect(reasonOf(f)).toBe("not_connected");
      expect(displayFigure(f, "currency").text).not.toMatch(/\d/);
    }
  });

  it("a stale order sync makes sales an estimate that says so", () => {
    const e = storeEconomics(storeFacts({ orderSync: "stale" }));
    expect(e.grossSales.kind === "value" && e.grossSales.basis).toBe("estimate");
    expect(displayFigure(e.grossSales, "currency").detail).toContain(
      "order sync more than 2 days old",
    );
    expect(displayFigure(e.grossProfit, "currency").detail).toContain(
      "order sync more than 2 days old",
    );
  });

  it("gross profit and margin carry the unallocated-deduction notes too (review S3)", () => {
    const e = storeEconomics(storeFacts({ orderDiscounts: 50, discountedOrders: 3 }));
    for (const f of [e.grossProfit, e.grossMargin, e.breakEvenRoasFloor]) {
      expect(displayFigure(f, "percent").detail).toContain(
        "order discounts and coupons on 3 orders (store-wide) not yet deducted",
      );
    }
  });

  it("the break-even ROAS floor is on the gross margin and labelled a floor", () => {
    // From an actual margin too: the floor is always an estimate (review S5).
    const fromActual = breakEvenRoasFloorOf(actual(0.25));
    expect(fromActual.kind === "value" && fromActual.basis).toBe("estimate");
    const floor = breakEvenRoasFloorOf(estimate(0.25));
    expect(value(floor)).toBeCloseTo(4, 10);
    expect(floor.kind === "value" && floor.notes).toContain("floor: before direct selling costs");
  });

  it("a product with no cost has no margin figure; one from a draft sheet says so", () => {
    expect(reasonOf(productMarginFigure({ margin: null, costFromDraft: false }))).toBe("missing");
    const draft = productMarginFigure({ margin: 0.3, costFromDraft: true });
    expect(draft.kind === "value" && draft.notes).toContain("draft supplier sheet");
  });
});

describe("source statuses", () => {
  const now = new Date("2026-12-30T12:00:00Z");
  const statuses = sourceStatuses({
    now,
    lastOrderSyncAt: new Date("2026-12-30T08:00:00Z"),
    costCoverage: 0.35,
    orderCostLineShare: 0.001,
    ga4LastDate: new Date("2026-05-10T00:00:00Z"),
  });
  const by = (key: string) => statuses.find((s) => s.key === key)!;

  it("says what is connected, partial, stale and missing", () => {
    expect(by("orders").state).toBe("connected");
    expect(by("current_cost").state).toBe("partial");
    expect(by("historical_cost").state).toBe("partial");
    expect(by("ga4_site").state).toBe("stale");
    for (const key of [
      "google_ads",
      "microsoft_ads",
      "merchant_center",
      "ga4_items",
      "direct_costs",
    ]) {
      expect(by(key).state).toBe("not_connected");
    }
  });

  it("an order sync more than two days old is stale", () => {
    const old = sourceStatuses({
      now,
      lastOrderSyncAt: new Date("2026-12-26T00:00:00Z"),
      costCoverage: 0,
      orderCostLineShare: 0,
      ga4LastDate: null,
    });
    expect(old.find((s) => s.key === "orders")!.state).toBe("stale");
    expect(old.find((s) => s.key === "current_cost")!.state).toBe("not_connected");
  });
});

describe("who may see each metric", () => {
  it("cost-revealing metrics need pricing, advertising needs marketing, contribution after ads needs both", async () => {
    const { METRICS, audienceAllows } = await import("./metrics");
    const productsOnly = { pricing: false, marketing: false };
    const marketingOnly = { pricing: false, marketing: true };
    const pricingOnly = { pricing: true, marketing: false };
    for (const key of [
      "gross_profit",
      "gross_margin",
      "contribution_before_ads",
      "break_even_roas",
      "break_even_acos",
    ] as const) {
      expect(audienceAllows(METRICS[key].audience, productsOnly)).toBe(false);
      expect(audienceAllows(METRICS[key].audience, marketingOnly)).toBe(false);
      expect(audienceAllows(METRICS[key].audience, pricingOnly)).toBe(true);
    }
    for (const key of ["ad_spend", "acos", "roas", "tacos"] as const) {
      expect(audienceAllows(METRICS[key].audience, productsOnly)).toBe(false);
      expect(audienceAllows(METRICS[key].audience, marketingOnly)).toBe(true);
    }
    for (const key of ["contribution_after_ads", "contribution_margin_after_ads"] as const) {
      expect(audienceAllows(METRICS[key].audience, marketingOnly)).toBe(false);
      expect(audienceAllows(METRICS[key].audience, pricingOnly)).toBe(false);
      expect(audienceAllows(METRICS[key].audience, { pricing: true, marketing: true })).toBe(true);
    }
    expect(audienceAllows(METRICS.gross_sales.audience, productsOnly)).toBe(true);
  });
});
