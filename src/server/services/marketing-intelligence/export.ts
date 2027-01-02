/**
 * The campaigns export (MI-04c, docs/49 §13). Pure: rows and columns for the
 * shared CSV writer, which guards every cell against formula injection.
 *
 * The figures are each platform's own report, in the account's currency,
 * never added across accounts. A figure the imports do not hold is left
 * blank, never written as zero; a ratio over partly reported days is written
 * "partial". The day columns say how complete each row is.
 */
import type { CsvCell } from "@/server/services/exports/csv";

import type { Classification } from "./classify";
import { campaignRatios, PLATFORM_LABEL } from "./overview";
import type { AccountPerformance, CampaignFigures } from "./reads";

export type CampaignExportRow = {
  account: AccountPerformance;
  campaign: CampaignFigures;
  classification: Classification | null;
  /** Whether the trailing-30-day read succeeded. */
  classificationRead: boolean;
};

const round = (n: number, places: number) => Number(n.toFixed(places));
const ratio = (v: number | "partial" | null, places: number): CsvCell =>
  v === "partial" ? "partial" : v == null ? null : round(v, places);

export function campaignExportRows(
  accounts: readonly AccountPerformance[],
  classifications: { read: boolean; byCampaign: ReadonlyMap<string, Classification> },
): CampaignExportRow[] {
  return accounts.flatMap((account) =>
    account.campaigns.map((campaign) => ({
      account,
      campaign,
      classification: classifications.byCampaign.get(campaign.adCampaignId) ?? null,
      classificationRead: classifications.read,
    })),
  );
}

export const CAMPAIGN_EXPORT_COLUMNS: {
  key: string;
  label: string;
  get: (row: CampaignExportRow) => CsvCell;
}[] = [
  {
    key: "platform",
    label: "Platform",
    get: (r) => PLATFORM_LABEL[r.account.platform] ?? r.account.platform,
  },
  { key: "account", label: "Account", get: (r) => r.account.name ?? r.account.externalId },
  { key: "accountId", label: "Account ID", get: (r) => r.account.externalId },
  { key: "currency", label: "Currency", get: (r) => r.account.currency },
  { key: "campaign", label: "Campaign", get: (r) => r.campaign.name },
  { key: "campaignId", label: "Campaign ID", get: (r) => r.campaign.externalId },
  { key: "type", label: "Type", get: (r) => r.campaign.campaignType },
  { key: "status", label: "Status", get: (r) => r.campaign.status },
  { key: "brand", label: "Brand class", get: (r) => r.campaign.brandClass },
  {
    key: "spend",
    label: "Spend",
    get: (r) => (r.campaign.spend == null ? null : round(r.campaign.spend, 2)),
  },
  { key: "impressions", label: "Impressions", get: (r) => r.campaign.impressions },
  { key: "clicks", label: "Clicks", get: (r) => r.campaign.clicks },
  // A fraction to six places, so a very low CTR is never rounded to a zero.
  { key: "ctr", label: "CTR", get: (r) => ratio(campaignRatios(r.campaign).ctr, 6) },
  { key: "cpc", label: "CPC", get: (r) => ratio(campaignRatios(r.campaign).cpc, 2) },
  {
    key: "conversions",
    label: "Conversions (platform-reported)",
    get: (r) => (r.campaign.conversions == null ? null : round(r.campaign.conversions, 2)),
  },
  {
    key: "conversionValue",
    label: "Conversion value (platform-reported)",
    get: (r) => (r.campaign.conversionValue == null ? null : round(r.campaign.conversionValue, 2)),
  },
  {
    key: "roas",
    label: "ROAS (platform-reported)",
    get: (r) => ratio(campaignRatios(r.campaign).roas, 2),
  },
  { key: "days", label: "Days imported", get: (r) => r.campaign.days },
  {
    key: "daysImpressions",
    label: "Days with impressions",
    get: (r) => r.campaign.daysWithImpressions,
  },
  { key: "daysClicks", label: "Days with clicks", get: (r) => r.campaign.daysWithClicks },
  {
    key: "daysConversions",
    label: "Days with conversions",
    get: (r) => r.campaign.daysWithConversions,
  },
  {
    key: "daysValue",
    label: "Days with conversion value",
    get: (r) => r.campaign.daysWithConversionValue,
  },
  {
    key: "classification",
    label: "Classification (last 30 days)",
    get: (r) => r.classification?.label ?? "Not classified",
  },
  {
    key: "classificationReason",
    label: "Classification reason",
    get: (r) =>
      r.classification?.reason ??
      (r.classificationRead
        ? "No activity in the last 30 days"
        : "The last 30 days could not be read just now"),
  },
];
