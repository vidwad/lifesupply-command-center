/**
 * The Marketing Intelligence overview, period filter, Data Health states and
 * the screen's permissions (MI-01b). Synthetic figures only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { dailyState } from "./health";
import { daysInPeriod, platformFigures, storeBlended } from "./overview";
import { resolvePeriod } from "./period";
import type { AccountPerformance } from "./reads";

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
    conversions: 10,
    conversionValue: 1000,
    days: 30,
  },
  conversionBasis: ["reported_total"],
  daysHeld: 30,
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
    const p = platformFigures(account({ daysHeld: 15 }), 30);
    expect(p.spend).toMatchObject({ coverage: 0.5, notes: ["15 of 30 days imported"] });
  });

  it("clicks carried on only some campaign-days are partial", () => {
    const p = platformFigures(account({ totals: { ...account().totals, daysWithClicks: 15 } }), 30);
    expect(p.clicks).toMatchObject({ coverage: 0.5 });
  });
});

describe("store-wide efficiency", () => {
  const base = { storeCurrency: "CAD", salesNote: "Gross product sales" };
  it("TACoS and MER from same-currency spend, estimates that name the day boundary", () => {
    const p = platformFigures(account(), 30);
    const b = storeBlended({ ...base, platforms: [p], storeSales: 2000 });
    expect(value(b.tacos)).toBe(0.1);
    expect(value(b.mer)).toBe(10);
    expect(b.tacos).toMatchObject({
      basis: "estimate",
      notes: expect.arrayContaining([expect.stringMatching(/time zone/)]),
    });
  });

  it("a USD account is named, never converted or added", () => {
    const cad = platformFigures(account(), 30);
    const usd = platformFigures(account({ adAccountId: "a2", currency: "USD" }), 30);
    const b = storeBlended({ ...base, platforms: [cad, usd], storeSales: 2000 });
    expect(value(b.spend)).toBe(200);
    expect(b.excludedCurrencies).toEqual(["USD"]);
  });

  it("no account is not connected; no order sync leaves TACoS not connected", () => {
    expect(storeBlended({ ...base, platforms: [], storeSales: 2000 }).tacos).toMatchObject({
      reason: "not_connected",
    });
    const p = platformFigures(account(), 30);
    expect(storeBlended({ ...base, platforms: [p], storeSales: null }).tacos).toMatchObject({
      reason: "not_connected",
    });
  });
});

describe("periods and Data Health", () => {
  const now = new Date("2027-01-15T12:00:00Z");
  it("resolves presets with inclusive days and marks a period that includes today", () => {
    expect(resolvePeriod({ period: "7d" }, now)).toEqual({
      preset: "7d",
      from: "2027-01-09",
      to: "2027-01-15",
      incomplete: true,
    });
    expect(resolvePeriod({ period: "prior-month" }, now)).toMatchObject({
      from: "2026-12-01",
      to: "2026-12-31",
      incomplete: false,
    });
    expect(resolvePeriod({ period: "mtd" }, now)).toMatchObject({ from: "2027-01-01" });
    expect(
      resolvePeriod({ period: "custom", from: "2026-11-01", to: "2026-11-30" }, now),
    ).toMatchObject({ from: "2026-11-01", to: "2026-11-30" });
    expect(resolvePeriod({ period: "custom", from: "bad", to: "2026-11-30" }, now).preset).toBe(
      "30d",
    );
    expect(resolvePeriod({ period: "nonsense" }, now).preset).toBe("30d");
    expect(daysInPeriod("2026-11-01", "2026-11-30")).toBe(30);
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
