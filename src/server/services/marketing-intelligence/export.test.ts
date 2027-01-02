import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { toCsv } from "@/server/services/exports/csv";

import type { Classification } from "./classify";
import { CAMPAIGN_EXPORT_COLUMNS, campaignExportRows } from "./export";
import type { AccountPerformance, CampaignFigures } from "./reads";

const campaign = (over: Partial<CampaignFigures> = {}): CampaignFigures => ({
  adCampaignId: "c1",
  externalId: "111",
  name: "Gloves",
  campaignType: "Search",
  status: "Enabled",
  brandClass: "non_brand",
  spend: 100,
  impressions: 1000,
  clicks: 50,
  daysWithImpressions: 10,
  daysWithClicks: 10,
  daysWithConversions: 10,
  daysWithConversionValue: 10,
  conversions: 5,
  conversionValue: 400,
  days: 10,
  ...over,
});

const account = (campaigns: CampaignFigures[]): AccountPerformance => ({
  adAccountId: "a1",
  platform: "google_ads",
  externalId: "123-456-7890",
  name: "Main",
  currency: "CAD",
  campaigns,
  totals: { ...campaign(), spend: 0 } as AccountPerformance["totals"],
  conversionBasis: ["reported_total"],
  daysHeld: 10,
  daysCovered: 10,
  rowsRejected: 0,
  firstDate: "2026-12-01",
  lastDate: "2026-12-10",
  lastConfirmedAt: null,
});

const csvOf = (campaigns: CampaignFigures[], labels = new Map<string, Classification>()) =>
  toCsv({
    headers: CAMPAIGN_EXPORT_COLUMNS,
    rows: campaignExportRows([account(campaigns)], { read: true, byCampaign: labels }),
  })
    .trim()
    .split("\r\n");

const cell = (lines: string[], row: number, label: string) => {
  const header = lines[0]!.split(",");
  return lines[row]!.split(",")[header.indexOf(label)];
};

describe("campaigns export", () => {
  it("writes the platform's figures with ratios, day counts and the classification", () => {
    const lines = csvOf(
      [campaign()],
      new Map([
        [
          "c1",
          {
            kind: "on_track",
            label: "On track",
            reason: "Platform-reported ROAS 4.00x meets target 3.00x",
          },
        ],
      ]),
    );
    expect(cell(lines, 1, "Spend")).toBe("100");
    expect(cell(lines, 1, "ROAS (platform-reported)")).toBe("4");
    expect(cell(lines, 1, "CTR")).toBe("0.05");
    expect(cell(lines, 1, "Days imported")).toBe("10");
    expect(cell(lines, 1, "Days with impressions")).toBe("10");
    expect(cell(lines, 1, "Classification (last 30 days)")).toBe("On track");
    expect(cell(lines, 1, "Currency")).toBe("CAD");
  });

  it("leaves what the imports do not hold blank, never zero, and marks partial ratios", () => {
    const lines = csvOf([
      campaign({ spend: null, conversions: null, conversionValue: null, clicks: null }),
      campaign({ adCampaignId: "c2", daysWithClicks: 4 }),
    ]);
    expect(cell(lines, 1, "Spend")).toBe("");
    expect(cell(lines, 1, "Conversions (platform-reported)")).toBe("");
    expect(cell(lines, 1, "Clicks")).toBe("");
    expect(cell(lines, 2, "CPC")).toBe("partial");
    expect(cell(lines, 1, "Classification (last 30 days)")).toBe("Not classified");
    expect(cell(lines, 1, "Classification reason")).toBe("No activity in the last 30 days");
  });

  it("a very low CTR is not rounded to zero", () => {
    const lines = csvOf([campaign({ impressions: 250_000, clicks: 10 })]);
    expect(cell(lines, 1, "CTR")).toBe("0.00004");
  });

  it("a campaign name from the platform cannot run as a formula", () => {
    const lines = csvOf([campaign({ name: "=HYPERLINK(1)" })]);
    expect(lines[1]).toContain("'=HYPERLINK(1)");
  });

  it("the route needs marketing.view and analytics.export, and audits the export", () => {
    const route = readFileSync(
      join(__dirname, "../../../app/api/exports/marketing/campaigns/route.ts"),
      "utf8",
    );
    expect(route).toContain("requirePermission(PERMISSIONS.ANALYTICS_EXPORT)");
    expect(route).toContain("PERMISSIONS.MARKETING_VIEW");
    expect(route).toContain('action: "marketing.campaigns_exported"');
    // A named store that does not exist is not found, never another store.
    expect(route).toContain('"That store was not found."');
    expect(route).not.toMatch(/prisma\.\w+\.(create|update|upsert|delete)/);
  });
});
