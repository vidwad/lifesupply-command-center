/**
 * Market (competitor) asking prices in Product Studio need `pricing.view`
 * (owner decision, 2026-12-30), as the store's cost and margin already do
 * (2026-12-29, docs/06 "Cost and margin visibility").
 *
 * Market figures are the researched range and median, its basis, each
 * observed seller's price and notes, and where the store's own price sits
 * against them. The store's own listed price is public on the storefront and
 * stays visible. Free text the research wrote (warnings, source notes) is
 * withheld from other readers only when it names an amount, so the review
 * notes about identity and evidence still reach them. Pure: the page and the
 * PDF route decide who may see what.
 */

import type { ProductStudioReport, ProjectReport } from "./report";
import type { CadMarket, StorePriceContext } from "./store-price";

/**
 * Text that names an amount of money, or where a price sits against the
 * market. It errs towards withholding: a withheld warning is counted for the
 * reader, a leaked price is not recoverable. A bare count ("pack of 12",
 * "Model 300", "2 x 10 mL") is not a price.
 */
const PRICE_PATTERNS: readonly RegExp[] = [
  // A currency sign before or after a number: "$12", "C$12.50", "59,99 $", "9 €".
  /[$€£]\s?\d/,
  /\d\s?[$€£]/,
  // A currency code or word beside a number: "12 CAD", "CDN 12", "40 dollars".
  /\b\d[\d,.]*\s?(?:CAD|CDN|USD|EUR|GBP|dollars?|cents?|euros?|bucks)\b/i,
  /\b(?:CAD|CDN|USD|EUR|GBP)\s?\d/i,
  // A currency word on its own: "twenty dollars".
  /\b(?:dollars?|euros?|bucks)\b/i,
  // A number with two decimals, as prices are written: "45.99", "(95.00)".
  /\b\d+[.,]\d{2}\b(?!\s?%)/,
  // A price word shortly before a number: "priced at 45", "median of 42", "range from 40".
  /\b(?:price[ds]?|pricing|asks?|asking|costs?|median|msrp|rrp|srp|range|cheapest|lowest|highest|outlier)\b\D{0,15}\d/i,
  // Where a price sits against others: "30% above the median".
  /\d\s?%\s+(?:above|below|over|under|more|less|cheaper|higher|lower)\b/i,
];

export function mentionsPrice(text: string | null | undefined): boolean {
  return typeof text === "string" && PRICE_PATTERNS.some((pattern) => pattern.test(text));
}

/** The research warnings a reader may see, and how many were withheld. */
export function warningsForReader(
  warnings: readonly string[],
  maySeeMarket: boolean,
): { shown: string[]; withheld: number } {
  if (maySeeMarket) return { shown: [...warnings], withheld: 0 };
  const shown = warnings.filter((warning) => !mentionsPrice(warning));
  return { shown, withheld: warnings.length - shown.length };
}

/** A free-text note, or null when it names an amount and the reader may not see market prices. */
export function noteForReader(
  note: string | null | undefined,
  maySeeMarket: boolean,
): string | null {
  if (!note) return null;
  return maySeeMarket || !mentionsPrice(note) ? note : null;
}

/** A market with nothing in it, for a reader without pricing access. */
export const EMPTY_CAD_MARKET: CadMarket = {
  low: null,
  high: null,
  median: null,
  original: null,
  observations: [],
  unconverted: 0,
  conversion: null,
};

/** The store's own listed price, without its cost, margin or market position. */
export function storePriceWithoutPricing(context: StorePriceContext): StorePriceContext {
  return {
    ...context,
    cost: null,
    margin: null,
    position: null,
    vsMedian: null,
    cheaperSellers: null,
    observedSellers: null,
    // The market in CAD is market pricing too (2026-12-31).
    market: EMPTY_CAD_MARKET,
  };
}

/** One project's report without market figures, cost or margin. */
export function projectWithoutPricing(project: ProjectReport): ProjectReport {
  const { shown, withheld } = warningsForReader(project.warnings, false);
  return {
    ...project,
    market: {
      ...project.market,
      low: null,
      high: null,
      median: null,
      basis: null,
      observationCount: 0,
      observations: [],
      cad: EMPTY_CAD_MARKET,
      conversionNote: null,
      store: project.market.store ? storePriceWithoutPricing(project.market.store) : null,
    },
    // Retailer page titles can carry the price ("… – $29.99 | Store").
    sources: project.sources.map((source) => ({
      ...source,
      title: noteForReader(source.title, false),
    })),
    warnings:
      withheld > 0
        ? [
            ...shown,
            `${withheld} warning${withheld === 1 ? " names" : "s name"} a price and ${
              withheld === 1 ? "is" : "are"
            } shown to people with pricing access.`,
          ]
        : shown,
  };
}

/** The whole report for a reader without `pricing.view`. */
export function reportWithoutPricing(report: ProductStudioReport): ProductStudioReport {
  return { ...report, projects: report.projects.map(projectWithoutPricing) };
}
