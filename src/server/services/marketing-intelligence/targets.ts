/**
 * The targets in force for a store's campaigns (docs/49 §5a, D-6). Reads only.
 *
 * Targets are kept in `marketing_targets` with a scope: a campaign (its
 * Command Center id), a channel (the platform, such as google_ads) or the
 * whole store. The most specific in force over the window wins; within a
 * scope, the newest version. A cost-per-acquisition target counts only in
 * the account's own currency; ratios carry no currency.
 */
import { prisma } from "@/server/db/client";

import { NO_TARGETS, type CampaignTargets } from "./classify";

/** The metrics read here, as stored in `marketing_targets.metric`. */
export const TARGET_METRICS = {
  roas: "roas",
  breakEvenRoas: "break_even_roas",
  cpa: "cpa",
} as const;

export type TargetRow = {
  scope: string;
  scopeRef: string | null;
  metric: string;
  value: number;
  currency: string | null;
  version: number;
  createdAt: Date;
};

const SPECIFICITY: Record<string, number> = { campaign: 3, channel: 2, store: 1 };

/** Pure: the targets for one campaign from the store's rows in force. */
export function targetsForCampaign(
  rows: readonly TargetRow[],
  campaign: { adCampaignId: string; platform: string; currency: string },
): CampaignTargets {
  const applies = (r: TargetRow) =>
    (r.scope === "campaign" && r.scopeRef === campaign.adCampaignId) ||
    (r.scope === "channel" && r.scopeRef === campaign.platform) ||
    r.scope === "store";
  const pick = (metric: string, money: boolean): number | null => {
    const candidates = rows
      .filter((r) => r.metric === metric && applies(r))
      .filter((r) => !money || r.currency?.toUpperCase() === campaign.currency.toUpperCase())
      .sort(
        (a, b) =>
          (SPECIFICITY[b.scope] ?? 0) - (SPECIFICITY[a.scope] ?? 0) ||
          b.version - a.version ||
          b.createdAt.getTime() - a.createdAt.getTime(),
      );
    const value = candidates[0]?.value;
    return value != null && Number.isFinite(value) && value > 0 ? value : null;
  };
  return {
    roas: pick(TARGET_METRICS.roas, false),
    breakEvenRoas: pick(TARGET_METRICS.breakEvenRoas, false),
    cpa: pick(TARGET_METRICS.cpa, true),
  };
}

/** The store's target rows in force on the window's last day. */
export async function storeTargetsInForce(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<TargetRow[]> {
  const rows = await prisma.marketingTarget.findMany({
    where: {
      storeId: input.storeId,
      supersededAt: null,
      metric: { in: Object.values(TARGET_METRICS) },
      // In force on the window's last day: a target that ended inside the
      // window no longer applies to it.
      periodStart: { lte: new Date(input.to + "T00:00:00Z") },
      periodEnd: { gte: new Date(input.to + "T00:00:00Z") },
    },
    orderBy: [{ version: "desc" }, { createdAt: "desc" }],
    select: {
      scope: true,
      scopeRef: true,
      metric: true,
      value: true,
      currency: true,
      version: true,
      createdAt: true,
    },
    take: 500,
  });
  return rows.map((r) => ({ ...r, value: Number(r.value) }));
}

export { NO_TARGETS };
