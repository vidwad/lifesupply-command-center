/**
 * Reading platform campaign exports (MI-01). Synthetic reports only: no
 * account, campaign or figure here is LifeSupply's.
 */
import { describe, expect, it } from "vitest";

import {
  accountKey,
  inferSlashOrder,
  looksLikeDecimalComma,
  parseAdReport,
  parseReportDate,
  parseReportNumber,
  reportSums,
  totalsCheck,
} from "./ad-report";

const GOOGLE = [
  "Campaign report",
  '"November 1, 2026 - November 2, 2026"',
  "Day,Campaign ID,Campaign,Campaign type,Campaign status,Currency code,Cost,Impr.,Clicks,Conversions,Conv. value",
  "2026-11-01,111,Shopping A,Shopping,Enabled,CAD,12.50,1000,20,1.00,150.00",
  '2026-11-01,222,Search B,Search,Enabled,CAD,"1,200.25","12,000",300,4.50,"2,400.00"',
  "2026-11-02,111,Shopping A,Shopping,Enabled,CAD,10.00,800,15,--,--",
  "Total: Account,--,--,--,--,--,1222.75,13800,335,5.50,2550.00",
  "Total: Campaigns,--,--,--,--,--,1222.75,13800,335,5.50,2550.00",
].join("\n");

const MICROSOFT = [
  '"Report Name: Campaign performance"',
  '"Report Time: 11/1/2026 - 11/2/2026"',
  "",
  "TimePeriod,AccountNumber,CampaignId,CampaignName,CurrencyCode,Spend,Impressions,Clicks,Conversions,Revenue",
  "11/1/2026,X-1,9001,Brand,CAD,5.00,100,4,1,80.00",
  "11/2/2026,X-1,9001,Brand,CAD,6.00,120,5,0,0.00",
  '"©2026 Microsoft Corporation. All rights reserved."',
].join("\n");

describe("dates and numbers", () => {
  it("reads ISO, slashed in the stated order, and named months; refuses the impossible", () => {
    expect(parseReportDate("2026-11-01", "MDY")).toBe("2026-11-01");
    expect(parseReportDate("11/1/2026", "MDY")).toBe("2026-11-01");
    expect(parseReportDate("1/11/2026", "DMY")).toBe("2026-11-01");
    expect(parseReportDate("13/1/2026", "MDY")).toBeNull();
    expect(parseReportDate("Nov 1, 2026", "MDY")).toBe("2026-11-01");
    expect(parseReportDate("September 30, 2026", "MDY")).toBe("2026-09-30");
    expect(parseReportDate("Feb 30, 2026", "MDY")).toBeNull();
    expect(parseReportDate("yesterday", "MDY")).toBeNull();
  });

  it("reads thousands separators and brackets; a dash or blank is unknown, not zero", () => {
    expect(parseReportNumber("1,200.25")).toBe(1200.25);
    expect(parseReportNumber("$12.00")).toBe(12);
    expect(parseReportNumber("(3.50)")).toBe(-3.5);
    expect(parseReportNumber("--")).toBeNull();
    expect(parseReportNumber("")).toBeNull();
    expect(parseReportNumber("12%")).toBe("invalid");
    expect(parseReportNumber("abc")).toBe("invalid");
  });

  it("compares account ids by their digits", () => {
    expect(accountKey("123-456-7890")).toBe(accountKey("1234567890"));
  });
});

describe("a Google Ads campaign export", () => {
  const parsed = parseAdReport(GOOGLE);
  it("finds the header under the title lines and reads every data row", () => {
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.grain).toBe("campaign_daily");
    expect(parsed.headerLine).toBe(3);
    expect(parsed.rows).toHaveLength(3);
    expect(parsed.rejects).toEqual([]);
    expect(parsed.currencies).toEqual(["CAD"]);
    expect(parsed.rows[1]).toMatchObject({ spend: 1200.25, impressions: 12000, clicks: 300 });
    // "--" conversions stay unknown.
    expect(parsed.rows[2]).toMatchObject({ conversions: null, conversionValue: null });
  });

  it("keeps the totals rows apart and checks the sum against them", () => {
    if (!parsed.ok) throw new Error("parse failed");
    expect(parsed.totalsRows.map((t) => t.label)).toEqual(["Total: Account", "Total: Campaigns"]);
    expect(reportSums(parsed.rows)).toEqual({
      spend: 1222.75,
      impressions: 13800,
      clicks: 335,
      conversions: 5.5,
      conversionValue: 2550,
    });
    expect(totalsCheck(parsed.rows, parsed.totalsRows)).toEqual({
      status: "match",
      label: "Total: Account",
    });
  });

  it("says so when the file's own total disagrees", () => {
    const tampered = GOOGLE.replace(
      "Total: Account,--,--,--,--,--,1222.75",
      "Total: Account,--,--,--,--,--,999.00",
    ).replace("Total: Campaigns,--,--,--,--,--,1222.75", "Total: Campaigns,--,--,--,--,--,999.00");
    const result = parseAdReport(tampered);
    if (!result.ok) throw new Error("parse failed");
    expect(totalsCheck(result.rows, result.totalsRows).status).toBe("mismatch");
  });
});

describe("a Microsoft Advertising campaign export", () => {
  it("skips the report block and the copyright line, reading US dates", () => {
    const parsed = parseAdReport(MICROSOFT, { slashDateOrder: "MDY" });
    expect(parsed.ok).toBe(true);
    if (!parsed.ok) return;
    expect(parsed.headerLine).toBe(4);
    expect(parsed.rows.map((r) => r.date)).toEqual(["2026-11-01", "2026-11-02"]);
    expect(parsed.rejects).toEqual([]);
    expect(parsed.accountIds).toEqual(["X-1"]);
    expect(totalsCheck(parsed.rows, parsed.totalsRows).status).toBe("none");
  });
});

describe("refusals and rejects", () => {
  it("refuses a report without campaign ids, without cost, or with cost split by action", () => {
    expect(parseAdReport("Day,Campaign,Cost\n2026-11-01,A,1.00")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Campaign ID/),
    });
    expect(parseAdReport("Day,Campaign ID,Clicks\n2026-11-01,1,3")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Cost or Spend/),
    });
    expect(
      parseAdReport(
        "Day,Campaign ID,Conversion action,Cost,Conversions\n2026-11-01,1,Purchase,1,1",
      ),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/repeat on every action/) });
    expect(parseAdReport("hello\nworld")).toMatchObject({ ok: false });
  });

  it("refuses the same campaign and day twice (a report split by device, say)", () => {
    const result = parseAdReport("Day,Campaign ID,Cost\n2026-11-01,1,1.00\n2026-11-01,1,2.00");
    expect(result).toMatchObject({ ok: false, error: expect.stringMatching(/Lines 2 and 3/) });
  });

  it("rejects a bad row with its line and reason, and keeps the rest", () => {
    const result = parseAdReport(
      [
        "Day,Campaign ID,Cost,Clicks",
        "2026-11-01,1,1.00,2",
        "not a date,1,1.00,2",
        "2026-11-02,,1.00,2",
        "2026-11-03,1,-4.00,2",
        "2026-11-04,1,abc,2",
        "2026-11-05,1,1.00,2.5",
        "2026-11-06,1,,2",
      ].join("\n"),
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.rows.map((r) => r.line)).toEqual([2]);
    expect(result.rejects.map((r) => r.line)).toEqual([3, 4, 5, 6, 7, 8]);
    expect(result.rejects[2]!.reason).toMatch(/credit/);
    expect(result.rejects[5]!.reason).toBe("No cost");
  });

  it("reads conversions by action as a conversion-only grain", () => {
    const result = parseAdReport(
      "Day,Campaign ID,Conversion action,Conversions,Conv. value\n2026-11-01,1,Purchase,2,100\n2026-11-01,1,Add to cart,9,0",
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.grain).toBe("conversion_daily");
    expect(result.rows.map((r) => r.conversionAction)).toEqual(["Purchase", "Add to cart"]);
    expect(result.rows.every((r) => r.spend === null)).toBe(true);
  });
});

describe("review fixes (2026-12-31)", () => {
  it("a decimal comma or a space inside a number is refused, never read as another amount", () => {
    expect(parseReportNumber("12,50 $")).toBe("invalid");
    expect(parseReportNumber("1.234,56")).toBe("invalid");
    expect(parseReportNumber("1 234,56")).toBe("invalid");
    expect(parseReportNumber("12,5")).toBe("invalid");
    expect(parseReportNumber("1,234,567.89")).toBe(1234567.89);
    expect(parseReportNumber("CA$1,234.50")).toBe(1234.5);
  });

  it("one definite decimal comma refuses the whole file, so 12,500 beside it is not misread", () => {
    expect(looksLikeDecimalComma("0,125")).toBe(true);
    expect(looksLikeDecimalComma("12,50 $")).toBe(true);
    expect(looksLikeDecimalComma("1.234,56")).toBe(true);
    expect(looksLikeDecimalComma("1 234")).toBe(true);
    expect(looksLikeDecimalComma("12,500")).toBe(false);
    expect(looksLikeDecimalComma("1,234.56")).toBe(false);
    expect(
      parseAdReport('Day,Campaign ID,Cost\n2026-11-01,1,"12,500"\n2026-11-02,1,"3,25"'),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/decimal comma/) });
  });

  it("a campaign named Total is a campaign; only a row with no campaign id is a totals row", () => {
    const result = parseAdReport(
      "Day,Campaign ID,Campaign,Cost\n2026-11-01,5,Total Contact Cast - Search,4.00\nTotal: Account,--,--,4.00",
    );
    if (!result.ok) throw new Error(result.error);
    expect(result.rows.map((r) => r.campaignName)).toEqual(["Total Contact Cast - Search"]);
    expect(result.totalsRows).toHaveLength(1);
  });

  it("slashed dates take the order the file shows, refuse both, and need a stated order when unsettled", () => {
    expect(inferSlashOrder(["13/1/2026", "2/1/2026"])).toBe("DMY");
    expect(inferSlashOrder(["1/13/2026"])).toBe("MDY");
    expect(inferSlashOrder(["13/1/2026", "1/13/2026"])).toBe("conflict");
    expect(inferSlashOrder(["1/2/2026"])).toBe("unknown");
    expect(inferSlashOrder(["2026-01-02"])).toBeNull();

    const dayFirst = "Day,Campaign ID,Cost\n13/11/2026,1,1.00\n01/12/2026,1,1.00";
    const read = parseAdReport(dayFirst);
    if (!read.ok) throw new Error(read.error);
    expect(read.rows.map((r) => r.date)).toEqual(["2026-11-13", "2026-12-01"]);
    expect(parseAdReport(dayFirst, { slashDateOrder: "MDY" })).toMatchObject({ ok: false });

    const unsettled = "Day,Campaign ID,Cost\n01/12/2026,1,1.00";
    expect(parseAdReport(unsettled)).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Choose the order/),
    });
    const stated = parseAdReport(unsettled, { slashDateOrder: "DMY" });
    if (!stated.ok) throw new Error(stated.error);
    expect(stated.rows[0]!.date).toBe("2026-12-01");
    expect(parseAdReport("Day,Campaign ID,Cost\n13/1/2026,1,1\n1/13/2026,1,1")).toMatchObject({
      ok: false,
      error: expect.stringMatching(/both day-first and month-first/),
    });
  });

  it("names the platform its columns point to, and whether the file names its account", () => {
    const google = parseAdReport(GOOGLE);
    const microsoft = parseAdReport(MICROSOFT, { slashDateOrder: "MDY" });
    if (!google.ok || !microsoft.ok) throw new Error("parse failed");
    expect(google.platformHint).toBe("google_ads");
    expect(google.hasAccountColumn).toBe(false);
    expect(microsoft.platformHint).toBe("microsoft_ads");
    expect(microsoft.hasAccountColumn).toBe(true);
  });
});
