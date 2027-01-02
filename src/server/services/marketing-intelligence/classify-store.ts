/**
 * Each of a store's campaigns classified over the trailing 30 days (docs/49
 * §5a D-6, §11). Reads only; shared by the campaigns view and the campaigns
 * export so both say the same thing.
 */
import { classifyCampaign, type Classification } from "./classify";
import { resolvePeriod } from "./period";
import { storeAdPerformance, type AccountPerformance } from "./reads";
import { storeTargetsInForce, targetsForCampaign } from "./targets";

export type StoreClassifications = { read: boolean; byCampaign: Map<string, Classification> };

/**
 * Each campaign's classification over the trailing 30 days, keyed by its id.
 * Reads the window's figures (the shown ones when the period is that window)
 * and the targets in force; a failed read leaves campaigns unclassified with
 * the reason, never guessed.
 */
export async function classifyStoreCampaigns(
  storeId: string,
  now: Date,
  period: { from: string; to: string },
  shown: readonly AccountPerformance[],
): Promise<StoreClassifications> {
  const window = resolvePeriod({ period: "30d" }, now);
  const out = new Map<string, Classification>();
  try {
    const [accounts, targets] = await Promise.all([
      window.from === period.from && window.to === period.to
        ? Promise.resolve(shown)
        : storeAdPerformance({ storeId, from: window.from, to: window.to }),
      storeTargetsInForce({ storeId, from: window.from, to: window.to }),
    ]);
    for (const account of accounts) {
      for (const campaign of account.campaigns) {
        out.set(
          campaign.adCampaignId,
          classifyCampaign({
            campaign,
            windowDaysCovered: account.daysCovered,
            rowsRejected: account.rowsRejected,
            targets: targetsForCampaign(targets, {
              adCampaignId: campaign.adCampaignId,
              platform: account.platform,
              currency: account.currency,
            }),
          }),
        );
      }
    }
    return { read: true, byCampaign: out };
  } catch (error) {
    console.warn("marketing-intelligence: campaign classification read failed", error);
    return { read: false, byCampaign: out };
  }
}
