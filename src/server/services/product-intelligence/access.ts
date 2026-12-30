/**
 * What a reader may see on Product Intelligence (PI-01, December 30, 2026).
 *
 * The page asks these functions which views, economics figures and sources
 * to render, so the rules are tested on what they return for each kind of
 * reader rather than on the page's text. Costs, margins, contribution and
 * break-even need pricing.view; paid-media figures need marketing.view;
 * contribution after advertising needs both. Pure.
 */
import type { StoreEconomics, SourceStatus } from "./economics";
import { audienceAllows, METRICS, type Figure, type MetricKey } from "./metrics";

export type Reader = { pricing: boolean; marketing: boolean };

export const VIEWS = [
  { key: "products", label: "Products" },
  { key: "profitability", label: "Profitability" },
  { key: "categories", label: "By category" },
  { key: "costs", label: "Costs to find" },
] as const;
export type ViewKey = (typeof VIEWS)[number]["key"];

/** Views that show costs or margins: pricing data. */
export const PRICING_VIEWS: readonly ViewKey[] = ["profitability", "costs"];

export function visibleViews(reader: Reader): (typeof VIEWS)[number][] {
  return VIEWS.filter((v) => reader.pricing || !PRICING_VIEWS.includes(v.key));
}

/** The view to render: the one asked for when the reader may see it, else Products. */
export function resolveView(requested: string | undefined, reader: Reader): ViewKey {
  const found = visibleViews(reader).find((v) => v.key === requested);
  return found ? found.key : "products";
}

export type EconomicsTile = { key: MetricKey; label: string; figure: Figure };

export type VisibleEconomics = {
  commercial: EconomicsTile[];
  advertising: EconomicsTile[];
  /**
   * When every advertising figure waits on the same missing source, the
   * reason, so the page says it once instead of repeating it on each tile.
   */
  advertisingWaitingOn: string | null;
};

export function visibleEconomics(economics: StoreEconomics, reader: Reader): VisibleEconomics {
  const tile = (key: MetricKey, figure: Figure, label?: string): EconomicsTile => ({
    key,
    label: label ?? METRICS[key].label,
    figure,
  });
  const allowed = (t: EconomicsTile) => audienceAllows(METRICS[t.key].audience, reader);
  const commercial = [
    tile("net_sales", economics.netSales),
    tile("contribution_before_ads", economics.contributionBeforeAds),
    tile("break_even_roas", economics.breakEvenRoasFloor, "Break-even ROAS (floor)"),
  ].filter(allowed);
  const advertising = [
    tile("ad_spend", economics.adSpend),
    tile("attributed_sales", economics.attributedSales),
    tile("acos", economics.acos),
    tile("roas", economics.roas),
    tile("tacos", economics.tacos),
    tile("blended", economics.blended),
    tile("contribution_after_ads", economics.contributionAfterAds),
    tile("contribution_margin_after_ads", economics.contributionMarginAfterAds),
  ].filter(allowed);
  const spend = economics.adSpend;
  const advertisingWaitingOn =
    advertising.length > 0 &&
    spend.kind === "unavailable" &&
    spend.reason === "not_connected" &&
    advertising.every((t) => t.figure.kind === "unavailable")
      ? spend.note
      : null;
  return { commercial, advertising, advertisingWaitingOn };
}

/** The metric definitions a reader may see. */
export function visibleMetricKeys(reader: Reader): MetricKey[] {
  return (Object.keys(METRICS) as MetricKey[]).filter((key) =>
    audienceAllows(METRICS[key].audience, reader),
  );
}

/** Cost sources are pricing data; the rest are shown to every reader. */
export const COST_SOURCES: readonly string[] = ["current_cost", "historical_cost", "direct_costs"];

export function visibleSources(sources: readonly SourceStatus[], reader: Reader): SourceStatus[] {
  return sources.filter((s) => reader.pricing || !COST_SOURCES.includes(s.key));
}
