/**
 * The Marketing Intelligence overview, period filter, Data Health states and
 * the screen's permissions (MI-01b). Synthetic figures only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { dailyState } from "./health";
import { readFlash } from "../../../app/(dashboard)/marketing/intelligence/import/flash";

import { reportPresence } from "./ad-report";
import { campaignRatios, daysInPeriod, platformFigures, storeBlended } from "./overview";
import { isIsoDay, resolvePeriod } from "./period";
import { daysCoveredBySpans, summariseCampaigns, type AccountPerformance } from "./reads";

const account = (over: Partial<AccountPerformance> = {}): AccountPerformance => ({
  adAccountId: "a1",
  platform: "google_ads",
  externalId: "123",
  name: null,
  currency: "CAD",
  campaigns: [],
  totals: {
    spend: 200,
    impressions: 10_000,
    clicks: 250,
    daysWithImpressions: 30,
    daysWithClicks: 30,
    daysWithConversions: 30,
    daysWithConversionValue: 30,
    conversions: 10,
    conversionValue: 1000,
    days: 30,
  },
  conversionBasis: ["reported_total"],
  daysHeld: 30,
  daysCovered: 30,
  rowsRejected: 0,
  firstDate: "2026-11-01",
  lastDate: "2026-11-30",
  lastConfirmedAt: new Date(),
  ...over,
});
const value = (f: { kind: string; value?: number }) => (f.kind === "value" ? f.value : f.kind);

describe("platform figures", () => {
  it("come from the shared library: ROAS 5x, ACoS 20%, CTR, CPC, cost per conversion", () => {
    const p = platformFigures(account(), 30);
    expect(value(p.roas)).toBe(5);
    expect(value(p.acos)).toBe(0.2);
    expect(value(p.ctr)).toBe(0.025);
    expect(value(p.cpc)).toBe(0.8);
    expect(value(p.costPerConversion)).toBe(20);
    expect(p.conversionValue).toMatchObject({
      notes: expect.arrayContaining([expect.stringMatching(/Platform-reported/)]),
    });
  });

  it("an account with no imported days is unknown, not zero", () => {
    const p = platformFigures(
      account({
        daysHeld: 0,
        totals: {
          ...account().totals,
          spend: null,
          impressions: null,
          clicks: null,
          conversions: null,
          conversionValue: null,
          days: 0,
          daysWithClicks: 0,
          daysWithImpressions: 0,
        },
      }),
      30,
    );
    expect(p.spend).toMatchObject({ kind: "unavailable", reason: "missing" });
    expect(p.roas).toMatchObject({ kind: "unavailable", reason: "missing" });
  });

  it("part of the period imported is a partial figure that says so", () => {
    const p = platformFigures(account({ daysHeld: 15, daysCovered: 15 }), 30);
    expect(p.spend).toMatchObject({ coverage: 0.5, notes: ["15 of 30 days imported"] });
  });

  it("clicks carried on only some campaign-days are partial", () => {
    const p = platformFigures(account({ totals: { ...account().totals, daysWithClicks: 15 } }), 30);
    expect(p.clicks).toMatchObject({ coverage: 0.5 });
  });
});

// The period under test ends 2026-11-30; the sync ran after it.
const PERIOD_END = new Date("2026-12-01T00:00:00Z");
const SYNCED = new Date("2026-12-01T06:00:00Z");

describe("store-wide efficiency", () => {
  const sales = {
    kind: "value" as const,
    amount: 2000,
    orderCount: 40,
    coverage: 1,
    syncedAt: SYNCED,
    periodEnd: PERIOD_END,
  };
  it("TACoS and MER from same-currency spend, estimates that name the day boundary", () => {
    const p = platformFigures(account(), 30);
    const b = storeBlended({ storeCurrency: "CAD", platforms: [p], sales });
    expect(value(b.tacos)).toBe(0.1);
    expect(value(b.mer)).toBe(10);
    expect(b.tacos).toMatchObject({
      basis: "estimate",
      notes: expect.arrayContaining([
        expect.stringMatching(/time zone/),
        expect.stringMatching(/Net sales/),
      ]),
    });
  });

  it("spend for only part of the period is never divided by the whole period's sales", () => {
    const p = platformFigures(account({ daysHeld: 15, daysCovered: 15 }), 30);
    const b = storeBlended({ storeCurrency: "CAD", platforms: [p], sales });
    expect(b.tacos).toMatchObject({ kind: "unavailable", reason: "missing" });
    expect(b.mer).toMatchObject({ kind: "unavailable" });
    expect(b.spend).toMatchObject({ kind: "value", coverage: 0.5 });
  });

  it("net sales measured for under 95% of the period's orders are not divided by", () => {
    const p = platformFigures(account(), 30);
    const b = storeBlended({
      storeCurrency: "CAD",
      platforms: [p],
      sales: { ...sales, coverage: 0.8 },
    });
    expect(b.tacos).toMatchObject({ kind: "unavailable", note: expect.stringMatching(/80%/) });
    const edge = storeBlended({
      storeCurrency: "CAD",
      platforms: [p],
      sales: { ...sales, coverage: 0.9496 },
    });
    expect(edge.tacos).toMatchObject({ note: expect.stringMatching(/94\.9%/) });
    expect(b.sales).toMatchObject({ kind: "value", coverage: 0.8 });
  });

  it("net sales measured for 95% or more are used, marked with their coverage", () => {
    const p = platformFigures(account(), 30);
    const b = storeBlended({
      storeCurrency: "CAD",
      platforms: [p],
      sales: { ...sales, coverage: 0.97 },
    });
    expect(b.tacos).toMatchObject({ kind: "value", coverage: 0.97 });
    expect(b.mer).toMatchObject({ kind: "value", coverage: 0.97 });
    expect(b.sales).toMatchObject({ kind: "value", basis: "estimate", coverage: 0.97 });
  });

  it("a USD account is named, never converted or added", () => {
    const cad = platformFigures(account(), 30);
    const usd = platformFigures(account({ adAccountId: "a2", currency: "USD" }), 30);
    const b = storeBlended({ storeCurrency: "CAD", platforms: [cad, usd], sales });
    expect(value(b.spend)).toBe(200);
    expect(b.excludedCurrencies).toEqual(["USD"]);
  });

  it("no account is not connected; no order sync is not connected; a failed read is unknown", () => {
    expect(storeBlended({ storeCurrency: "CAD", platforms: [], sales }).tacos).toMatchObject({
      reason: "not_connected",
    });
    const p = platformFigures(account(), 30);
    expect(
      storeBlended({ storeCurrency: "CAD", platforms: [p], sales: { kind: "not_synced" } }).tacos,
    ).toMatchObject({
      reason: "not_connected",
    });
    expect(
      storeBlended({ storeCurrency: "CAD", platforms: [p], sales: { kind: "unreadable" } }).tacos,
    ).toMatchObject({
      reason: "missing",
      note: expect.stringMatching(/could not be read/),
    });
  });
});

describe("ratios over the same days only", () => {
  it("clicks on fewer campaign-days than spend leave CPC and CTR unavailable", () => {
    const p = platformFigures(account({ totals: { ...account().totals, daysWithClicks: 15 } }), 30);
    expect(p.cpc).toMatchObject({
      kind: "unavailable",
      note: expect.stringMatching(/Clicks held for 15 of 30/),
    });
    expect(p.ctr).toMatchObject({ kind: "unavailable" });
    expect(p.clicks).toMatchObject({ kind: "value", coverage: 0.5 });
  });

  it("conversions on fewer campaign-days than spend leave ROAS, ACoS and cost per conversion unavailable", () => {
    const p = platformFigures(
      account({ totals: { ...account().totals, daysWithConversions: 10 } }),
      30,
    );
    for (const f of [p.roas, p.acos, p.costPerConversion]) {
      expect(f).toMatchObject({
        kind: "unavailable",
        note: expect.stringMatching(/Conversions held for 10 of 30/),
      });
    }
  });

  it("the campaigns table takes the same rule", () => {
    const c = {
      adCampaignId: "c",
      externalId: "1",
      name: "A",
      campaignType: null,
      status: null,
      brandClass: "unknown",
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
    };
    expect(campaignRatios(c)).toEqual({ ctr: 0.05, cpc: 2, roas: 4 });
    expect(campaignRatios({ ...c, daysWithClicks: 5 })).toMatchObject({
      ctr: "partial",
      cpc: "partial",
      roas: 4,
    });
    expect(campaignRatios({ ...c, daysWithConversionValue: 3 }).roas).toBe("partial");
    expect(campaignRatios({ ...c, spend: null, clicks: 0 })).toMatchObject({
      cpc: null,
      roas: null,
    });
  });
});

describe("periods and Data Health", () => {
  const now = new Date("2027-01-15T12:00:00Z");
  it("presets end yesterday, inclusive; a custom period may include today and is marked", () => {
    expect(resolvePeriod({ period: "7d" }, now)).toEqual({
      preset: "7d",
      from: "2027-01-08",
      to: "2027-01-14",
      incomplete: false,
    });
    expect(resolvePeriod({ period: "prior-month" }, now)).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
    });
    expect(resolvePeriod({ period: "mtd" }, now)).toMatchObject({
      from: "2027-01-01",
      to: "2027-01-14",
    });
    expect(
      resolvePeriod({ period: "custom", from: "2027-01-10", to: "2027-01-15" }, now),
    ).toMatchObject({ incomplete: true });
    expect(
      resolvePeriod({ period: "custom", from: "2026-11-01", to: "2026-11-30" }, now),
    ).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(daysInPeriod("2026-11-01", "2026-11-30")).toBe(30);
  });

  it("on the first of the month, month to date is the previous day, not an empty or reversed span", () => {
    const first = new Date("2027-01-01T12:00:00Z");
    const p = resolvePeriod({ period: "mtd" }, first);
    expect(p.from <= p.to).toBe(true);
    expect(
      resolvePeriod({ period: "ytd" }, first).from <= resolvePeriod({ period: "ytd" }, first).to,
    ).toBe(true);
  });

  it("caps a custom period at 366 days and refuses impossible dates and built-in names", () => {
    const wide = resolvePeriod({ period: "custom", from: "0001-01-01", to: "2026-12-31" }, now);
    expect(daysInPeriod(wide.from, wide.to)).toBe(366);
    expect(isIsoDay("2026-02-31")).toBe(false);
    expect(isIsoDay("2026-02-28")).toBe(true);
    expect(
      resolvePeriod({ period: "custom", from: "2026-02-31", to: "2026-03-05" }, now).preset,
    ).toBe("30d");
    expect(resolvePeriod({ period: "toString" }, now).preset).toBe("30d");
    expect(resolvePeriod({ period: "constructor" }, now).preset).toBe("30d");
  });

  it("a daily source is stale once its latest day is old, and no data is not current", () => {
    expect(dailyState("2027-01-14", now)).toBe("current");
    expect(dailyState("2026-05-10", now)).toBe("stale");
    expect(dailyState(null, now)).toBe("no_data");
  });
});

describe("the screen's permissions", () => {
  const root = join(__dirname, "..", "..", "..");
  it("the page needs marketing.view; imports need integration access, checked on the server", () => {
    const page = readFileSync(
      join(root, "app/(dashboard)/marketing/intelligence/page.tsx"),
      "utf8",
    );
    expect(page).toContain("requirePermission(PERMISSIONS.MARKETING_VIEW)");
    const importPage = readFileSync(
      join(root, "app/(dashboard)/marketing/intelligence/import/page.tsx"),
      "utf8",
    );
    expect(importPage).toContain("PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS");
    const actions = readFileSync(
      join(root, "app/(dashboard)/marketing/intelligence/import/actions.ts"),
      "utf8",
    );
    const exported = [...actions.matchAll(/export async function (\w+)/g)].map((m) => m[1]);
    expect(exported.length).toBe(5);
    // Every action starts by requiring an importer.
    for (const name of exported) {
      const body = actions.slice(actions.indexOf(`export async function ${name}`));
      expect(body.slice(0, 200), name).toContain("await requireImporter()");
    }
    expect(actions).toContain("PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS");
  });
});

describe("the import page", () => {
  it("a column the file lacks is not in the file, not a zero", () => {
    const row = {
      line: 2,
      date: "2026-11-01",
      campaignId: "1",
      campaignName: "A",
      campaignType: null,
      campaignStatus: null,
      itemId: null,
      accountId: null,
      currency: null,
    };
    expect(
      reportPresence([
        {
          ...row,
          spend: null,
          impressions: null,
          clicks: null,
          conversionAction: "Purchase",
          conversions: 1,
          conversionValue: 10,
        },
      ]),
    ).toEqual({
      spend: false,
      impressions: false,
      clicks: false,
      conversions: true,
      conversionValue: true,
    });
  });

  it("messages come from a cookie the server set, read safely", () => {
    const cookie = JSON.stringify({ id: "abc", ok: "Done" });
    expect(readFlash(cookie, "abc")).toEqual({ ok: "Done", error: undefined });
    // A stale message, or an address naming another id, shows nothing.
    expect(readFlash(cookie, "xyz")).toEqual({});
    expect(readFlash(cookie, undefined)).toEqual({});
    expect(readFlash("not json", "abc")).toEqual({});
    expect(readFlash(undefined, "abc")).toEqual({});
    expect(readFlash(JSON.stringify({ id: "abc", error: 5 }), "abc")).toEqual({
      ok: undefined,
      error: undefined,
    });
  });
});

describe("re-check fixes (2026-12-31)", () => {
  const confirmed = { status: "confirmed", confirmedAt: new Date(1) };
  const campaign = {
    id: "c1",
    externalId: "1",
    name: "A",
    campaignType: null,
    status: null,
    brandClass: "unknown",
  };

  it("conversions on a day with no spend row count in totals but not as a spend day's figure", () => {
    const summary = summariseCampaigns(
      [campaign],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-12-01"),
          spend: 10,
          impressions: 100,
          clicks: 5,
          run: confirmed,
        },
      ],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-12-01"),
          conversionAction: "reported_total",
          conversions: 1,
          conversionValue: 40,
          run: confirmed,
        },
        {
          adCampaignId: "c1",
          date: new Date("2026-12-02"),
          conversionAction: "reported_total",
          conversions: 1,
          conversionValue: 30,
          run: confirmed,
        },
      ],
    );
    const c = summary.campaigns[0]!;
    expect(c).toMatchObject({
      days: 1,
      daysWithConversions: 1,
      daysWithConversionValue: 1,
      conversions: 2,
      conversionValue: 70,
    });
    expect(campaignRatios(c).roas).toBe(7);
  });

  it("a conversion row with nothing in it does not count as a day's figure", () => {
    const summary = summariseCampaigns(
      [campaign],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-12-01"),
          spend: 10,
          impressions: 100,
          clicks: 5,
          run: confirmed,
        },
      ],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-12-01"),
          conversionAction: "reported_total",
          conversions: null,
          conversionValue: null,
          run: confirmed,
        },
      ],
    );
    expect(summary.campaigns[0]!.daysWithConversions).toBe(0);
  });

  it("a day with conversions but no value does not count, so ROAS is never partial-summed", () => {
    const day = (d: string, value: number | null) => ({
      adCampaignId: "c1",
      date: new Date(d),
      conversionAction: "reported_total",
      conversions: 3,
      conversionValue: value,
      run: confirmed,
    });
    const spend = (d: string) => ({
      adCampaignId: "c1",
      date: new Date(d),
      spend: 10,
      impressions: 100,
      clicks: 5,
      run: confirmed,
    });
    const summary = summariseCampaigns(
      [campaign],
      [spend("2026-12-01"), spend("2026-12-02")],
      [day("2026-12-01", 90), day("2026-12-02", null)],
    );
    const c = summary.campaigns[0]!;
    expect(c.daysWithConversions).toBe(2);
    expect(c.daysWithConversionValue).toBe(1);
    expect(campaignRatios(c).roas).toBe("partial");
  });

  it("a lead export (conversions, no value) keeps cost per conversion and withholds ROAS", () => {
    const p = platformFigures(
      account({
        totals: { ...account().totals, conversionValue: null, daysWithConversionValue: 0 },
      }),
      30,
    );
    expect(p.costPerConversion).toMatchObject({ kind: "value" });
    expect(p.roas).toMatchObject({ kind: "unavailable" });
  });

  it("coverage comes from the imports' date spans, so a paused weekend is covered", () => {
    const spans = [
      { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-15T00:00:00Z") },
      { from: new Date("2026-11-10T00:00:00Z"), to: new Date("2026-11-30T00:00:00Z") },
    ];
    expect(daysCoveredBySpans(spans, "2026-11-01", "2026-11-30")).toBe(30);
    expect(daysCoveredBySpans(spans, "2026-10-25", "2026-11-05")).toBe(5);
    expect(daysCoveredBySpans([{ from: null, to: null }], "2026-11-01", "2026-11-30")).toBe(0);
    // Fewer rows than days (no activity at the weekend) but the span covers every day.
    const p = platformFigures(account({ daysHeld: 26, daysCovered: 30 }), 30);
    expect(p.dayCoverage).toBe(1);
    expect(p.spend).toMatchObject({ coverage: 1 });
  });

  it("a store with no orders in the period has no sales, not missing lines", () => {
    const p = platformFigures(account(), 30);
    const b = storeBlended({
      storeCurrency: "CAD",
      platforms: [p],
      sales: {
        kind: "value",
        amount: 0,
        orderCount: 0,
        coverage: 0,
        syncedAt: SYNCED,
        periodEnd: PERIOD_END,
      },
    });
    expect(b.tacos).toMatchObject({ kind: "unavailable", note: "Spend with no sales" });
  });

  it("an order sync older than the period's end withholds the ratios, never a zero", () => {
    const p = platformFigures(account(), 30);
    for (const orderCount of [0, 12]) {
      const b = storeBlended({
        storeCurrency: "CAD",
        platforms: [p],
        sales: {
          kind: "value",
          amount: orderCount * 50,
          orderCount,
          coverage: 1,
          syncedAt: new Date("2026-11-20T04:00:00Z"),
          periodEnd: PERIOD_END,
        },
      });
      expect(b.tacos).toMatchObject({ kind: "unavailable", reason: "missing" });
      expect(b.mer).toMatchObject({ kind: "unavailable", reason: "missing" });
      expect((b.mer as { note: string }).note).toMatch(/synced only to 2026-11-20/);
      // The net sales total is as unknown as the ratios, never a short figure shown as whole.
      expect(b.sales).toMatchObject({ kind: "unavailable", reason: "missing" });
    }
  });

  it("spend from imports that rejected rows says it may be short", () => {
    const p = platformFigures(account({ rowsRejected: 3 }), 30);
    expect(p.spend).toMatchObject({
      kind: "value",
      notes: expect.arrayContaining([expect.stringMatching(/rejected 3 rows/)]),
    });
    expect(platformFigures(account(), 30).spend).toMatchObject({ notes: [] });
  });

  it("a stale sync withholds net sales even when spend covers part of the period", () => {
    const p = platformFigures(account({ daysHeld: 15, daysCovered: 15 }), 30);
    const b = storeBlended({
      storeCurrency: "CAD",
      platforms: [p],
      sales: {
        kind: "value",
        amount: 600,
        orderCount: 12,
        coverage: 1,
        syncedAt: new Date("2026-11-20T04:00:00Z"),
        periodEnd: PERIOD_END,
      },
    });
    expect(b.sales).toMatchObject({
      kind: "unavailable",
      note: expect.stringMatching(/synced only to 2026-11-20/),
    });
    expect(b.tacos).toMatchObject({ kind: "unavailable" });
  });

  it("a day whose rows an import rejected is not covered", () => {
    const span = { from: new Date("2026-11-01T00:00:00Z"), to: new Date("2026-11-30T00:00:00Z") };
    const held = new Set<number>();
    for (let d = 1; d <= 30; d++) {
      if (d !== 14) held.add(Date.UTC(2026, 10, d));
    }
    expect(daysCoveredBySpans([{ ...span, heldDays: held }], "2026-11-01", "2026-11-30")).toBe(29);
    // Another import that holds the day covers it.
    expect(
      daysCoveredBySpans(
        [
          { ...span, heldDays: held },
          { from: span.from, to: span.to },
        ],
        "2026-11-01",
        "2026-11-30",
      ),
    ).toBe(30);
  });

  it("on the first of the month the presets say what they show", () => {
    const first = new Date("2027-01-01T12:00:00Z");
    expect(resolvePeriod({ period: "mtd" }, first).note).toMatch(/last month/);
    expect(resolvePeriod({ period: "ytd" }, first).note).toMatch(/last year/);
    expect(resolvePeriod({ period: "mtd" }, new Date("2027-01-15T12:00:00Z")).note).toBeUndefined();
  });
});
