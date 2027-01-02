/**
 * Advertised spend and returns by product tier (MI-04i, docs/49 §21). Pure.
 *
 * From the period's product-item figures (§19), the items matched to a
 * product are grouped by that product's approved tier, per currency (never
 * added across currencies), and compared with the tier's target ROAS and
 * break-even ROAS in force (set on the targets page, scope "Product tier").
 * The same rules as the campaign classifications (§11) apply: ROAS only when
 * every item in the group reports conversions and their value for every day,
 * a verdict only from ten conversions, and none unless product-item imports
 * cover every day of the period. Verdicts compare the unrounded ROAS.
 * Suggested, ambiguous, unmatched and "not a store product" items are left
 * out. Recommendation only.
 */
import { CLASSIFICATION_RULES } from "./classify";
import type { ItemPerformance } from "./items";
import { TARGET_METRICS, type TargetRow } from "./targets";
import { TIERS, type Tier } from "./tiers";

export type TierVerdict =
  | "below_break_even"
  | "below_target"
  | "on_target"
  | "above_target"
  | "insufficient_data"
  | "no_target"
  | "roas_unknown"
  | "no_spend"
  | "partly_imported";

export const TIER_VERDICT_LABEL: Record<TierVerdict, string> = {
  below_break_even: "Below break-even",
  below_target: "Below target",
  on_target: "On target",
  above_target: "20% or more above target",
  insufficient_data: "Insufficient data",
  no_target: "No target set",
  roas_unknown: "ROAS not known for every day",
  no_spend: "No spend",
  partly_imported: "Period not fully imported",
};

export type TierRow = {
  /** A to E, or null for matched products with no approved tier. */
  tier: Tier | null;
  currency: string;
  /** Distinct store products (one product may be advertised as several items). */
  products: number;
  spend: number;
  conversions: number | null;
  conversionValue: number | null;
  roas: number | null;
  targetRoas: number | null;
  breakEvenRoas: number | null;
  verdict: TierVerdict;
};

const pickTarget = (rows: readonly TargetRow[], tier: Tier, metric: string): number | null => {
  const found = rows
    .filter((r) => r.scope === "tier" && r.scopeRef === tier && r.metric === metric)
    .sort((a, b) => b.version - a.version || b.createdAt.getTime() - a.createdAt.getTime())[0];
  return found && found.value > 0 ? found.value : null;
};

export function tierSummary(
  items: readonly ItemPerformance[],
  targets: readonly TargetRow[],
  coverage: { daysCovered: number; periodDays: number },
): TierRow[] {
  const fullyImported = coverage.periodDays > 0 && coverage.daysCovered >= coverage.periodDays;
  type Group = {
    tier: Tier | null;
    currency: string;
    products: Set<string>;
    spend: number;
    conversions: number | null;
    value: number;
    complete: boolean;
  };
  const groups = new Map<string, Group>();
  for (const item of items) {
    if (item.match.kind !== "matched" || !item.product) continue;
    const tier = item.product.tier;
    const key = `${tier ?? "-"}|${item.currency}`;
    const g = groups.get(key) ?? {
      tier,
      currency: item.currency,
      products: new Set<string>(),
      spend: 0,
      conversions: null,
      value: 0,
      complete: true,
    };
    g.products.add(item.product.id);
    g.spend += item.spend;
    if (item.conversions != null) g.conversions = (g.conversions ?? 0) + item.conversions;
    if (item.conversionValue == null || item.daysWithValue < item.days) g.complete = false;
    else g.value += item.conversionValue;
    groups.set(key, g);
  }
  const order = (t: Tier | null) => (t ? Object.keys(TIERS).indexOf(t) : 99);
  return [...groups.values()]
    .sort((a, b) => order(a.tier) - order(b.tier) || a.currency.localeCompare(b.currency))
    .map((g) => {
      const exact = g.complete && g.spend > 0 ? g.value / g.spend : null;
      const targetRoas = g.tier ? pickTarget(targets, g.tier, TARGET_METRICS.roas) : null;
      const breakEvenRoas = g.tier
        ? pickTarget(targets, g.tier, TARGET_METRICS.breakEvenRoas)
        : null;
      let verdict: TierVerdict;
      if (g.spend <= 0) verdict = "no_spend";
      else if (exact == null) verdict = "roas_unknown";
      else if (!fullyImported) verdict = "partly_imported";
      else if ((g.conversions ?? 0) < CLASSIFICATION_RULES.minConversions) {
        verdict = "insufficient_data";
      } else if (breakEvenRoas != null && exact < breakEvenRoas) verdict = "below_break_even";
      else if (targetRoas == null) verdict = "no_target";
      else if (exact / targetRoas >= 1 + CLASSIFICATION_RULES.scaleAboveTarget - 1e-9) {
        verdict = "above_target";
      } else if (exact < targetRoas) verdict = "below_target";
      else verdict = "on_target";
      return {
        tier: g.tier,
        currency: g.currency,
        products: g.products.size,
        spend: Math.round(g.spend * 100) / 100,
        conversions: g.conversions == null ? null : Math.round(g.conversions * 100) / 100,
        conversionValue: g.complete ? Math.round(g.value * 100) / 100 : null,
        roas: exact == null ? null : Math.round(exact * 100) / 100,
        targetRoas,
        breakEvenRoas,
        verdict,
      };
    });
}
