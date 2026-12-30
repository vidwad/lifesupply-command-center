/**
 * What each kind of reader may see on Product Intelligence (PI-01, review S4):
 * tested on what the access functions return, not on the page's text.
 */
import { describe, expect, it } from "vitest";

import {
  resolveView,
  visibleEconomics,
  visibleMetricKeys,
  visibleSources,
  visibleViews,
  type Reader,
} from "./access";
import { sourceStatuses, storeEconomics, type StoreFacts } from "./economics";
import { METRICS } from "./metrics";

const PRODUCTS: Reader = { pricing: false, marketing: false };
const MARKETING: Reader = { pricing: false, marketing: true };
const PRICING: Reader = { pricing: true, marketing: false };
const BOTH: Reader = { pricing: true, marketing: true };

const facts: StoreFacts = {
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
  linesWithOrderCost: 0,
};
const ADS = {
  spend: 1_000,
  attributedSales: 8_000,
  clicks: 2_000,
  impressions: 1e5,
  purchases: 40,
};

const COST_KEYS = new Set([
  "gross_profit",
  "gross_margin",
  "contribution_before_ads",
  "break_even_roas",
  "break_even_acos",
  "contribution_after_ads",
  "contribution_margin_after_ads",
  "incremental_roi",
]);
const AD_KEYS = new Set([
  "ad_spend",
  "attributed_sales",
  "acos",
  "roas",
  "tacos",
  "blended",
  "ctr",
  "cpc",
  "paid_conversion",
  "cost_per_purchase",
  "new_customer_cac",
  "contribution_after_ads",
  "contribution_margin_after_ads",
  "incremental_roi",
]);

describe("views", () => {
  it("a reader without pricing.view never gets the profitability or costs view", () => {
    for (const reader of [PRODUCTS, MARKETING]) {
      expect(visibleViews(reader).map((v) => v.key)).toEqual(["products", "categories"]);
      expect(resolveView("profitability", reader)).toBe("products");
      expect(resolveView("costs", reader)).toBe("products");
      expect(resolveView("categories", reader)).toBe("categories");
    }
  });

  it("a pricing reader gets every view, and an unknown one falls back to products", () => {
    expect(visibleViews(PRICING).map((v) => v.key)).toEqual([
      "products",
      "profitability",
      "categories",
      "costs",
    ]);
    expect(resolveView("profitability", PRICING)).toBe("profitability");
    expect(resolveView("bogus", PRICING)).toBe("products");
    expect(resolveView(undefined, BOTH)).toBe("products");
  });
});

describe("economics tiles", () => {
  // With advertising supplied, so every figure has a value to leak.
  const economics = storeEconomics(facts, ADS);
  const keys = (reader: Reader) => {
    const v = visibleEconomics(economics, reader);
    return [...v.commercial, ...v.advertising].map((t) => t.key);
  };

  it("a products-only reader sees net sales and nothing about cost or advertising", () => {
    expect(keys(PRODUCTS)).toEqual(["net_sales"]);
  });

  it("a marketing reader sees advertising but no cost, contribution or break-even", () => {
    const k = keys(MARKETING);
    expect(k.some((key) => COST_KEYS.has(key))).toBe(false);
    expect(k).toEqual(expect.arrayContaining(["ad_spend", "acos", "roas", "tacos"]));
  });

  it("a pricing reader sees cost figures but no advertising", () => {
    const k = keys(PRICING);
    expect(k.some((key) => AD_KEYS.has(key))).toBe(false);
    expect(k).toEqual(["net_sales", "contribution_before_ads", "break_even_roas"]);
  });

  it("contribution after advertising needs both", () => {
    expect(keys(BOTH)).toEqual(
      expect.arrayContaining(["contribution_after_ads", "contribution_margin_after_ads"]),
    );
    expect(keys(MARKETING)).not.toContain("contribution_after_ads");
    expect(keys(PRICING)).not.toContain("contribution_after_ads");
  });

  it("while no advertising source exists, one line says so for readers who may see it", () => {
    const none = storeEconomics(facts);
    expect(visibleEconomics(none, MARKETING).advertisingWaitingOn).toMatch(
      /No advertising platform/,
    );
    expect(visibleEconomics(none, PRODUCTS).advertisingWaitingOn).toBeNull();
    expect(visibleEconomics(economics, MARKETING).advertisingWaitingOn).toBeNull();
  });
});

describe("definitions and sources", () => {
  it("metric definitions follow the same audiences", () => {
    expect(visibleMetricKeys(PRODUCTS)).toEqual(["gross_sales", "net_sales"]);
    expect(visibleMetricKeys(MARKETING).some((k) => COST_KEYS.has(k))).toBe(false);
    expect(visibleMetricKeys(PRICING).some((k) => AD_KEYS.has(k))).toBe(false);
    expect(visibleMetricKeys(BOTH)).toHaveLength(Object.keys(METRICS).length);
  });

  it("cost sources are listed only for pricing readers", () => {
    const sources = sourceStatuses({
      now: new Date("2026-12-30T12:00:00Z"),
      lastOrderSyncAt: new Date("2026-12-30T08:00:00Z"),
      costCoverage: 0.35,
      orderCostLineShare: 0.001,
      ga4LastDate: null,
    });
    const costKeys = ["current_cost", "historical_cost", "direct_costs"];
    for (const reader of [PRODUCTS, MARKETING]) {
      expect(visibleSources(sources, reader).some((s) => costKeys.includes(s.key))).toBe(false);
    }
    expect(visibleSources(sources, PRICING).map((s) => s.key)).toEqual(
      expect.arrayContaining(costKeys),
    );
  });
});
