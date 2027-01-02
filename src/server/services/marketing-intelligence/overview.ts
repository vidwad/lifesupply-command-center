/**
 * The Marketing Intelligence overview's figures (MI-01b, docs/49). Pure.
 *
 * Every figure comes from the shared metric library (`product-intelligence/
 * metrics.ts`) with its basis and coverage: a platform with no imported days
 * is unknown, not zero; a platform not recorded is not connected; reported
 * conversions are the platform's own claim and are never added to sales or
 * to another platform's.
 *
 * A ratio is taken only when its two parts cover the same days: spend on
 * every campaign-day against clicks on only some would overstate the cost per
 * click, and spend over part of a period against a whole period's sales would
 * halve TACoS. Where they differ the ratio is unavailable and says why.
 */
import {
  acos,
  actual,
  blendedSalesPerAdDollar,
  clickThroughRate,
  costPerAttributedPurchase,
  costPerClick,
  estimate,
  missing,
  notConnected,
  roas,
  sumInOneCurrency,
  tacos,
  type Figure,
} from "@/server/services/product-intelligence/metrics";

import type { AccountPerformance, CampaignFigures } from "./reads";

export const PLATFORM_LABEL: Record<string, string> = {
  google_ads: "Google Ads",
  microsoft_ads: "Microsoft Advertising",
};

export const REPORTED_CONVERSIONS_NOTE =
  "Platform-reported: every action the account counts in its Conversions column, under its own attribution";

/** Sales on this page (docs/49 §5a, D-1): net of discounts and refunds, excluding tax and shipping. */
export const NET_SALES_NOTE =
  "Net sales: order totals after discounts, less refunds, excluding tax and shipping";

/**
 * Net sales must be measured for at least this share of the period's orders
 * to divide by them (docs/49 §5a, coverage); below 100% the figure is marked
 * partial with its coverage.
 */
export const MIN_SALES_COVERAGE = 0.95;

export type PlatformFigures = {
  adAccountId: string;
  platform: string;
  label: string;
  currency: string;
  firstDate: string | null;
  lastDate: string | null;
  /** Share of the period's days with imported spend, 0 to 1. */
  dayCoverage: number;
  spend: Figure;
  impressions: Figure;
  clicks: Figure;
  ctr: Figure;
  cpc: Figure;
  conversions: Figure;
  conversionValue: Figure;
  roas: Figure;
  acos: Figure;
  costPerConversion: Figure;
};

/** Inclusive days from `from` to `to` (YYYY-MM-DD). */
export function daysInPeriod(from: string, to: string): number {
  const ms = Date.parse(to + "T00:00:00Z") - Date.parse(from + "T00:00:00Z");
  return Math.max(1, Math.round(ms / 86_400_000) + 1);
}

const partOf = (held: number, of: number, what: string): Figure =>
  missing(`${what} held for ${held} of ${of} campaign-days, fewer than spend`);

export function platformFigures(account: AccountPerformance, periodDays: number): PlatformFigures {
  const label = `${PLATFORM_LABEL[account.platform] ?? account.platform} ${account.name ?? account.externalId}`;
  const t = account.totals;
  // Coverage from the imports' date spans: a day inside a confirmed import
  // that has no row had no activity (exports leave such days out).
  const coverage = Math.min(1, account.daysCovered / Math.max(1, periodDays));
  const partial = coverage < 1 ? [`${account.daysCovered} of ${periodDays} days imported`] : [];
  const held = account.daysHeld > 0 && t.spend != null;

  const rejected =
    account.rowsRejected > 0
      ? [
          `The imports for this period rejected ${account.rowsRejected} row${account.rowsRejected === 1 ? "" : "s"}; spend may be short (Data Health)`,
        ]
      : [];
  const spend = held
    ? actual(t.spend!, [...partial, ...rejected], coverage)
    : missing("No imported spend days in the period");
  const impressions =
    held && t.impressions != null && t.daysWithImpressions > 0
      ? actual(t.impressions, partial, coverage * (t.daysWithImpressions / Math.max(1, t.days)))
      : missing("Impressions not in the imports");
  const clicks =
    held && t.clicks != null && t.daysWithClicks > 0
      ? actual(t.clicks, partial, coverage * (t.daysWithClicks / Math.max(1, t.days)))
      : missing("Clicks not in the imports");
  const conversions =
    t.conversions != null
      ? actual(t.conversions, [REPORTED_CONVERSIONS_NOTE, ...partial], coverage)
      : missing("The imports hold no conversions");
  const conversionValue =
    t.conversionValue != null
      ? actual(t.conversionValue, [REPORTED_CONVERSIONS_NOTE, ...partial], coverage)
      : missing("The imports hold no conversion value");

  // Ratios only over the same campaign-days.
  const clicksFull = t.daysWithClicks === t.days;
  const impressionsFull = t.daysWithImpressions === t.days;
  const conversionsFull = t.daysWithConversions === t.days;
  const ctr = !held
    ? clickThroughRate(clicks, impressions)
    : !clicksFull
      ? partOf(t.daysWithClicks, t.days, "Clicks")
      : !impressionsFull
        ? partOf(t.daysWithImpressions, t.days, "Impressions")
        : clickThroughRate(clicks, impressions);
  const cpc =
    held && !clicksFull ? partOf(t.daysWithClicks, t.days, "Clicks") : costPerClick(spend, clicks);
  const conversionGap =
    held && t.conversions != null && !conversionsFull
      ? partOf(t.daysWithConversions, t.days, "Conversions")
      : null;
  const valueGap =
    conversionGap ??
    (held && t.conversionValue != null && t.daysWithConversionValue !== t.days
      ? partOf(t.daysWithConversionValue, t.days, "Conversion value")
      : null);

  return {
    adAccountId: account.adAccountId,
    platform: account.platform,
    label,
    currency: account.currency,
    firstDate: account.firstDate,
    lastDate: account.lastDate,
    dayCoverage: coverage,
    spend,
    impressions,
    clicks,
    ctr,
    cpc,
    conversions,
    conversionValue,
    roas: valueGap ?? roas(spend, conversionValue),
    acos: valueGap ?? acos(spend, conversionValue),
    costPerConversion: conversionGap ?? costPerAttributedPurchase(spend, conversions),
  };
}

export const DAY_BOUNDARY_NOTE =
  "Accounts report days in their own time zone; store sales are counted by UTC day";

export type StoreSales =
  | {
      kind: "value";
      amount: number;
      orderCount: number;
      /** Share of the period's orders whose net sales were measured, 0 to 1. */
      coverage: number;
      /** When the store's last successful order sync started: orders after it may not be held. */
      syncedAt: Date;
      /** The period's exclusive end (midnight UTC after its last day). */
      periodEnd: Date;
    }
  | { kind: "not_synced" }
  | { kind: "unreadable" };

/**
 * Store-wide spend, TACoS and gross sales per ad dollar, from the accounts in
 * the store's currency only. Accounts in another currency are named, never
 * converted or added. Divided by sales only when every such account holds
 * every day of the period and line items are held for the period's orders.
 */
export function storeBlended(input: {
  platforms: readonly PlatformFigures[];
  storeCurrency: string;
  sales: StoreSales;
}): {
  spend: Figure;
  sales: Figure;
  tacos: Figure;
  mer: Figure;
  excludedCurrencies: string[];
} {
  if (input.platforms.length === 0) {
    const off = notConnected("No advertising account is recorded for this store");
    return { spend: off, sales: off, tacos: off, mer: off, excludedCurrencies: [] };
  }
  const same = input.platforms.filter(
    (p) => p.currency.toUpperCase() === input.storeCurrency.toUpperCase(),
  );
  const excludedCurrencies = [
    ...new Set(
      input.platforms.filter((p) => !same.includes(p)).map((p) => p.currency.toUpperCase()),
    ),
  ];
  if (same.length === 0) {
    const none = missing(`No account in ${input.storeCurrency}`);
    return { spend: none, sales: none, tacos: none, mer: none, excludedCurrencies };
  }
  const spend = sumInOneCurrency(
    same.map((p) => ({ currency: p.currency, figure: p.spend })),
  ).figure;

  // Orders placed after the last sync are not held, so a period ending after
  // it would read short sales, or none at all as a false zero. Worked out on
  // its own: it withholds the net sales total whatever else blocks the ratios.
  const stale: Figure | null =
    input.sales.kind === "value" && input.sales.syncedAt.getTime() < input.sales.periodEnd.getTime()
      ? missing(
          `Orders are synced only to ${input.sales.syncedAt.toISOString().slice(0, 16).replace("T", " ")} UTC, before the period ends`,
        )
      : null;

  let blocked: Figure | null = null;
  const short = same.find((p) => p.dayCoverage < 1);
  if (spend.kind === "unavailable") blocked = spend;
  else if (short) {
    blocked = missing(
      `${short.label} has spend for only part of the period; choose a period its imports cover`,
    );
  } else if (input.sales.kind === "not_synced") blocked = notConnected("No successful order sync");
  else if (input.sales.kind === "unreadable")
    blocked = missing("Store sales could not be read just now");
  else if (stale) blocked = stale;
  // With no orders in a fully synced period the sales are a true zero.
  else if (input.sales.orderCount > 0 && input.sales.coverage < MIN_SALES_COVERAGE) {
    blocked = missing(
      `Net sales measured for ${Math.floor(input.sales.coverage * 1000) / 10}% of the period's orders`,
    );
  }
  // A stale sync leaves the period's later orders out, so the total is as
  // unknown as the ratios.
  const salesFigure: Figure = stale
    ? stale
    : input.sales.kind === "value"
      ? estimate(
          input.sales.amount,
          [NET_SALES_NOTE, DAY_BOUNDARY_NOTE],
          input.sales.orderCount > 0 ? input.sales.coverage : 1,
        )
      : input.sales.kind === "not_synced"
        ? notConnected("No successful order sync")
        : missing("Store sales could not be read just now");
  if (blocked) {
    return { spend, sales: salesFigure, tacos: blocked, mer: blocked, excludedCurrencies };
  }

  const sales = salesFigure;
  return {
    spend,
    sales,
    tacos: tacos(spend, sales),
    mer: blendedSalesPerAdDollar(sales, spend),
    excludedCurrencies,
  };
}

/** The labels this page gives the store-wide figures: net sales (docs/49 §5a, D-1). */
export const STORE_RATIO_LABELS = {
  sales: {
    label: "Net sales",
    definition:
      "Order totals after coupon and manual discounts, less refunds (each reduced to its net share), excluding tax, shipping, handling and wrapping",
  },
  tacos: {
    label: "TACoS (net sales)",
    definition: "Advertising spend ÷ net sales for the same days",
  },
  mer: {
    label: "Net sales per ad dollar (MER)",
    definition: "Net sales ÷ advertising spend for the same days (blended; not ROAS)",
  },
} as const;

/**
 * A campaign's ratios for the campaigns table, each taken only over the same
 * campaign-days: a number, "partial" when a part covers fewer days than the
 * other, or null when there is nothing to divide (no clicks, no spend).
 */
export function campaignRatios(c: CampaignFigures): {
  ctr: number | "partial" | null;
  cpc: number | "partial" | null;
  roas: number | "partial" | null;
} {
  const clicksFull = c.days > 0 && c.daysWithClicks === c.days;
  const impressionsFull = c.days > 0 && c.daysWithImpressions === c.days;
  const valueFull = c.days > 0 && c.daysWithConversionValue === c.days;
  const ctr =
    c.clicks == null || c.impressions == null
      ? null
      : !clicksFull || !impressionsFull
        ? "partial"
        : c.impressions > 0
          ? c.clicks / c.impressions
          : null;
  const cpc =
    c.spend == null || c.clicks == null
      ? null
      : !clicksFull
        ? "partial"
        : c.clicks > 0
          ? c.spend / c.clicks
          : null;
  const roas =
    c.spend == null || c.conversionValue == null
      ? null
      : !valueFull
        ? "partial"
        : c.spend > 0
          ? c.conversionValue / c.spend
          : null;
  return { ctr, cpc, roas };
}
