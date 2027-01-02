/**
 * The Marketing Intelligence worklist (MI-04d, docs/49 §14). The campaigns
 * whose classification over the trailing 30 days calls for a person to look,
 * most urgent first, each with a suggested next step and the task already
 * open for it, if any.
 *
 * Recommendation only: nothing here changes an advertising account. A person
 * may turn an item into a Command Center task (docs/49 §5a, automation
 * readiness: classify, recommend, a person approves and acts).
 */
import { prisma } from "@/server/db/client";

import type { Classification, ClassificationKind } from "./classify";
import { PLATFORM_LABEL } from "./overview";
import type { AccountPerformance, CampaignFigures } from "./reads";

/** Tasks created from a worklist item carry this source type. */
export const WORKLIST_TASK_SOURCE = "marketing_classification";

const ACTIONABLE: Partial<
  Record<ClassificationKind, { rank: number; priority: "high" | "medium"; nextStep: string }>
> = {
  wasted_spend: {
    rank: 1,
    priority: "high",
    nextStep:
      "Check the search terms and the landing page; consider tightening the targeting or pausing the campaign in the ad account.",
  },
  below_break_even: {
    rank: 2,
    priority: "high",
    nextStep:
      "Review bids, the products advertised and their margin; lower spend or lift ROAS until it clears break-even.",
  },
  below_target: {
    rank: 3,
    priority: "medium",
    nextStep: "Review search terms, bids and the landing page against the target.",
  },
  scale_candidate: {
    rank: 4,
    priority: "medium",
    nextStep:
      "Consider more budget if impression share is lost to budget; check stock and margin first.",
  },
};

export type WorklistItem = {
  key: string;
  adCampaignId: string;
  campaignName: string;
  campaignExternalId: string;
  accountLabel: string;
  currency: string;
  spend: number | null;
  classification: Classification;
  priority: "high" | "medium";
  nextStep: string;
};

/** The task source id for an item: the campaign and the classification. */
export const worklistKey = (adCampaignId: string, kind: ClassificationKind) =>
  `${adCampaignId}:${kind}`;

/** Pure: the actionable campaigns, most urgent first, then by spend. */
export function buildWorklist(
  accounts: readonly AccountPerformance[],
  byCampaign: ReadonlyMap<string, Classification>,
): WorklistItem[] {
  const items: (WorklistItem & { rank: number })[] = [];
  for (const account of accounts) {
    for (const campaign of account.campaigns as readonly CampaignFigures[]) {
      const classification = byCampaign.get(campaign.adCampaignId);
      const rule = classification ? ACTIONABLE[classification.kind] : undefined;
      if (!classification || !rule) continue;
      items.push({
        key: worklistKey(campaign.adCampaignId, classification.kind),
        adCampaignId: campaign.adCampaignId,
        campaignName: campaign.name,
        campaignExternalId: campaign.externalId,
        accountLabel: `${PLATFORM_LABEL[account.platform] ?? account.platform} ${account.name ?? account.externalId}`,
        currency: account.currency,
        spend: campaign.spend,
        classification,
        priority: rule.priority,
        nextStep: rule.nextStep,
        rank: rule.rank,
      });
    }
  }
  return items
    .sort((a, b) => a.rank - b.rank || (b.spend ?? -1) - (a.spend ?? -1))
    .map(({ rank: _rank, ...item }) => item);
}

/** The open tasks already created for these items, keyed by item. */
export async function openWorklistTasks(
  keys: readonly string[],
): Promise<Map<string, { id: string; title: string }>> {
  if (keys.length === 0) return new Map();
  const tasks = await prisma.task.findMany({
    where: {
      sourceType: WORKLIST_TASK_SOURCE,
      sourceId: { in: [...keys] },
      status: { notIn: ["completed", "cancelled"] },
    },
    select: { id: true, title: true, sourceId: true },
    orderBy: { createdAt: "desc" },
    take: 500,
  });
  const out = new Map<string, { id: string; title: string }>();
  for (const task of tasks) {
    if (task.sourceId && !out.has(task.sourceId)) {
      out.set(task.sourceId, { id: task.id, title: task.title });
    }
  }
  return out;
}
