import { describe, expect, it } from "vitest";

import { classifyCampaign, NO_TARGETS, type CampaignTargets } from "./classify";
import type { CampaignFigures } from "./reads";
import { targetsForCampaign, type TargetRow } from "./targets";

const campaign = (over: Partial<CampaignFigures> = {}): CampaignFigures => ({
  adCampaignId: "c1",
  externalId: "111",
  name: "Gloves",
  campaignType: "Search",
  status: "Enabled",
  brandClass: "non_brand",
  spend: 500,
  impressions: 20_000,
  clicks: 400,
  daysWithImpressions: 30,
  daysWithClicks: 30,
  daysWithConversions: 30,
  daysWithConversionValue: 30,
  conversions: 20,
  conversionValue: 2000,
  days: 30,
  ...over,
});

const classify = (
  c: Partial<CampaignFigures>,
  targets: CampaignTargets = NO_TARGETS,
  days = 30,
  rowsRejected = 0,
) => classifyCampaign({ campaign: campaign(c), windowDaysCovered: days, rowsRejected, targets });

describe("classifyCampaign (D-6)", () => {
  it("classifies only on complete data", () => {
    expect(classify({}, NO_TARGETS, 29)).toMatchObject({
      kind: "not_classified",
      reason: expect.stringMatching(/29 of the last 30 days/),
    });
    expect(classify({ spend: null }).kind).toBe("not_classified");
    expect(classify({ spend: 0 }).kind).toBe("not_classified");
    expect(classify({ daysWithClicks: 29 }).kind).toBe("not_classified");
    expect(classify({ conversions: null }).kind).toBe("not_classified");
    expect(classify({ daysWithConversions: 20 }).kind).toBe("not_classified");
    expect(classify({ daysWithConversionValue: 20 })).toMatchObject({
      kind: "not_classified",
      reason: expect.stringMatching(/Conversion value is not reported/),
    });
    // A lead export (conversions, no value) still shows wasted spend.
    expect(
      classify({ conversions: 0, conversionValue: null, daysWithConversionValue: 0, clicks: 40 })
        .kind,
    ).toBe("wasted_spend");
  });

  it("rejected rows in the window's imports leave every campaign unclassified", () => {
    expect(
      classify({ conversions: 0, conversionValue: 0, clicks: 60 }, NO_TARGETS, 30, 2),
    ).toMatchObject({ kind: "not_classified", reason: expect.stringMatching(/rejected 2 rows/) });
  });

  it("exactly 20% above target is a scale candidate despite floating point", () => {
    // 1.5 x 1.2 is 1.7999999999999998 in floating point.
    expect(
      classify({ conversionValue: 900, spend: 500 }, { roas: 1.5, breakEvenRoas: null, cpa: null })
        .kind,
    ).toBe("scale_candidate");
  });

  it("wasted spend: 30 clicks with no conversion, or twice the target CPA", () => {
    expect(classify({ conversions: 0, conversionValue: 0, clicks: 30 })).toMatchObject({
      kind: "wasted_spend",
      reason: expect.stringMatching(/30 clicks and no conversion/),
    });
    expect(classify({ conversions: 0, conversionValue: 0, clicks: 29 }).kind).toBe(
      "insufficient_data",
    );
    const cpa = { ...NO_TARGETS, cpa: 100 };
    expect(classify({ conversions: 0, conversionValue: 0, clicks: 10, spend: 200 }, cpa).kind).toBe(
      "wasted_spend",
    );
    expect(classify({ conversions: 0, conversionValue: 0, clicks: 10, spend: 199 }, cpa).kind).toBe(
      "insufficient_data",
    );
  });

  it("fewer than 10 conversions is insufficient data, never good or bad", () => {
    const t = { roas: 2, breakEvenRoas: 3, cpa: null };
    expect(classify({ conversions: 9, conversionValue: 100 }, t).kind).toBe("insufficient_data");
  });

  it("judges ROAS against break-even first, then the target", () => {
    // ROAS 4.00x on 20 conversions.
    expect(classify({}, { roas: null, breakEvenRoas: 5, cpa: null }).kind).toBe("below_break_even");
    expect(classify({}, { roas: 5, breakEvenRoas: 2, cpa: null }).kind).toBe("below_target");
    expect(classify({}, { roas: 4, breakEvenRoas: 2, cpa: null }).kind).toBe("on_track");
    expect(classify({}, { roas: 3.3, breakEvenRoas: null, cpa: null }).kind).toBe(
      "scale_candidate",
    );
    expect(classify({}, { roas: 3.4, breakEvenRoas: null, cpa: null }).kind).toBe("on_track");
  });

  it("no target set says so with the platform-reported ROAS", () => {
    expect(classify({})).toMatchObject({
      kind: "no_target",
      label: "No target set",
      reason: expect.stringMatching(/Platform-reported ROAS 4\.00x/),
    });
    expect(classify({ conversionValue: null }).kind).toBe("not_classified");
  });
});

describe("targetsForCampaign", () => {
  const row = (over: Partial<TargetRow>): TargetRow => ({
    scope: "store",
    scopeRef: null,
    metric: "roas",
    value: 3,
    currency: null,
    version: 1,
    createdAt: new Date("2026-12-01"),
    ...over,
  });
  const c = { adCampaignId: "c1", platform: "google_ads", currency: "CAD" };

  it("the most specific scope wins, then the newest version", () => {
    const rows = [
      row({ value: 3 }),
      row({ scope: "channel", scopeRef: "google_ads", value: 4 }),
      row({ scope: "campaign", scopeRef: "c1", value: 5 }),
      row({ scope: "campaign", scopeRef: "c2", value: 9 }),
    ];
    expect(targetsForCampaign(rows, c).roas).toBe(5);
    expect(targetsForCampaign(rows.slice(0, 2), c).roas).toBe(4);
    expect(targetsForCampaign([row({ value: 3 }), row({ value: 3.5, version: 2 })], c).roas).toBe(
      3.5,
    );
    expect(targetsForCampaign([row({ scope: "channel", scopeRef: "microsoft_ads" })], c).roas).toBe(
      null,
    );
  });

  it("a CPA target counts only in the account's currency; a non-positive value is none", () => {
    expect(targetsForCampaign([row({ metric: "cpa", value: 40, currency: "USD" })], c).cpa).toBe(
      null,
    );
    expect(targetsForCampaign([row({ metric: "cpa", value: 40, currency: "cad" })], c).cpa).toBe(
      40,
    );
    expect(
      targetsForCampaign([row({ metric: "break_even_roas", value: 0 })], c).breakEvenRoas,
    ).toBe(null);
  });
});
