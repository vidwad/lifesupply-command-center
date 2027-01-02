/**
 * Reading imported paid-media figures (MI-01, docs/49 §4). Reads only.
 *
 * Per account, in that account's currency: each campaign's spend, impressions
 * and clicks, and the conversions and value the platform reports, from the
 * figures that count (`facts.ts`). Accounts in different currencies are never
 * totalled together. Conversions are the platform's own claim, labelled with
 * their basis, and are never added to sales or to another platform's claim.
 */
import type { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

import { campaignDayKey, conversionKey, currentFacts, type RunStamp } from "./facts";

export type CampaignFigures = {
  adCampaignId: string;
  externalId: string;
  name: string;
  campaignType: string | null;
  status: string | null;
  brandClass: string;
  /** Null when no spend day was imported (a conversion-only import, say): unknown, not zero. */
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  /** Days that carried impressions and clicks: fewer than `days` means those sums are partial. */
  daysWithImpressions: number;
  daysWithClicks: number;
  /** Campaign-days with a reported conversions figure; fewer than `days` makes cost per conversion partial. */
  daysWithConversions: number;
  /** Campaign-days with both conversions and their value; fewer than `days` makes ROAS and ACoS partial. */
  daysWithConversionValue: number;
  /** The platform's reported conversions; null when the imports held none. */
  conversions: number | null;
  conversionValue: number | null;
  days: number;
};

export type AccountPerformance = {
  adAccountId: string;
  platform: string;
  externalId: string;
  name: string | null;
  currency: string;
  campaigns: CampaignFigures[];
  totals: Omit<
    CampaignFigures,
    "adCampaignId" | "externalId" | "name" | "campaignType" | "status" | "brandClass"
  >;
  /** What the conversions count: "reported_total" (the report's Conversions column) or named actions. */
  conversionBasis: string[];
  /** The days held for the period, from the figures that count. */
  daysHeld: number;
  /**
   * Days of the period inside a confirmed spend import's date span. An
   * export leaves out days with no activity, so a day covered by an import
   * but absent from it is a day of no spend, not a missing day.
   */
  daysCovered: number;
  /**
   * Rows rejected by the confirmed spend imports that overlap the period. A
   * rejected row may be one campaign's day while others' rows stand, so the
   * spend can be short even on a covered day.
   */
  rowsRejected: number;
  firstDate: string | null;
  lastDate: string | null;
  lastConfirmedAt: Date | null;
};

type DailyFact = {
  adCampaignId: string;
  date: Date;
  spend: Prisma.Decimal | number;
  impressions: number | null;
  clicks: number | null;
  run: RunStamp;
};
type ConversionFact = {
  adCampaignId: string;
  date: Date;
  conversionAction: string;
  conversions: Prisma.Decimal | number | null;
  conversionValue: Prisma.Decimal | number | null;
  run: RunStamp;
};
type CampaignRow = {
  id: string;
  externalId: string;
  name: string;
  campaignType: string | null;
  status: string | null;
  brandClass: string;
};

const n = (value: Prisma.Decimal | number | null): number | null =>
  value == null ? null : Number(value);
const add = (a: number | null, b: number | null): number | null =>
  a == null && b == null ? null : (a ?? 0) + (b ?? 0);
const round4 = (v: number | null) => (v == null ? null : Math.round(v * 10_000) / 10_000);

/**
 * Pure: campaign figures from raw facts. Only the figures that count are
 * used; conversions use the reported total when there is one, else the sum
 * of named actions is not taken (actions can overlap), so they stay null.
 */
export function summariseCampaigns(
  campaigns: readonly CampaignRow[],
  dailyFacts: readonly DailyFact[],
  conversionFacts: readonly ConversionFact[],
): {
  campaigns: CampaignFigures[];
  conversionBasis: string[];
  daysHeld: number;
  firstDate: string | null;
  lastDate: string | null;
} {
  const daily = currentFacts(dailyFacts, campaignDayKey);
  const conversions = currentFacts(conversionFacts, conversionKey);
  const basis = [...new Set(conversions.map((c) => c.conversionAction))].sort();
  const byCampaign = new Map<string, CampaignFigures>();
  for (const campaign of campaigns) {
    byCampaign.set(campaign.id, {
      adCampaignId: campaign.id,
      externalId: campaign.externalId,
      name: campaign.name,
      campaignType: campaign.campaignType,
      status: campaign.status,
      brandClass: campaign.brandClass,
      spend: null,
      impressions: null,
      clicks: null,
      daysWithImpressions: 0,
      daysWithClicks: 0,
      daysWithConversions: 0,
      daysWithConversionValue: 0,
      conversions: null,
      conversionValue: null,
      days: 0,
    });
  }
  const dates: string[] = [];
  const spendDays = new Set<string>();
  for (const fact of daily) {
    const figures = byCampaign.get(fact.adCampaignId);
    if (!figures) continue;
    spendDays.add(campaignDayKey(fact));
    figures.spend = (figures.spend ?? 0) + Number(fact.spend);
    figures.impressions = add(figures.impressions, fact.impressions);
    figures.clicks = add(figures.clicks, fact.clicks);
    if (fact.impressions != null) figures.daysWithImpressions += 1;
    if (fact.clicks != null) figures.daysWithClicks += 1;
    figures.days += 1;
    dates.push(fact.date.toISOString().slice(0, 10));
  }
  for (const fact of conversions) {
    if (fact.conversionAction !== "reported_total") continue;
    const figures = byCampaign.get(fact.adCampaignId);
    if (!figures) continue;
    figures.conversions = add(figures.conversions, n(fact.conversions));
    figures.conversionValue = add(figures.conversionValue, n(fact.conversionValue));
    // Counted against the spend days: a conversion on a day with no spend row
    // is still in the totals, but does not stand in for a spend day's figure.
    // Counted separately: a day with conversions but no value (a lead export,
    // say) completes cost per conversion but not ROAS or ACoS, so neither is
    // ever taken over a value summed from part of the days.
    if (spendDays.has(campaignDayKey(fact))) {
      if (fact.conversions != null) figures.daysWithConversions += 1;
      if (fact.conversions != null && fact.conversionValue != null) {
        figures.daysWithConversionValue += 1;
      }
    }
  }
  const list = [...byCampaign.values()]
    .filter((c) => c.days > 0 || c.conversions != null)
    .map((c) => ({
      ...c,
      spend: round4(c.spend),
      conversions: round4(c.conversions),
      conversionValue: round4(c.conversionValue),
    }))
    .sort((a, b) => (b.spend ?? -1) - (a.spend ?? -1));
  const distinct = [...new Set(dates)].sort();
  return {
    campaigns: list,
    conversionBasis: basis,
    daysHeld: distinct.length,
    firstDate: distinct[0] ?? null,
    lastDate: distinct[distinct.length - 1] ?? null,
  };
}

/**
 * Pure: how many days of [from, to] fall inside any of the spans. A span
 * with `heldDays` (an import that rejected rows) covers only the days it
 * holds rows for: a day whose rows were all rejected is not covered.
 */
export function daysCoveredBySpans(
  spans: ReadonlyArray<{ from: Date | null; to: Date | null; heldDays?: ReadonlySet<number> }>,
  from: string,
  to: string,
): number {
  const start = Date.parse(from + "T00:00:00Z");
  const end = Date.parse(to + "T00:00:00Z");
  const covered = new Set<number>();
  for (const span of spans) {
    if (!span.from || !span.to) continue;
    const a = Math.max(start, span.from.getTime());
    const b = Math.min(end, span.to.getTime());
    for (let t = a; t <= b; t += 86_400_000) {
      if (!span.heldDays || span.heldDays.has(t)) covered.add(t);
    }
  }
  return covered.size;
}

export function totalsOf(campaigns: readonly CampaignFigures[]): AccountPerformance["totals"] {
  let total: AccountPerformance["totals"] = {
    spend: null,
    impressions: null,
    clicks: null,
    daysWithImpressions: 0,
    daysWithClicks: 0,
    daysWithConversions: 0,
    daysWithConversionValue: 0,
    conversions: null,
    conversionValue: null,
    days: 0,
  };
  for (const c of campaigns) {
    total = {
      spend: add(total.spend, c.spend),
      impressions: add(total.impressions, c.impressions),
      clicks: add(total.clicks, c.clicks),
      daysWithImpressions: total.daysWithImpressions + c.daysWithImpressions,
      daysWithClicks: total.daysWithClicks + c.daysWithClicks,
      daysWithConversions: total.daysWithConversions + c.daysWithConversions,
      daysWithConversionValue: total.daysWithConversionValue + c.daysWithConversionValue,
      conversions: add(total.conversions, c.conversions),
      conversionValue: add(total.conversionValue, c.conversionValue),
      // Campaign-days, so the impression and click day counts compare with it.
      days: total.days + c.days,
    };
  }
  return {
    ...total,
    spend: round4(total.spend),
    conversions: round4(total.conversions),
    conversionValue: round4(total.conversionValue),
  };
}

const day = (iso: string): Date => new Date(iso + "T00:00:00Z");

/** Each of the store's accounts with its campaigns' figures for the period (inclusive days). */
export async function storeAdPerformance(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<AccountPerformance[]> {
  const accounts = await prisma.adAccount.findMany({
    where: { storeId: input.storeId },
    orderBy: [{ platform: "asc" }, { externalId: "asc" }],
    select: {
      id: true,
      platform: true,
      externalId: true,
      name: true,
      currency: true,
      campaigns: {
        select: {
          id: true,
          externalId: true,
          name: true,
          campaignType: true,
          status: true,
          brandClass: true,
        },
      },
    },
  });
  const range = { gte: day(input.from), lte: day(input.to) };
  const run = { select: { id: true, status: true, confirmedAt: true } } as const;
  const results: AccountPerformance[] = [];
  for (const account of accounts) {
    const where = { adAccountId: account.id, date: range, importRun: { status: "confirmed" } };
    const [daily, conversions, last] = await Promise.all([
      prisma.adCampaignDaily.findMany({
        where,
        select: {
          adCampaignId: true,
          date: true,
          spend: true,
          impressions: true,
          clicks: true,
          importRun: run,
        },
      }),
      prisma.adConversionDaily.findMany({
        where,
        select: {
          adCampaignId: true,
          date: true,
          conversionAction: true,
          conversions: true,
          conversionValue: true,
          importRun: run,
        },
      }),
      prisma.marketingImportRun.findFirst({
        where: { adAccountId: account.id, status: "confirmed", grain: "campaign_daily" },
        orderBy: { confirmedAt: "desc" },
        select: { confirmedAt: true },
      }),
    ]);
    const spans = await prisma.marketingImportRun.findMany({
      where: {
        adAccountId: account.id,
        status: "confirmed",
        grain: "campaign_daily",
        dateFrom: { lte: range.lte },
        dateTo: { gte: range.gte },
      },
      select: { id: true, dateFrom: true, dateTo: true, rowsRejected: true },
    });
    // Days each import holds rows for within the period, used only for an
    // import that rejected rows: a day whose rows were all rejected is a gap.
    const heldByRun = new Map<string, Set<number>>();
    for (const f of daily) {
      const held = heldByRun.get(f.importRun.id) ?? new Set<number>();
      held.add(f.date.getTime());
      heldByRun.set(f.importRun.id, held);
    }
    const summary = summariseCampaigns(
      account.campaigns,
      daily.map((f) => ({ ...f, run: f.importRun })),
      conversions.map((f) => ({ ...f, run: f.importRun })),
    );
    results.push({
      adAccountId: account.id,
      platform: account.platform,
      externalId: account.externalId,
      name: account.name,
      currency: account.currency,
      campaigns: summary.campaigns,
      totals: totalsOf(summary.campaigns),
      conversionBasis: summary.conversionBasis,
      daysHeld: summary.daysHeld,
      daysCovered: daysCoveredBySpans(
        spans.map((r) => ({
          from: r.dateFrom,
          to: r.dateTo,
          ...(r.rowsRejected > 0 ? { heldDays: heldByRun.get(r.id) ?? new Set<number>() } : {}),
        })),
        input.from,
        input.to,
      ),
      rowsRejected: spans.reduce((n, r) => n + r.rowsRejected, 0),
      firstDate: summary.firstDate,
      lastDate: summary.lastDate,
      lastConfirmedAt: last?.confirmedAt ?? null,
    });
  }
  return results;
}

/** Accounts and their recent imports, for the import page and Data Health. */
export async function listAdAccountsWithRuns(storeId?: string) {
  return prisma.adAccount.findMany({
    where: storeId ? { storeId } : undefined,
    orderBy: [{ storeId: "asc" }, { platform: "asc" }],
    select: {
      id: true,
      storeId: true,
      platform: true,
      externalId: true,
      name: true,
      currency: true,
      timeZone: true,
      store: { select: { name: true } },
      importRuns: {
        orderBy: { createdAt: "desc" },
        take: 20,
        select: {
          id: true,
          fileName: true,
          grain: true,
          status: true,
          dateFrom: true,
          dateTo: true,
          rowsStored: true,
          rowsRejected: true,
          createdAt: true,
          confirmedAt: true,
          reversedAt: true,
          reverseReason: true,
        },
      },
    },
  });
}

/** One import with its preview, for the confirmation screen. */
export async function getImportRun(id: string) {
  return prisma.marketingImportRun.findUnique({
    where: { id },
    select: {
      id: true,
      status: true,
      fileName: true,
      grain: true,
      preview: true,
      createdAt: true,
      confirmedAt: true,
      adAccount: {
        select: { id: true, platform: true, externalId: true, name: true, currency: true },
      },
      store: { select: { name: true } },
    },
  });
}
