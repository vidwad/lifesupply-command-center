/**
 * Brand and non-brand campaigns (MI-04g, docs/49 §17).
 *
 * A brand campaign bids on the store's own name; its returns mostly come from
 * people already looking for the store, so its ROAS flatters advertising as a
 * whole. Each campaign carries a brand class (brand, non-brand, mixed, or
 * unknown until a person labels it). This module suggests a label from the
 * campaign's name, records a person's labels (writing only the campaign's
 * brand class and the audit log), and splits a store's figures by class.
 * Nothing here reaches an advertising account.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { actual, missing, type Figure } from "@/server/services/product-intelligence/metrics";

import type { AccountPerformance } from "./reads";

export const BRAND_CLASSES = {
  brand: "Brand",
  non_brand: "Non-brand",
  mixed: "Mixed",
  unknown: "Unknown",
} as const;
export type BrandClass = keyof typeof BRAND_CLASSES;

/** A name's words: split on spaces, underscores, dashes, bars, slashes and dots. */
const words = (name: string) =>
  name
    .toLowerCase()
    .split(/[\s_\-|/.:,()[\]]+/)
    .filter(Boolean);

const NON_BRAND_TOKENS = new Set(["nonbrand", "nb", "generic", "prospecting", "prospect"]);

/**
 * Pure: a suggested class from the campaign's name, or null when the name
 * says nothing clear. Only an explicit word counts: "non-brand", "NB" or
 * "generic" suggests non-brand; "brand" or "branded" suggests brand, unless
 * it is "brand awareness" (reach, not bidding on the store's name). A name
 * that merely starts with the store's name suggests nothing, because many
 * accounts prefix every campaign that way.
 */
export function suggestBrandClass(name: string): BrandClass | null {
  const w = words(name);
  const joined = ` ${w.join(" ")} `;
  if (w.some((t) => NON_BRAND_TOKENS.has(t)) || / non brand /.test(joined)) return "non_brand";
  if (/ brand awareness /.test(joined) || w.includes("competitor")) return null;
  if (w.includes("brand") || w.includes("branded")) return "brand";
  return null;
}

export class BrandLabelError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "BrandLabelError";
  }
}

/** The store's campaigns with their class and a suggestion, for the labelling page. */
export async function listCampaignLabels(storeId: string) {
  const campaigns = await prisma.adCampaign.findMany({
    where: { adAccount: { storeId } },
    select: {
      id: true,
      name: true,
      externalId: true,
      brandClass: true,
      adAccount: { select: { platform: true, name: true, externalId: true } },
    },
    orderBy: [{ brandClass: "desc" }, { name: "asc" }],
    take: LABEL_PAGE_SIZE + 1,
  });
  const truncated = campaigns.length > LABEL_PAGE_SIZE;
  const rows = campaigns.slice(0, LABEL_PAGE_SIZE).map((c) => ({
    id: c.id,
    name: c.name,
    externalId: c.externalId,
    brandClass: (Object.hasOwn(BRAND_CLASSES, c.brandClass)
      ? c.brandClass
      : "unknown") as BrandClass,
    suggestion: suggestBrandClass(c.name),
    platform: c.adAccount.platform,
    account: c.adAccount.name ?? c.adAccount.externalId,
  }));
  return { campaigns: rows, truncated };
}

/** The most campaigns the labelling page lists at once. */
export const LABEL_PAGE_SIZE = 1000;

/**
 * Records a person's labels for a store's campaigns. Each label carries the
 * class the person's page showed (`was`); if the campaign has changed since,
 * someone else labelled it meanwhile and the save is refused, so a stale page
 * can never undo another person's label. Only campaigns of that store, only
 * the four classes; all changes are written together or not at all. Returns
 * how many changed.
 */
export async function setCampaignBrandClasses(args: {
  actorUserId: string;
  storeId: string;
  labels: readonly { adCampaignId: string; brandClass: string; was: string }[];
}): Promise<number> {
  // The last value for a campaign wins if a form repeats it.
  const byId = new Map(args.labels.map((l) => [l.adCampaignId, l]));
  const labels = [...byId.values()].filter((l) => l.brandClass !== l.was);
  for (const l of labels) {
    if (!Object.hasOwn(BRAND_CLASSES, l.brandClass)) {
      throw new BrandLabelError("Choose brand, non-brand, mixed or unknown for each campaign.");
    }
  }
  if (labels.length === 0) return 0;
  const ids = labels.map((l) => l.adCampaignId);
  const current = await prisma.adCampaign.findMany({
    where: { id: { in: ids }, adAccount: { storeId: args.storeId } },
    select: { id: true, brandClass: true },
  });
  if (current.length !== ids.length) {
    throw new BrandLabelError("Some of these campaigns are not this store's.");
  }
  const before = new Map(current.map((c) => [c.id, c.brandClass]));
  const stale = labels.filter((l) => before.get(l.adCampaignId) !== l.was);
  if (stale.length) {
    throw new BrandLabelError(
      "Someone changed some of these labels since the page was opened. Nothing was saved; look again and retry.",
    );
  }
  const byClass = new Map<string, string[]>();
  for (const l of labels) {
    byClass.set(l.brandClass, [...(byClass.get(l.brandClass) ?? []), l.adCampaignId]);
  }
  await prisma.$transaction(async (tx) => {
    for (const [brandClass, group] of byClass) {
      const updated = await tx.adCampaign.updateMany({
        where: {
          id: { in: group },
          adAccount: { storeId: args.storeId },
          brandClass: { in: group.map((id) => before.get(id)!) },
        },
        data: { brandClass },
      });
      if (updated.count !== group.length) {
        throw new BrandLabelError(
          "Someone changed some of these labels a moment ago. Nothing was saved; look again and retry.",
        );
      }
    }
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.campaigns_labelled",
    entityType: "Store",
    entityId: args.storeId,
    afterData: {
      changes: labels.map((c) => ({
        adCampaignId: c.adCampaignId,
        from: before.get(c.adCampaignId),
        to: c.brandClass,
      })),
    },
  });
  return labels.length;
}

export type BrandSplitRow = {
  brandClass: BrandClass;
  campaigns: number;
  spend: Figure;
  roas: Figure;
};

/**
 * Pure: spend and platform-reported ROAS by brand class, over the accounts
 * in one currency. ROAS for a class is withheld unless every campaign in it
 * reports conversions and their value for every day it spent.
 */
export function brandSplit(
  accounts: readonly AccountPerformance[],
  currency: string,
  periodDays: number,
): BrandSplitRow[] {
  // Coverage and warnings as the platform tiles show them: the least covered
  // account in the currency sets the coverage for every row.
  const inCurrency = accounts.filter((a) => a.currency.toUpperCase() === currency.toUpperCase());
  const coverage = inCurrency.length
    ? Math.min(...inCurrency.map((a) => Math.min(1, a.daysCovered / Math.max(1, periodDays))))
    : 1;
  const rejected = inCurrency.reduce((n, a) => n + a.rowsRejected, 0);
  const notes = [
    ...(coverage < 1 ? [`Imports cover ${Math.round(coverage * 100)}% of the period's days`] : []),
    ...(rejected > 0
      ? [`The imports rejected ${rejected} rows; spend may be short (Data Health)`]
      : []),
  ];
  const groups = new Map<
    BrandClass,
    { campaigns: number; spend: number; value: number; complete: boolean; spendKnown: boolean }
  >();
  for (const account of accounts) {
    if (account.currency.toUpperCase() !== currency.toUpperCase()) continue;
    for (const c of account.campaigns) {
      const cls = (
        Object.hasOwn(BRAND_CLASSES, c.brandClass) ? c.brandClass : "unknown"
      ) as BrandClass;
      const g = groups.get(cls) ?? {
        campaigns: 0,
        spend: 0,
        value: 0,
        complete: true,
        spendKnown: true,
      };
      g.campaigns += 1;
      if (c.spend == null) g.spendKnown = false;
      else g.spend += c.spend;
      if (c.conversionValue == null || c.days === 0 || c.daysWithConversionValue < c.days) {
        g.complete = false;
      } else {
        g.value += c.conversionValue;
      }
      groups.set(cls, g);
    }
  }
  return (Object.keys(BRAND_CLASSES) as BrandClass[])
    .filter((cls) => groups.has(cls))
    .map((cls) => {
      const g = groups.get(cls)!;
      const spend = g.spendKnown
        ? actual(Math.round(g.spend * 100) / 100, notes, coverage)
        : missing("Some campaigns here have no imported spend");
      const roas = !g.spendKnown
        ? missing("Some campaigns here have no imported spend")
        : !g.complete
          ? missing("Conversion value is not reported for every day of every campaign here")
          : g.spend > 0
            ? actual(
                Math.round((g.value / g.spend) * 100) / 100,
                ["Platform-reported", ...notes],
                coverage,
              )
            : missing("No spend");
      return { brandClass: cls, campaigns: g.campaigns, spend, roas };
    });
}
