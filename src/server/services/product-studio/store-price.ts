/**
 * The store's own listed price against the researched market range
 * (product owner, 2026-10-26). Pure, for the project page and the report.
 *
 * Price and cost come from the linked catalogue product as the products
 * list reads them: the primary variant's price, and its cost or the preferred
 * supplier's cost, where a zero cost means "not known", never "free".
 *
 * Everything is compared in Canadian dollars (owner decision, 2026-12-31).
 * The stores price in CAD; US-dollar market prices are converted with the
 * latest Bank of Canada rate on record, and the page shows the rate. A price
 * in another currency is left out of the comparison and counted.
 */
import { toCad, type UsdCadRate } from "@/server/services/fx/convert";

/**
 * The currency our stores price in. LifeSupply.ca and WellmartMedical.com are
 * Canadian; the U.S. store is not connected. Until stores record a currency,
 * every store price is taken as CAD, never as the research's currency.
 */
export const STORE_CURRENCY = "CAD";

export type MarketInput = {
  currency: string;
  low: number | null;
  high: number | null;
  median: number | null;
  observations: readonly { price: number; currency: string }[];
};

export type StorePriceInput = {
  storeName: string | null;
  price: number | null;
  cost: number | null;
  market: MarketInput;
  /** The latest USD/CAD rate on record, or null before the first. */
  rate: UsdCadRate | null;
};

export type CadMarket = {
  /** The researched range and median in CAD; null where not convertible. */
  low: number | null;
  high: number | null;
  median: number | null;
  /** The range as researched, when it was converted. */
  original: {
    currency: string;
    low: number | null;
    high: number | null;
    median: number | null;
  } | null;
  /** Observations in CAD, as many as could be brought in. */
  observations: { cad: number; original: { amount: number; currency: "USD" } | null }[];
  /** Observations in a currency that is not converted (EUR, GBP…), or USD with no rate. */
  unconverted: number;
  /** The rate used, when anything was converted. */
  conversion: UsdCadRate | null;
};

export type StorePriceContext = {
  storeName: string | null;
  currency: string;
  price: number;
  cost: number | null;
  /** Gross margin on the listed price, 0..1, when the cost is known. */
  margin: number | null;
  /** Where the listed price sits against the researched range. */
  position: "below" | "within" | "above" | null;
  /** Listed price relative to the market median, as a fraction (0.1 = 10% above). */
  vsMedian: number | null;
  /** How many observed sellers ask less than the store, in CAD. */
  cheaperSellers: number | null;
  observedSellers: number | null;
  /** The market in CAD, with the rate used. */
  market: CadMarket;
};

const positive = (value: number | null | undefined): number | null =>
  value != null && Number.isFinite(value) && value > 0 ? value : null;

/** The researched market in CAD (2026-12-31). Pure. */
export function cadMarket(market: MarketInput, rate: UsdCadRate | null): CadMarket {
  const convert = (value: number | null) => toCad(positive(value), market.currency, rate);
  const low = convert(market.low);
  const high = convert(market.high);
  const median = convert(market.median);
  const rangeConverted = [low, high, median].some((item) => item?.original != null);
  const observations: CadMarket["observations"] = [];
  let unconverted = 0;
  let anyObservationConverted = false;
  for (const item of market.observations) {
    const cad = toCad(positive(item.price), item.currency, rate);
    if (!cad) {
      unconverted += 1;
      continue;
    }
    if (cad.original) anyObservationConverted = true;
    observations.push(cad);
  }
  return {
    low: low?.cad ?? null,
    high: high?.cad ?? null,
    median: median?.cad ?? null,
    original: rangeConverted
      ? {
          currency: market.currency.toUpperCase(),
          low: market.low,
          high: market.high,
          median: market.median,
        }
      : null,
    observations,
    unconverted,
    conversion: rangeConverted || anyObservationConverted ? rate : null,
  };
}

export function storePriceContext(input: StorePriceInput): StorePriceContext | null {
  const price = positive(input.price);
  if (price == null) return null;
  const cost = positive(input.cost);
  const market = cadMarket(input.market, input.rate);
  const { low, high, median } = market;
  const observed = market.observations;
  return {
    storeName: input.storeName,
    currency: STORE_CURRENCY,
    price,
    cost,
    margin: cost != null ? (price - cost) / price : null,
    position:
      low != null && high != null
        ? price < low
          ? "below"
          : price > high
            ? "above"
            : "within"
        : null,
    vsMedian: median != null ? (price - median) / median : null,
    cheaperSellers: observed.length > 0 ? observed.filter((item) => item.cad < price).length : null,
    observedSellers: observed.length > 0 ? observed.length : null,
    market,
  };
}

/** One sentence a reader can act on, for the page and the report. */
export function describeStorePrice(context: StorePriceContext): string {
  const parts: string[] = [];
  if (context.position === "below") parts.push("below the researched range");
  if (context.position === "within") parts.push("within the researched range");
  if (context.position === "above") parts.push("above the researched range");
  if (context.vsMedian != null) {
    const pct = Math.round(Math.abs(context.vsMedian) * 100);
    parts.push(
      pct === 0
        ? "at the market median"
        : `${pct}% ${context.vsMedian > 0 ? "above" : "below"} the market median`,
    );
  }
  if (context.cheaperSellers != null && context.observedSellers != null) {
    parts.push(
      `${context.cheaperSellers} of ${context.observedSellers} observed seller${
        context.observedSellers === 1 ? "" : "s"
      } ask less`,
    );
  }
  if (parts.length === 0) {
    return context.market.unconverted > 0
      ? "Not comparable: the market prices are in a currency that is not converted to CAD."
      : "Not comparable: no market price to compare with.";
  }
  return parts.join("; ") + ".";
}
