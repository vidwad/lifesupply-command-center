/**
 * Campaign classifications (docs/49 §5a, D-6, decided January 1, 2027). Pure.
 *
 * Recommendation only: a classification names what a person should look at.
 * Nothing here, or anywhere in Marketing Intelligence, pauses a campaign,
 * changes a bid or moves a budget.
 *
 * Evaluated over the trailing 30 days ending yesterday, whatever period the
 * screen shows, so a label means the same thing on every visit. A campaign
 * is classified only on complete data: every day of the window imported, and
 * clicks and conversions reported for every day it spent. Anything less is
 * "not classified" with the reason, because a rule that acts on part of the
 * data will one day act wrongly (docs/49 §5a, coverage).
 */
import type { CampaignFigures } from "./reads";

/**
 * The D-6 thresholds. Code constants until the targets and rules page
 * (MI-04) lets an Admin change them; every label states the rule it applied.
 */
export const CLASSIFICATION_RULES = {
  windowDays: 30,
  /** Clicks with no conversion that make spend wasted. */
  wastedClicks: 30,
  /** Spend with no conversion, as a multiple of the target cost per acquisition. */
  wastedCpaMultiple: 2,
  /** Conversions needed before ROAS is judged at all. */
  minConversions: 10,
  /** ROAS this far above target makes a scale candidate (0.2 = 20%). */
  scaleAboveTarget: 0.2,
} as const;

/** Targets in force for a campaign over the window; null where none is set. */
export type CampaignTargets = {
  /** Target ROAS, a multiple. */
  roas: number | null;
  /** Break-even ROAS, a multiple (1 ÷ contribution margin). */
  breakEvenRoas: number | null;
  /** Target cost per acquisition, in the account's currency. */
  cpa: number | null;
};

export const NO_TARGETS: CampaignTargets = { roas: null, breakEvenRoas: null, cpa: null };

export type ClassificationKind =
  | "wasted_spend"
  | "below_break_even"
  | "below_target"
  | "on_track"
  | "scale_candidate"
  | "insufficient_data"
  | "no_target"
  | "not_classified";

export type Classification = {
  kind: ClassificationKind;
  label: string;
  /** The rule and the figures it applied to, in words a reader can check. */
  reason: string;
};

export const CLASSIFICATION_LABEL: Record<ClassificationKind, string> = {
  wasted_spend: "Wasted spend",
  below_break_even: "Below break-even",
  below_target: "Below target",
  on_track: "On track",
  scale_candidate: "Scale candidate",
  insufficient_data: "Insufficient data",
  no_target: "No target set",
  not_classified: "Not classified",
};

const make = (kind: ClassificationKind, reason: string): Classification => ({
  kind,
  label: CLASSIFICATION_LABEL[kind],
  reason,
});

const x = (n: number) => `${n.toFixed(2)}x`;

export function classifyCampaign(input: {
  campaign: CampaignFigures;
  /** Days of the window inside the account's confirmed spend imports. */
  windowDaysCovered: number;
  /** Rows the confirmed spend imports for the window rejected. */
  rowsRejected: number;
  targets: CampaignTargets;
}): Classification {
  const R = CLASSIFICATION_RULES;
  const c = input.campaign;
  const t = input.targets;

  if (input.windowDaysCovered < R.windowDays) {
    return make(
      "not_classified",
      `The imports cover ${input.windowDaysCovered} of the last ${R.windowDays} days`,
    );
  }
  // A rejected row may be this campaign's day while the day still counts as
  // covered, so a verdict could rest on part of the window.
  if (input.rowsRejected > 0) {
    return make(
      "not_classified",
      `The imports for these ${R.windowDays} days rejected ${input.rowsRejected} row${input.rowsRejected === 1 ? "" : "s"} (Data Health)`,
    );
  }
  if (c.spend == null || c.spend <= 0) {
    return make("not_classified", `No spend in the last ${R.windowDays} days`);
  }
  if (c.clicks == null || c.daysWithClicks < c.days) {
    return make("not_classified", "Clicks are not reported for every day with spend");
  }
  if (c.conversions == null || c.daysWithConversions < c.days) {
    return make("not_classified", "Conversions are not reported for every day with spend");
  }

  if (c.conversions === 0) {
    if (c.clicks >= R.wastedClicks) {
      return make(
        "wasted_spend",
        `${c.clicks} clicks and no conversion in ${R.windowDays} days (rule: ${R.wastedClicks} or more)`,
      );
    }
    if (t.cpa != null && t.cpa > 0 && c.spend >= R.wastedCpaMultiple * t.cpa) {
      return make(
        "wasted_spend",
        `Spend of ${R.wastedCpaMultiple} or more times the target cost per acquisition with no conversion`,
      );
    }
    return make(
      "insufficient_data",
      `No conversion yet, and fewer than ${R.wastedClicks} clicks in ${R.windowDays} days`,
    );
  }
  if (c.conversions < R.minConversions) {
    return make(
      "insufficient_data",
      `${c.conversions} conversions in ${R.windowDays} days; ROAS is judged from ${R.minConversions}`,
    );
  }
  if (c.conversionValue == null || c.daysWithConversionValue < c.days) {
    return make(
      "not_classified",
      "Conversion value is not reported for every day with spend, so ROAS cannot be judged",
    );
  }

  const roas = c.conversionValue / c.spend;
  if (t.breakEvenRoas != null && roas < t.breakEvenRoas) {
    return make(
      "below_break_even",
      `Platform-reported ROAS ${x(roas)} is under break-even ${x(t.breakEvenRoas)}`,
    );
  }
  if (t.roas != null) {
    // Compared as a ratio with a small tolerance, so exactly 20% above is in.
    if (roas / t.roas >= 1 + R.scaleAboveTarget - 1e-9) {
      return make(
        "scale_candidate",
        `Platform-reported ROAS ${x(roas)} is ${Math.round(R.scaleAboveTarget * 100)}% or more above target ${x(t.roas)}`,
      );
    }
    if (roas < t.roas) {
      return make("below_target", `Platform-reported ROAS ${x(roas)} is under target ${x(t.roas)}`);
    }
    return make("on_track", `Platform-reported ROAS ${x(roas)} meets target ${x(t.roas)}`);
  }
  return make(
    "no_target",
    `Platform-reported ROAS ${x(roas)}; no ROAS target is set for this campaign`,
  );
}
