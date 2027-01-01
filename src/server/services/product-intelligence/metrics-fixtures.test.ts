/**
 * The calculation examples of the Marketing Intelligence brief (§6, December
 * 31, 2026), run through the shared metric library. Synthetic figures only:
 * none is LifeSupply's performance.
 */
import { describe, expect, it } from "vitest";

import {
  acos,
  actual,
  attributedContributionProxy,
  blendedSalesPerAdDollar,
  breakEvenAcos,
  breakEvenRoas,
  contributionAfterAdvertising,
  contributionAfterMarketing,
  contributionBeforeAdvertising,
  contributionMargin,
  estimate,
  grossMargin,
  grossProfit,
  marketingCostRatio,
  missing,
  netProductSales,
  notConnected,
  roas,
  sumInOneCurrency,
  sumOf,
  tacos,
  targetAcos,
  targetRoas,
  type Figure,
} from "./metrics";

const value = (f: Figure): number => {
  if (f.kind !== "value") throw new Error(`expected a value, got ${f.reason}: ${f.note}`);
  return f.value;
};
const close = (f: Figure, expected: number) => expect(value(f)).toBeCloseTo(expected, 6);

describe("example 1: spend $200, attributed $1,000, total $2,000", () => {
  const spend = actual(200);
  it("ROAS 5x, ACoS 20%, TACoS 10%, MER 10x", () => {
    close(roas(spend, actual(1000)), 5);
    close(acos(spend, actual(1000)), 0.2);
    close(tacos(spend, actual(2000)), 0.1);
    close(blendedSalesPerAdDollar(actual(2000), spend), 10);
  });
});

describe("example 2: the same $1,000 and $200 at 15%, 30% and 45% gross margin", () => {
  it("attributed gross profit less advertising is −$50, $100 and $250, and stays an estimate", () => {
    const results = [0.15, 0.3, 0.45].map((margin) =>
      attributedContributionProxy(actual(1000), actual(margin), actual(200)),
    );
    expect(results.map(value)).toEqual([-50, 100, 250]);
    for (const result of results) {
      expect(result.kind === "value" && result.basis).toBe("estimate");
      expect(result.kind === "value" && result.notes).toContain("Attributed, not incremental");
    }
  });
});

describe("example 3: $1,000 sales, $700 COGS, $50 direct costs, no shipping revenue", () => {
  const before = contributionBeforeAdvertising(actual(1000), actual(700), actual(50));
  const margin = contributionMargin(before, actual(1000));
  it("pre-ad contribution $250 (25%), break-even ROAS 4x and ACoS 25%, $50 left after $200", () => {
    close(before, 250);
    close(margin, 0.25);
    close(breakEvenRoas(margin), 4);
    close(breakEvenAcos(margin), 0.25);
    close(contributionAfterAdvertising(before, actual(200)), 50);
  });

  it("example 4: a 10% margin required after advertising gives target ACoS 15%, ROAS 6.67x", () => {
    const target = targetAcos(margin, actual(0.1));
    close(target, 0.15);
    close(targetRoas(target), 1 / 0.15);
    expect(value(targetRoas(target)).toFixed(2)).toBe("6.67");
  });
});

describe("example 5: $10,000 spend at a reported 5x, 7x and 8x", () => {
  it("is $50k, $70k and $80k attributed, and attributed is never added to sales", () => {
    for (const [multiple, attributed] of [
      [5, 50_000],
      [7, 70_000],
      [8, 80_000],
    ] as const) {
      close(roas(actual(10_000), actual(attributed)), multiple);
    }
    // Attributed revenue is the platform's claim; TACoS divides spend by the
    // business's own sales, not by it.
    close(tacos(actual(10_000), actual(200_000)), 0.05);
  });
});

describe("example 6: $100 for $300 and $900 for $4,500", () => {
  it("combine to ROAS 4.8x and ACoS 20.833%, not the 4x average of 3x and 5x", () => {
    const spend = sumOf([actual(100), actual(900)]);
    const attributed = sumOf([actual(300), actual(4500)]);
    close(roas(spend, attributed), 4.8);
    expect((value(acos(spend, attributed)) * 100).toFixed(3)).toBe("20.833");
  });
});

describe("example 7: partial, missing and edge cases say so", () => {
  it("partial cost coverage stays an estimate at the coverage of its inputs", () => {
    const profit = grossProfit(actual(1000), estimate(600, ["Current cost"], 0.35));
    expect(profit).toMatchObject({ kind: "value", basis: "estimate", coverage: 0.35 });
    expect(grossMargin(profit, actual(1000))).toMatchObject({ basis: "estimate", coverage: 0.35 });
  });

  it("a missing cost is never a zero cost", () => {
    expect(grossProfit(actual(1000), missing("No cost"))).toMatchObject({
      kind: "unavailable",
      reason: "missing",
    });
  });

  it("zero denominators are undefined, and a confirmed zero is a zero", () => {
    expect(roas(actual(0), actual(500))).toMatchObject({
      kind: "unavailable",
      reason: "undefined",
    });
    expect(acos(actual(200), actual(0))).toMatchObject({
      reason: "undefined",
      note: "No attributed sales",
    });
    expect(value(roas(actual(200), actual(0)))).toBe(0);
    expect(value(tacos(actual(0), actual(1000)))).toBe(0);
    expect(tacos(actual(200), actual(0))).toMatchObject({ reason: "undefined" });
  });

  it("refunds come off net sales; negative sales make no efficiency ratio", () => {
    close(netProductSales(actual(1000), actual(20), actual(80)), 900);
    expect(tacos(actual(50), actual(-10))).toMatchObject({ reason: "undefined" });
  });

  it("an advertising source not connected leaves every paid figure unavailable, not zero", () => {
    const spend = notConnected("No advertising source");
    expect(roas(spend, actual(1000))).toMatchObject({ reason: "not_connected" });
    expect(contributionAfterAdvertising(actual(250), spend)).toMatchObject({
      reason: "not_connected",
    });
  });

  it("CAD and USD are never added as one", () => {
    const mixed = sumInOneCurrency([
      { currency: "CAD", figure: actual(100) },
      { currency: "usd", figure: actual(100) },
    ]);
    expect(mixed.currency).toBeNull();
    expect(mixed.figure).toMatchObject({ kind: "unavailable", reason: "undefined" });
    const one = sumInOneCurrency([
      { currency: "CAD", figure: actual(100) },
      { currency: "cad", figure: actual(50) },
    ]);
    expect(one.currency).toBe("CAD");
    close(one.figure, 150);
  });
});

describe("contribution after all marketing, targets and the cost ratio", () => {
  it("deducts media and other marketing once each, and the ratio uses all-in cost", () => {
    close(contributionAfterMarketing(actual(250), actual(100), actual(30)), 120);
    close(marketingCostRatio(actual(130), actual(1000)), 0.13);
    expect(marketingCostRatio(actual(130), actual(0))).toMatchObject({ reason: "undefined" });
  });

  it("targets carry an estimated margin's basis and coverage, and an unknown margin through", () => {
    const target = targetAcos(estimate(0.25, ["Current cost"], 0.35), actual(0.1));
    expect(target).toMatchObject({ kind: "value", basis: "estimate", coverage: 0.35 });
    close(target, 0.15);
    expect(targetRoas(target)).toMatchObject({ basis: "estimate", coverage: 0.35 });
    expect(targetAcos(missing("No cost"), actual(0.1))).toMatchObject({ reason: "missing" });
    expect(targetRoas(missing("No cost"))).toMatchObject({ reason: "missing" });
  });

  it("margins are shares, and a negative required margin is refused", () => {
    expect(targetAcos(actual(25), actual(10))).toMatchObject({ reason: "undefined" });
    expect(targetAcos(actual(0.25), actual(-0.1))).toMatchObject({ reason: "undefined" });
    expect(sumInOneCurrency([]).figure).toMatchObject({ reason: "missing" });
  });

  it("a target ACoS needs a positive margin left after the requirement", () => {
    expect(targetAcos(actual(0.1), actual(0.1))).toMatchObject({ reason: "not_attainable" });
    expect(targetAcos(actual(-0.05), actual(0.1))).toMatchObject({ reason: "not_attainable" });
    expect(targetRoas(actual(0))).toMatchObject({ reason: "not_attainable" });
  });
});
