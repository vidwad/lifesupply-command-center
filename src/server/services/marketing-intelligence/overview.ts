/**
 * The Marketing Intelligence overview's figures (MI-01b, docs/49). Pure.
 *
 * Every figure comes from the shared metric library (`product-intelligence/
 * metrics.ts`) with its basis and coverage: a platform with no imported days
 * is unknown, not zero; a platform not recorded is not connected; reported
 * conversions are the platform's own claim and are never added to sales or
 * to another platform's. Store-wide TACoS and net sales per ad dollar use only
 * accounts in the store's currency, and say that their day boundaries differ.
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

import type { AccountPerformance } from "./reads";

export const PLATFORM_LABEL: Record<string, string> = {
  google_ads: "Google Ads",
  microsoft_ads: "Microsoft Advertising",
};

export const REPORTED_CONVERSIONS_NOTE =
  "Platform-reported: every action the account counts in its Conversions column, under its own attribution";

export type PlatformFigures = {
  adAccountId: string;
  platform: string;
  label: string;
  currency: string;
  firstDate: string | null;
  lastDate: string | null;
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

export function platformFigures(account: AccountPerformance, periodDays: number): PlatformFigures {
  const label = `${PLATFORM_LABEL[account.platform] ?? account.platform} ${account.name ?? account.externalId}`;
  const coverage = Math.min(1, account.daysHeld / Math.max(1, periodDays));
  const partial = coverage < 1 ? [`${account.daysHeld} of ${periodDays} days imported`] : [];
  const none = missing("No imported spend days in the period");
  const held = account.daysHeld > 0;
  const t = account.totals;
  const spend = held && t.spend != null ? actual(t.spend, partial, coverage) : none;
  // Clicks and impressions cover only the campaign-days that carried them.
  const share = (daysWith: number) => (t.days > 0 ? daysWith / t.days : 0);
  const partOf = (daysWith: number, what: string) =>
    daysWith < t.days ? [`${what} on ${daysWith} of ${t.days} campaign-days`] : [];
  const impressions =
    held && t.impressions != null
      ? actual(
          t.impressions,
          [...partial, ...partOf(t.daysWithImpressions, "impressions")],
          coverage * share(t.daysWithImpressions),
        )
      : missing("Impressions not in the imports");
  const clicks =
    held && t.clicks != null
      ? actual(
          t.clicks,
          [...partial, ...partOf(t.daysWithClicks, "clicks")],
          coverage * share(t.daysWithClicks),
        )
      : missing("Clicks not in the imports");
  const conversions =
    t.conversions != null
      ? actual(t.conversions, [REPORTED_CONVERSIONS_NOTE, ...partial], coverage)
      : missing("The imports hold no conversions");
  const conversionValue =
    t.conversionValue != null
      ? actual(t.conversionValue, [REPORTED_CONVERSIONS_NOTE, ...partial], coverage)
      : missing("The imports hold no conversion value");
  return {
    adAccountId: account.adAccountId,
    platform: account.platform,
    label,
    currency: account.currency,
    firstDate: account.firstDate,
    lastDate: account.lastDate,
    spend,
    impressions,
    clicks,
    ctr: clickThroughRate(clicks, impressions),
    cpc: costPerClick(spend, clicks),
    conversions,
    conversionValue,
    roas: roas(spend, conversionValue),
    acos: acos(spend, conversionValue),
    costPerConversion: costPerAttributedPurchase(spend, conversions),
  };
}

export const DAY_BOUNDARY_NOTE =
  "Accounts report days in their own time zone; store sales are counted by UTC day";

/**
 * Store-wide spend, TACoS and net sales per ad dollar, from the accounts in
 * the store's currency only. Accounts in another currency are named, never
 * converted or added.
 */
export function storeBlended(input: {
  platforms: readonly PlatformFigures[];
  storeCurrency: string;
  /** Gross product sales for the same days, or null when orders are not synced. */
  storeSales: number | null;
  salesNote: string;
}): { spend: Figure; tacos: Figure; mer: Figure; excludedCurrencies: string[] } {
  if (input.platforms.length === 0) {
    const off = notConnected("No advertising account is recorded for this store");
    return { spend: off, tacos: off, mer: off, excludedCurrencies: [] };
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
    return { spend: none, tacos: none, mer: none, excludedCurrencies };
  }
  const spend = sumInOneCurrency(
    same.map((p) => ({ currency: p.currency, figure: p.spend })),
  ).figure;
  const sales =
    input.storeSales == null
      ? notConnected("No successful order sync")
      : estimate(input.storeSales, [input.salesNote, DAY_BOUNDARY_NOTE]);
  return {
    spend,
    tacos: tacos(spend, sales),
    mer: blendedSalesPerAdDollar(sales, spend),
    excludedCurrencies,
  };
}
