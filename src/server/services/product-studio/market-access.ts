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
import type { StorePriceContext } from "./store-price";

/**
 * An amount of money: a currency sign before a digit ("$12", "C$12.50",
 * "€9"), a currency code or word beside a number ("12 CAD", "USD 12",
 * "40 dollars"). A bare number ("pack of 12", "Model 300") is not a price.
 */
const PRICE_PATTERN =
  /[$€£]\s?\d|\b\d[\d,]*(?:\.\d+)?\s?(?:CAD|USD|EUR|GBP|dollars?|cents?)\b|\b(?:CAD|USD|EUR|GBP)\s?\d/i;

export function mentionsPrice(text: string | null | undefined): boolean {
  return typeof text === "string" && PRICE_PATTERN.test(text);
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
  };
}

/** One project's report without market figures, cost or margin. */
export function projectWithoutPricing(project: ProjectReport): ProjectReport {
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
      store: project.market.store ? storePriceWithoutPricing(project.market.store) : null,
    },
    warnings: warningsForReader(project.warnings, false).shown,
  };
}

/** The whole report for a reader without `pricing.view`. */
export function reportWithoutPricing(report: ProductStudioReport): ProductStudioReport {
  return { ...report, projects: report.projects.map(projectWithoutPricing) };
}
