import { describe, expect, it } from "vitest";

import { actual, missing } from "@/server/services/product-intelligence/metrics";

import { budgetFigures, budgetForPeriod, type BudgetRow } from "./budget";
import { validateTargetInput } from "./targets-admin";

const row = (over: Partial<BudgetRow>): BudgetRow => ({
  scope: "store",
  scopeRef: null,
  value: 3100,
  currency: "CAD",
  periodStart: new Date("2026-12-01T00:00:00Z"),
  periodEnd: new Date("2026-12-31T00:00:00Z"),
  ...over,
});
const store = { scope: "store" as const, scopeRef: null, currency: "CAD" };

describe("budgetForPeriod", () => {
  it("counts a budget pro rata by day over the period", () => {
    // A 31-day budget of 3,100 is 100 a day.
    expect(budgetForPeriod([row({})], store, "2026-12-01", "2026-12-10")).toEqual({
      amount: 1000,
      daysCovered: 10,
      periodDays: 10,
    });
  });

  it("adds consecutive budgets and reports the days none covers", () => {
    const january = row({
      value: 6200,
      periodStart: new Date("2027-01-01T00:00:00Z"),
      periodEnd: new Date("2027-01-31T00:00:00Z"),
    });
    expect(budgetForPeriod([row({}), january], store, "2026-12-30", "2027-01-02")).toEqual({
      amount: 200 + 400,
      daysCovered: 4,
      periodDays: 4,
    });
    expect(budgetForPeriod([row({})], store, "2026-12-30", "2027-01-02").daysCovered).toBe(2);
  });

  it("only the same scope, platform and currency count", () => {
    const rows = [row({ currency: "USD" }), row({ scope: "channel", scopeRef: "google_ads" })];
    expect(budgetForPeriod(rows, store, "2026-12-01", "2026-12-31").daysCovered).toBe(0);
    expect(
      budgetForPeriod(
        rows,
        { scope: "channel", scopeRef: "google_ads", currency: "CAD" },
        "2026-12-01",
        "2026-12-31",
      ).amount,
    ).toBe(3100);
  });
});

describe("budgetFigures", () => {
  const whole = { amount: 1000, daysCovered: 10, periodDays: 10 };

  it("spend as a share of the budget for the same days", () => {
    const { budget, used } = budgetFigures(whole, actual(750));
    expect(budget).toMatchObject({ kind: "value", value: 1000, basis: "estimate" });
    expect(used).toMatchObject({ kind: "value", value: 0.75 });
  });

  it("no budget, part of the period, or partial spend is withheld, never a zero", () => {
    expect(
      budgetFigures({ amount: 0, daysCovered: 0, periodDays: 10 }, actual(5)).used,
    ).toMatchObject({
      kind: "unavailable",
      reason: "not_connected",
    });
    expect(
      budgetFigures({ amount: 500, daysCovered: 5, periodDays: 10 }, actual(5)).used,
    ).toMatchObject({
      kind: "unavailable",
      note: expect.stringMatching(/5 of the period's 10 days/),
    });
    expect(budgetFigures(whole, actual(500, [], 0.5)).used).toMatchObject({ kind: "unavailable" });
    expect(budgetFigures(whole, missing("No imported spend")).used).toMatchObject({
      kind: "unavailable",
    });
  });
});

describe("a media budget on the targets page", () => {
  const input = {
    storeId: "s1",
    scope: "store",
    scopeRef: null,
    metric: "media_budget",
    value: "12,000",
    currency: "cad",
    periodStart: "2027-01-01",
    periodEnd: "2027-01-31",
    comment: null,
  };

  it("is an amount in a currency for the store or a platform", () => {
    expect(validateTargetInput(input)).toMatchObject({ value: 12000, currency: "CAD" });
    expect(() => validateTargetInput({ ...input, currency: null })).toThrow(/needs its currency/);
    expect(() => validateTargetInput({ ...input, scope: "campaign", scopeRef: "c1" })).toThrow(
      /whole store or one platform/,
    );
  });
});
