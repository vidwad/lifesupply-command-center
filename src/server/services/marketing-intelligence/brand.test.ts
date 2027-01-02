import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  campaigns: [] as { id: string; storeId: string; brandClass: string }[],
  updates: [] as { id: string; brandClass: string }[],
  audits: [] as unknown[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    adCampaign: {
      findMany: async ({
        where,
      }: {
        where: { id: { in: string[] }; adAccount: { storeId: string } };
      }) =>
        db.campaigns.filter(
          (c) => where.id.in.includes(c.id) && c.storeId === where.adAccount.storeId,
        ),
      update: async ({ where, data }: { where: { id: string }; data: { brandClass: string } }) => {
        db.updates.push({ id: where.id, brandClass: data.brandClass });
      },
    },
  },
}));
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: unknown) => {
    db.audits.push(row);
  },
}));

import { brandSplit, setCampaignBrandClasses, suggestBrandClass } from "./brand";
import type { AccountPerformance, CampaignFigures } from "./reads";

beforeEach(() => {
  db.campaigns = [
    { id: "c1", storeId: "s1", brandClass: "unknown" },
    { id: "c2", storeId: "s1", brandClass: "brand" },
    { id: "other", storeId: "s2", brandClass: "unknown" },
  ];
  db.updates = [];
  db.audits = [];
});

describe("suggestBrandClass", () => {
  it("reads the store's name as brand and 'non-brand' or 'generic' as non-brand", () => {
    expect(suggestBrandClass("LifeSupply - Brand - Exact")).toBe("brand");
    expect(suggestBrandClass("Wellmart Search")).toBe("brand");
    expect(suggestBrandClass("Gloves | Non-Brand")).toBe("non_brand");
    expect(suggestBrandClass("LifeSupply NonBrand Generic")).toBe("non_brand");
    expect(suggestBrandClass("Nitrile gloves - shopping")).toBeNull();
  });
});

describe("setCampaignBrandClasses", () => {
  it("writes only the labels that change, and audits them", async () => {
    const changed = await setCampaignBrandClasses({
      actorUserId: "amy",
      storeId: "s1",
      labels: [
        { adCampaignId: "c1", brandClass: "non_brand" },
        { adCampaignId: "c2", brandClass: "brand" },
      ],
    });
    expect(changed).toBe(1);
    expect(db.updates).toEqual([{ id: "c1", brandClass: "non_brand" }]);
    expect(db.audits).toEqual([
      expect.objectContaining({
        action: "marketing.campaigns_labelled",
        afterData: { changes: [{ adCampaignId: "c1", from: "unknown", to: "non_brand" }] },
      }),
    ]);
  });

  it("refuses another store's campaign or an unknown label, writing nothing", async () => {
    await expect(
      setCampaignBrandClasses({
        actorUserId: "amy",
        storeId: "s1",
        labels: [{ adCampaignId: "other", brandClass: "brand" }],
      }),
    ).rejects.toThrow(/not this store's/);
    await expect(
      setCampaignBrandClasses({
        actorUserId: "amy",
        storeId: "s1",
        labels: [{ adCampaignId: "c1", brandClass: "competitor" }],
      }),
    ).rejects.toThrow(/brand, non-brand, mixed or unknown/);
    expect(db.updates).toEqual([]);
  });
});

describe("brandSplit", () => {
  const campaign = (over: Partial<CampaignFigures>): CampaignFigures => ({
    adCampaignId: "x",
    externalId: "1",
    name: "n",
    campaignType: null,
    status: null,
    brandClass: "brand",
    spend: 100,
    impressions: 0,
    clicks: 0,
    daysWithImpressions: 10,
    daysWithClicks: 10,
    daysWithConversions: 10,
    daysWithConversionValue: 10,
    conversions: 5,
    conversionValue: 800,
    days: 10,
    ...over,
  });
  const account = (currency: string, campaigns: CampaignFigures[]) =>
    ({ currency, campaigns }) as unknown as AccountPerformance;

  it("spend and platform ROAS by label, in one currency, in a fixed order", () => {
    const rows = brandSplit(
      [
        account("CAD", [
          campaign({ brandClass: "non_brand", spend: 300, conversionValue: 600 }),
          campaign({}),
          campaign({ brandClass: "unknown", spend: 50, conversionValue: 0 }),
        ]),
        account("USD", [campaign({ spend: 9999 })]),
      ],
      "CAD",
    );
    expect(rows.map((r) => r.brandClass)).toEqual(["brand", "non_brand", "unknown"]);
    expect(rows[0]).toMatchObject({ campaigns: 1, spend: { value: 100 }, roas: { value: 8 } });
    expect(rows[1]).toMatchObject({ spend: { value: 300 }, roas: { value: 2 } });
  });

  it("withholds ROAS for a label when any campaign lacks full value days, and unknown spend", () => {
    const rows = brandSplit(
      [
        account("CAD", [
          campaign({}),
          campaign({ daysWithConversionValue: 4 }),
          campaign({ brandClass: "non_brand", spend: null }),
        ]),
      ],
      "CAD",
    );
    expect(rows[0]!.spend).toMatchObject({ kind: "value", value: 200 });
    expect(rows[0]!.roas).toMatchObject({ kind: "unavailable" });
    expect(rows[1]!.spend).toMatchObject({ kind: "unavailable" });
  });
});

describe("the labelling action", () => {
  const action = readFileSync(
    join(__dirname, "../../../app/(dashboard)/marketing/intelligence/campaign-labels/actions.ts"),
    "utf8",
  );
  it("needs marketing.manage_targets and writes only through the service", () => {
    expect(action).toContain("requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS)");
    expect(action).toContain("setCampaignBrandClasses(");
    expect(action).not.toMatch(/prisma\.|integrations\/|fetch\(/);
  });
});
