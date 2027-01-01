/**
 * US-dollar prices in Canadian dollars (owner decision, 2026-12-31).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { parseUsdCadObservations } from "@/server/integrations/bank-of-canada/valet";
import {
  calculateRecommendation,
  type RuleSettings,
} from "@/server/services/pricing/recommendation";

import { conversionNote, convertibleToCad, formatRateDate, NO_RATE_NOTE, toCad } from "./convert";

const RATE = { rate: 1.4434, rateDate: "2026-12-31", source: "Bank of Canada" };

describe("converting to CAD", () => {
  it("leaves CAD as it is, converts USD with the rate and keeps the original", () => {
    expect(toCad(25, "CAD", RATE)).toEqual({ cad: 25, original: null });
    expect(toCad(100, "usd", RATE)).toEqual({
      cad: 144.34,
      original: { amount: 100, currency: "USD" },
    });
  });

  it("does not convert USD without a rate, nor any other currency", () => {
    expect(toCad(100, "USD", null)).toBeNull();
    expect(toCad(100, "EUR", RATE)).toBeNull();
    expect(toCad(null, "CAD", RATE)).toBeNull();
    expect(convertibleToCad("USD", null)).toBe(false);
    expect(convertibleToCad("CAD", null)).toBe(true);
  });

  it("names the rate, its source and its date in the small print", () => {
    expect(formatRateDate("2026-12-31")).toBe("Dec 31, 2026");
    expect(conversionNote(RATE)).toBe(
      "Converted at 1 USD = 1.4434 CAD (Bank of Canada, Dec 31, 2026).",
    );
    expect(NO_RATE_NOTE).toMatch(/not converted/);
  });
});

describe("the Bank of Canada's answer", () => {
  it("reads the daily observations and refuses anything implausible", () => {
    expect(
      parseUsdCadObservations({
        observations: [
          { d: "2026-12-31", FXUSDCAD: { v: "1.4434" } },
          { d: "2026-12-30", FXUSDCAD: { v: "1.4426" } },
          { d: "bad", FXUSDCAD: { v: "1.44" } },
          { d: "2026-12-29", FXUSDCAD: { v: "14.39" } },
          { d: "2026-12-28" },
        ],
      }),
    ).toEqual([
      { date: "2026-12-31", rate: 1.4434 },
      { date: "2026-12-30", rate: 1.4426 },
    ]);
    expect(parseUsdCadObservations(null)).toEqual([]);
  });
});

describe("pricing recommendations", () => {
  const rule: RuleSettings = {
    minCostMultiplier: 1.4,
    undercutAmount: 0.01,
    maxIncreasePct: 10,
    maxDecreasePct: 20,
    minConfidence: 0.85,
    evidenceFreshnessHours: 48,
  };
  const now = new Date("2027-01-02T12:00:00Z");
  const item = {
    id: "i1",
    sku: "S1",
    status: "pending",
    blockedReason: null,
    costPrice: 50,
    floorPrice: 70,
    currentRegularPrice: 150,
    currentSalePrice: null,
    currentEffectivePrice: 150,
  };
  const usd = {
    id: "o1",
    competitorId: "c1",
    status: "valid",
    observedEffectivePrice: 100,
    currency: "USD",
    matchConfidence: 0.95,
    checkedAt: new Date("2027-01-02T10:00:00Z"),
  };

  it("converts a US-dollar competitor price to CAD and names the rate", () => {
    const result = calculateRecommendation({
      item,
      observations: [usd],
      rule,
      runStatus: "draft",
      now,
      usdCadRate: RATE,
    });
    expect(result.lowestCompetitorPrice).toBe(144.34);
    expect(result.reason).toContain("US$100.00 shown in CAD.");
    expect(result.reason).toContain("1 USD = 1.4434 CAD");
  });

  it("with no rate, the US-dollar price is not treated as CAD", () => {
    const cad = { ...usd, id: "o2", currency: "CAD", observedEffectivePrice: 140 };
    const result = calculateRecommendation({
      item,
      observations: [usd, cad],
      rule,
      runStatus: "draft",
      now,
      usdCadRate: null,
    });
    // Two currencies and no rate: refused for a person, as before.
    expect(result.recommendedSalePrice).toBeNull();
    expect(result.reason).toMatch(/more than one currency/);
  });
});

describe("where the rate is applied", () => {
  const read = (file: string) => readFileSync(join(__dirname, "../../..", file), "utf8");

  it("Product Intelligence converts US-dollar asking prices in its market median", () => {
    const pi = read("server/services/product-intelligence/index.ts");
    expect(pi).toContain(
      "ORDER BY CASE WHEN upper(o.currency) = 'USD' THEN o.price * ${usdRate}::numeric",
    );
    expect(pi).toContain(
      "(upper(o.currency) = 'CAD' OR (${usdRate}::numeric > 0 AND upper(o.currency) = 'USD'))",
    );
  });

  it("research records each price in its own currency and never converts", () => {
    expect(read("server/services/product-studio/prompts.ts")).toContain(
      "never convert a price between currencies yourself",
    );
  });

  it("the worker reads the rate each weekday", () => {
    expect(read("server/inngest/functions/fx/usd-cad-rates.ts")).toContain('cron: "30 22 * * 1-5"');
    expect(read("worker.ts")).toContain("usdCadRates,");
  });
});
