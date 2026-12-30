/**
 * Product Intelligence, phase 1 (product owner, 2026-12-30).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  classifyProduct,
  coreThresholdOf,
  parsePeriod,
  storeCostOf,
  summarize,
  unitCostOf,
  type ProductFacts,
  type SalesFigures,
} from "./classify";

const facts = (over: Partial<ProductFacts> = {}): ProductFacts => ({
  productId: "p",
  name: "Nitrile gloves",
  sku: "NGL-1",
  categoryName: "Gloves",
  removed: false,
  imageCount: 4,
  descriptionLength: 900,
  price: 20,
  storeCost: null,
  sheetCost: 10,
  sheetRawCost: 10,
  previousSheetCost: null,
  sheetApproved: true,
  studioPublished: true,
  studioProjectId: null,
  studioStatus: null,
  marketMedian: null,
  marketObservations: 0,
  supplierTag: "BBM01",
  ...over,
});
const sales = (over: Partial<SalesFigures> = {}): SalesFigures => ({
  revenue: 1000,
  units: 50,
  priorRevenue: 1000,
  priorUnits: 50,
  yearRevenue: 4000,
  yearUnits: 200,
  customers: 30,
  repeatCustomers: 2,
  yearCustomers: 40,
  lastSoldAt: new Date(),
  ...over,
});
const classify = (f = facts(), s = sales(), coreThreshold = 0) =>
  classifyProduct({ facts: f, sales: s, coreThreshold, targetMargin: 0.3 });

describe("cost", () => {
  it("prefers the store's cost, then the supplier sheet, and is never zero when unknown", () => {
    expect(unitCostOf({ storeCost: 8, sheetCost: 10 })).toEqual({
      unitCost: 8,
      costSource: "store",
    });
    expect(unitCostOf({ storeCost: null, sheetCost: 10 })).toEqual({
      unitCost: 10,
      costSource: "supplier_sheet",
    });
    expect(unitCostOf({ storeCost: 0, sheetCost: 0 })).toEqual({
      unitCost: null,
      costSource: "unknown",
    });
  });

  it("the store's cost needs every priced variant costed, all at one cost (PI-01)", () => {
    const v = { pricedVariants: 2, costedVariants: 2, minCost: 5, maxCost: 5 };
    expect(storeCostOf(v)).toBe(5);
    // A unit and a case at different costs have no one unit cost: no average.
    expect(storeCostOf({ ...v, maxCost: 40 })).toBeNull();
    expect(storeCostOf({ ...v, costedVariants: 1 })).toBeNull();
    expect(storeCostOf({ ...v, pricedVariants: 0, costedVariants: 0 })).toBeNull();
    expect(storeCostOf({ ...v, minCost: null, maxCost: null })).toBeNull();
  });

  it("an unknown cost gives no margin and no gross profit, and is classified as such", () => {
    const row = classify(facts({ sheetCost: null }));
    expect(row.margin).toBeNull();
    expect(row.grossProfit).toBeNull();
    expect(row.classifications).toContain("cost_unknown");
  });

  it("margin from a known cost: revenue less units at cost", () => {
    const row = classify();
    expect(row.grossProfit).toBe(500);
    expect(row.margin).toBe(0.5);
  });
});

describe("classifications", () => {
  it("growth: up 20% with 5 units and margin at target", () => {
    expect(
      classify(facts(), sales({ revenue: 1300, priorRevenue: 1000 })).classifications,
    ).toContain("growth");
    expect(
      classify(facts(), sales({ revenue: 1300, priorRevenue: 1000, units: 4 })).classifications,
    ).not.toContain("growth");
    // Below target margin: not a growth opportunity, a margin risk.
    const thin = classify(
      facts({ sheetCost: 18 }),
      sales({ revenue: 1300, priorRevenue: 1000, units: 65 }),
    );
    expect(thin.classifications).not.toContain("growth");
    expect(thin.classifications).toContain("margin_risk");
  });

  it("declining, emerging, lapsed and core", () => {
    expect(
      classify(facts(), sales({ revenue: 600, priorRevenue: 1000 })).classifications,
    ).toContain("declining");
    expect(
      classify(facts(), sales({ revenue: 100, priorRevenue: 150, units: 5 })).classifications,
    ).not.toContain("declining");
    expect(
      classify(facts(), sales({ priorRevenue: 0, priorUnits: 0, units: 3, revenue: 60 }))
        .classifications,
    ).toContain("emerging");
    expect(classify(facts(), sales({ revenue: 0, units: 0 })).classifications).toEqual(["lapsed"]);
    expect(classify(facts(), sales(), 900).classifications).toContain("core");
    expect(
      classify(facts(), sales({ revenue: 600, priorRevenue: 1000 }), 500).classifications,
    ).not.toContain("core");
  });

  it("a heavy-item fee is not a cost rise: the rise compares cost before the fee", () => {
    const row = classify(facts({ sheetCost: 12, sheetRawCost: 10, previousSheetCost: 10 }));
    expect(row.costRise).toBe(0);
    expect(row.classifications).not.toContain("margin_risk");
    expect(row.unitCost).toBe(12);
  });

  it("a cost from a draft sheet is marked so", () => {
    expect(classify(facts({ sheetApproved: false })).costFromDraft).toBe(true);
    expect(classify(facts({ storeCost: 8, sheetApproved: false })).costFromDraft).toBe(false);
  });

  it("a supplier cost rise of 5% is a margin risk even at a good margin", () => {
    expect(
      classify(facts({ sheetCost: 10.5, sheetRawCost: 10.5, previousSheetCost: 10 }))
        .classifications,
    ).toContain("margin_risk");
    expect(
      classify(facts({ sheetCost: 10.4, sheetRawCost: 10.4, previousSheetCost: 10 }))
        .classifications,
    ).not.toContain("margin_risk");
  });

  it("listing gap: sold, thin listing, nothing from Studio", () => {
    expect(classify(facts({ imageCount: 1, studioPublished: false })).classifications).toContain(
      "listing_gap",
    );
    expect(classify(facts({ imageCount: 1, studioPublished: true })).classifications).not.toContain(
      "listing_gap",
    );
    expect(
      classify(facts({ descriptionLength: 120, studioPublished: false })).classifications,
    ).toContain("listing_gap");
  });

  it("several at once, most pressing first, and its action", () => {
    const row = classify(
      facts({ sheetCost: 18, imageCount: 0, studioPublished: false }),
      sales({ revenue: 500, priorRevenue: 1000, units: 25 }),
    );
    expect(row.classifications.slice(0, 3)).toEqual(["margin_risk", "declining", "listing_gap"]);
    expect(row.action).toBe("Review the price or the supplier");
  });
});

describe("phase 2: market price and repeat purchase", () => {
  it("above market: 25% over the median of at least 3 CAD sellers", () => {
    const row = classify(facts({ price: 30, marketMedian: 20, marketObservations: 3 }));
    expect(row.priceVsMarket).toBe(0.5);
    expect(row.classifications).toContain("above_market");
    expect(
      classify(facts({ price: 30, marketMedian: 20, marketObservations: 2 })).priceVsMarket,
    ).toBeNull();
    expect(
      classify(facts({ price: 24, marketMedian: 20, marketObservations: 5 })).classifications,
    ).not.toContain("above_market");
  });

  it("room to raise: 25% under the median, only with a margin at target", () => {
    expect(
      classify(facts({ price: 14, marketMedian: 20, marketObservations: 4 })).classifications,
    ).toContain("room_to_raise");
    // Thin margin: not room to raise.
    expect(
      classify(
        facts({
          price: 14,
          marketMedian: 20,
          marketObservations: 4,
          sheetCost: 18,
          sheetRawCost: 18,
        }),
      ).classifications,
    ).not.toContain("room_to_raise");
  });

  it("repeat purchase: 3 buyers in two or more orders, a quarter of buyers", () => {
    expect(
      classify(facts(), sales({ repeatCustomers: 3, yearCustomers: 10 })).classifications,
    ).toContain("repeat_purchase");
    expect(
      classify(facts(), sales({ repeatCustomers: 3, yearCustomers: 20 })).classifications,
    ).not.toContain("repeat_purchase");
    expect(
      classify(facts(), sales({ repeatCustomers: 2, yearCustomers: 4 })).classifications,
    ).not.toContain("repeat_purchase");
  });

  it("carries the Studio project, the supplier marker and the price", () => {
    const row = classify(facts({ studioProjectId: "sp1", studioStatus: "approved" }));
    expect(row).toMatchObject({
      studioProjectId: "sp1",
      studioStatus: "approved",
      supplierTag: "BBM01",
      price: 20,
    });
  });
});

describe("summary", () => {
  it("margin covers only revenue with a known cost, and says how much that is", () => {
    const rows = [classify(), classify(facts({ productId: "q", sheetCost: null }))];
    const summary = summarize(rows);
    expect(summary.revenue).toBe(2000);
    expect(summary.costedRevenue).toBe(1000);
    expect(summary.margin).toBe(0.5);
    expect(summary.costCoverage).toEqual({ store: 0, supplier_sheet: 0.5, unknown: 0.5 });
    expect(summary.counts.cost_unknown).toBe(1);
    expect(summary.needingAttention).toBe(1);
  });

  it("the core threshold is the top 10% of sellers' revenue", () => {
    expect(coreThresholdOf([100, 90, 80, 70, 60, 50, 40, 30, 20, 10, 0])).toBe(100);
    expect(coreThresholdOf(Array.from({ length: 20 }, (_, i) => 20 - i))).toBe(19);
    expect(coreThresholdOf([])).toBe(0);
  });

  it("an unknown period falls back to 90 days", () => {
    expect(parsePeriod("bogus").days).toBe(90);
    expect(parsePeriod("365d").days).toBe(365);
  });
});

describe("boundaries", () => {
  it("reads only, counts sales through the shared sale rule, and calls no store or model", () => {
    const source = readFileSync(join(__dirname, "index.ts"), "utf8");
    expect(source).not.toMatch(/\.(create|update|upsert|delete|deleteMany|updateMany)\(/);
    expect(source).not.toMatch(/integrations\/|getOpenAiClient|fetch\(/);
    expect(source).toContain("NON_SALE_ORDER_STATUSES");
    expect(source).toContain("NON_SALE_PAYMENT_STATUSES");
    expect(source).toContain(`o."deletedAt" IS NULL`);
    expect(source).toContain(`<> 'seed'`);
    expect(source).not.toMatch(/\$executeRaw/);
    // Sheet lines a price was proposed from; approved before draft; a single parameter for ids.
    expect(source).toContain(`i.status::text NOT IN ('blocked', 'excluded')`);
    expect(source).toContain(`i.kind::text = 'price_update'`);
    expect(source).toContain(`(status = 'approved') DESC`);
    expect(source).toContain("= ANY(${ids}::text[])");
    // Market prices only in the stores' currency.
    expect(source).toContain(`upper(o.currency) = 'CAD'`);
    // No average of variant costs (PI-01).
    expect(source).not.toMatch(/avg\(pv\."costPrice"\)/);
    expect(source).toContain("storeCostOf(");
  });

  it("the metric contract and economics are pure: no database, store, model or React", () => {
    for (const file of ["metrics.ts", "economics.ts"]) {
      const source = readFileSync(join(__dirname, file), "utf8");
      expect(source).not.toMatch(
        /@\/server\/db|prisma|integrations\/|getOpenAiClient|fetch\(|from "react"/,
      );
    }
  });
});

describe("page permissions (PI-01)", () => {
  const page = readFileSync(
    join(__dirname, "../../../app/(dashboard)/products/intelligence/page.tsx"),
    "utf8",
  );

  it("profitability and costs views need pricing.view, and fall back to products", () => {
    expect(page).toContain(`const PRICING_VIEWS: ViewKey[] = ["profitability", "costs"]`);
    expect(page).toContain(
      `PRICING_VIEWS.includes(requestedView) && !maySeeCost ? "products" : requestedView`,
    );
    expect(page).toContain("maySeeCost || !PRICING_VIEWS.includes(v.key)");
  });

  it("advertising figures need marketing.view, and every economics tile passes the audience check", () => {
    expect(page).toContain("userHasPermission(user, PERMISSIONS.MARKETING_VIEW)");
    expect(page).toContain("audienceAllows(METRICS[item.key].audience, reader)");
    expect(page).toContain("audienceAllows(METRICS[key].audience, reader)");
  });

  it("cost sources are listed only for pricing readers", () => {
    expect(page).toContain(
      `const COST_SOURCES = ["current_cost", "historical_cost", "direct_costs"]`,
    );
    expect(page).toContain("maySeeCost || !COST_SOURCES.includes(s.key)");
  });

  it("no advertising figure is written in the page: formulas live in the metric contract", () => {
    expect(page).not.toMatch(/attributedSales\s*\/|\/\s*attributedSales|spend\s*\//);
  });
});
