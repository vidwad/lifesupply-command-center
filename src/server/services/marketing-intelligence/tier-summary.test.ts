import { describe, expect, it } from "vitest";

import type { ItemPerformance } from "./items";
import type { TargetRow } from "./targets";
import { validateTargetInput } from "./targets-admin";
import { tierSummary } from "./tier-summary";

const item = (over: Partial<ItemPerformance> & { tier?: "A" | "B" | null }): ItemPerformance => {
  const { tier = "A", ...rest } = over;
  return {
    platform: "google_ads",
    currency: "CAD",
    itemId: "i",
    spend: 100,
    impressions: 1000,
    clicks: 50,
    conversions: 6,
    conversionValue: 400,
    days: 10,
    daysWithValue: 10,
    match: { kind: "matched", method: "sku", productId: "p" },
    product: { id: "p", name: "n", sku: null, tier, removed: false },
    ...rest,
  };
};
const target = (tier: string, metric: string, value: number): TargetRow => ({
  scope: "tier",
  scopeRef: tier,
  metric,
  value,
  currency: null,
  version: 1,
  createdAt: new Date("2027-01-01"),
});

describe("tierSummary", () => {
  it("groups matched items by approved tier and currency, judged against the tier's target", () => {
    const rows = tierSummary(
      [
        item({ itemId: "a1" }),
        item({ itemId: "a2", spend: 100, conversionValue: 400 }),
        item({ itemId: "b1", tier: "B", conversions: 12, conversionValue: 150 }),
        item({ itemId: "n1", tier: null }),
        item({ itemId: "usd", currency: "USD" }),
      ],
      [target("A", "roas", 3), target("B", "roas", 3), target("B", "break_even_roas", 2)],
    );
    const a = rows.find((r) => r.tier === "A" && r.currency === "CAD")!;
    // 800 on 200, 12 conversions: 4.00x against 3x is 33% above target.
    expect(a).toMatchObject({ items: 2, spend: 200, roas: 4, verdict: "above_target" });
    expect(rows.find((r) => r.tier === "B")).toMatchObject({
      roas: 1.5,
      verdict: "below_break_even",
    });
    expect(rows.find((r) => r.tier === null)).toMatchObject({ verdict: "insufficient_data" });
    expect(rows.find((r) => r.currency === "USD")).toMatchObject({ tier: "A", items: 1 });
    expect(rows.map((r) => r.tier)).toEqual(["A", "A", "B", null]);
  });

  it("leaves out items not confirmed to a product, and withholds ROAS over partial days", () => {
    const rows = tierSummary(
      [
        item({ itemId: "s", match: { kind: "suggested", method: "product_id", productId: "p" } }),
        item({ itemId: "d", match: { kind: "dismissed" } }),
        item({ itemId: "x", daysWithValue: 4, conversions: 20 }),
      ],
      [target("A", "roas", 3)],
    );
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ items: 1, roas: null, verdict: "roas_unknown" });
  });

  it("no target for the tier says so; a thin tier is insufficient data", () => {
    expect(tierSummary([item({ conversions: 20 })], [])[0]!.verdict).toBe("no_target");
    expect(tierSummary([item({ conversions: 3 })], [target("A", "roas", 3)])[0]!.verdict).toBe(
      "insufficient_data",
    );
  });
});

describe("tier targets", () => {
  const input = {
    storeId: "s1",
    scope: "tier",
    scopeRef: "A",
    metric: "roas",
    value: "4",
    currency: null,
    periodStart: "2027-01-01",
    periodEnd: "2027-12-31",
    comment: null,
  };
  it("take a tier A to E and a ROAS, never an amount", () => {
    expect(validateTargetInput(input)).toMatchObject({ scope: "tier", scopeRef: "A", value: 4 });
    expect(validateTargetInput({ ...input, metric: "break_even_roas" }).metric).toBe(
      "break_even_roas",
    );
    expect(() => validateTargetInput({ ...input, scopeRef: "F" })).toThrow(/tier, A to E/);
    expect(() => validateTargetInput({ ...input, metric: "cpa", currency: "CAD" })).toThrow(
      /target ROAS or a break-even ROAS/,
    );
    expect(() =>
      validateTargetInput({ ...input, metric: "media_budget", currency: "CAD" }),
    ).toThrow(/target ROAS or a break-even ROAS/);
  });
});
