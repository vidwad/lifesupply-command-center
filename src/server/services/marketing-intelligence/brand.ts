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

const BRAND_WORDS = /life\s*supply|wellmart|balkowitsch|\bbrand(ed)?\b/i;
const NON_BRAND_WORDS = /non[\s_-]*brand|generic|\bnb\b|prospect/i;

/** Pure: a suggested class from the campaign's name, or null when the name says nothing. */
export function suggestBrandClass(name: string): BrandClass | null {
  if (NON_BRAND_WORDS.test(name)) return "non_brand";
  if (BRAND_WORDS.test(name)) return "brand";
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
    take: 1000,
  });
  return campaigns.map((c) => ({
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
}

/**
 * Records a person's labels for a store's campaigns. Only campaigns of that
 * store, only the four classes; a campaign already carrying the label is left
 * alone. Returns how many changed.
 */
export async function setCampaignBrandClasses(args: {
  actorUserId: string;
  storeId: string;
  labels: readonly { adCampaignId: string; brandClass: string }[];
}): Promise<number> {
  for (const l of args.labels) {
    if (!Object.hasOwn(BRAND_CLASSES, l.brandClass)) {
      throw new BrandLabelError("Choose brand, non-brand, mixed or unknown for each campaign.");
    }
  }
  const ids = [...new Set(args.labels.map((l) => l.adCampaignId))];
  if (ids.length === 0) return 0;
  const current = await prisma.adCampaign.findMany({
    where: { id: { in: ids }, adAccount: { storeId: args.storeId } },
    select: { id: true, brandClass: true },
  });
  if (current.length !== ids.length) {
    throw new BrandLabelError("Some of these campaigns are not this store's.");
  }
  const before = new Map(current.map((c) => [c.id, c.brandClass]));
  const changes = args.labels.filter((l) => before.get(l.adCampaignId) !== l.brandClass);
  for (const change of changes) {
    await prisma.adCampaign.update({
      where: { id: change.adCampaignId },
      data: { brandClass: change.brandClass },
    });
  }
  if (changes.length) {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "marketing.campaigns_labelled",
      entityType: "Store",
      entityId: args.storeId,
      afterData: {
        changes: changes.map((c) => ({
          adCampaignId: c.adCampaignId,
          from: before.get(c.adCampaignId),
          to: c.brandClass,
        })),
      },
    });
  }
  return changes.length;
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
): BrandSplitRow[] {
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
        ? actual(Math.round(g.spend * 100) / 100)
        : missing("Some campaigns here have no imported spend");
      const roas =
        !g.spendKnown || !g.complete
          ? missing("Conversion value is not reported for every day of every campaign here")
          : g.spend > 0
            ? actual(Math.round((g.value / g.spend) * 100) / 100, ["Platform-reported"])
            : missing("No spend");
      return { brandClass: cls, campaigns: g.campaigns, spend, roas };
    });
}
