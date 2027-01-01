import { describe, expect, it } from "vitest";

import { cadMarket, describeStorePrice, storePriceContext } from "./store-price";

const RATE = { rate: 1.4434, rateDate: "2026-12-31", source: "Bank of Canada" };

const market = {
  currency: "CAD",
  low: 10,
  high: 20,
  median: 15,
  observations: [
    { price: 10, currency: "CAD" },
    { price: 14, currency: "CAD" },
    { price: 20, currency: "CAD" },
    { price: 90, currency: "EUR" },
  ],
};

describe("the store price against the market", () => {
  it("places the listed price, computes the margin and counts cheaper sellers", () => {
    const context = storePriceContext({
      storeName: "LifeSupply",
      price: 18,
      cost: 9,
      market,
      rate: RATE,
    });
    expect(context).toMatchObject({
      currency: "CAD",
      price: 18,
      cost: 9,
      margin: 0.5,
      position: "within",
      vsMedian: 0.2,
      cheaperSellers: 2,
      observedSellers: 3,
    });
    // The EUR price is left out and counted; nothing was converted.
    expect(context!.market.unconverted).toBe(1);
    expect(context!.market.conversion).toBeNull();
    expect(describeStorePrice(context!)).toBe(
      "within the researched range; 20% above the market median; 2 of 3 observed sellers ask less.",
    );
  });

  it("treats a zero cost as unknown and a missing price as no context", () => {
    expect(
      storePriceContext({ storeName: null, price: 12, cost: 0, market, rate: RATE })!.margin,
    ).toBeNull();
    expect(
      storePriceContext({ storeName: null, price: 0, cost: 5, market, rate: RATE }),
    ).toBeNull();
  });

  it("reports below and above the range", () => {
    expect(
      storePriceContext({ storeName: null, price: 8, cost: null, market, rate: RATE })!.position,
    ).toBe("below");
    expect(
      storePriceContext({ storeName: null, price: 25, cost: null, market, rate: RATE })!.position,
    ).toBe("above");
  });
});

describe("in CAD (owner decision, 2026-12-31)", () => {
  const usdMarket = {
    currency: "USD",
    low: 100,
    high: 200,
    median: 150,
    observations: [
      { price: 100, currency: "USD" },
      { price: 200, currency: "USD" },
    ],
  };

  it("converts a US-dollar market to CAD before comparing, and keeps the original", () => {
    const context = storePriceContext({
      storeName: null,
      price: 200,
      cost: 100,
      market: usdMarket,
      rate: RATE,
    })!;
    // 150 USD x 1.4434 = 216.51 CAD: a 200 CAD store price is below the median.
    expect(context.market).toMatchObject({ low: 144.34, high: 288.68, median: 216.51 });
    expect(context.market.original).toEqual({ currency: "USD", low: 100, high: 200, median: 150 });
    expect(context.market.conversion).toEqual(RATE);
    expect(context.position).toBe("within");
    expect(context.vsMedian).toBeCloseTo(200 / 216.51 - 1, 4);
    expect(context.cheaperSellers).toBe(1);
  });

  it("never compares a CAD store price with US-dollar prices as if they were the same", () => {
    // Before: a 200 store price against a 100-200 USD range read as "at the top of the range".
    const context = storePriceContext({
      storeName: null,
      price: 200,
      cost: null,
      market: usdMarket,
      rate: null,
    })!;
    expect(context).toMatchObject({ position: null, vsMedian: null, cheaperSellers: null });
    expect(context.market.unconverted).toBe(2);
    expect(describeStorePrice(context)).toMatch(/not converted to CAD/);
  });

  it("converts US-dollar observations in a CAD market too", () => {
    const mixed = cadMarket(
      {
        ...market,
        observations: [
          { price: 10, currency: "CAD" },
          { price: 10, currency: "USD" },
        ],
      },
      RATE,
    );
    expect(mixed.observations).toEqual([
      { cad: 10, original: null },
      { cad: 14.43, original: { amount: 10, currency: "USD" } },
    ]);
    expect(mixed.conversion).toEqual(RATE);
    expect(mixed.original).toBeNull();
  });
});
