import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({
  tasks: [] as {
    id: string;
    title: string;
    sourceId: string;
    status: string;
    sourceType: string;
  }[],
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    task: {
      findMany: async ({
        where,
      }: {
        where: { sourceType: string; sourceId: { in: string[] }; status: { notIn: string[] } };
      }) =>
        db.tasks.filter(
          (t) =>
            t.sourceType === where.sourceType &&
            where.sourceId.in.includes(t.sourceId) &&
            !where.status.notIn.includes(t.status),
        ),
    },
  },
}));

import type { Classification, ClassificationKind } from "./classify";
import type { AccountPerformance, CampaignFigures } from "./reads";
import { buildWorklist, openWorklistTasks, WORKLIST_TASK_SOURCE, worklistKey } from "./worklist";

const campaign = (id: string, spend: number | null): CampaignFigures => ({
  adCampaignId: id,
  externalId: `x-${id}`,
  name: `Campaign ${id}`,
  campaignType: null,
  status: null,
  brandClass: "unknown",
  spend,
  impressions: 0,
  clicks: 0,
  daysWithImpressions: 30,
  daysWithClicks: 30,
  daysWithConversions: 30,
  daysWithConversionValue: 30,
  conversions: 0,
  conversionValue: 0,
  days: 30,
});

const account = (campaigns: CampaignFigures[]) =>
  ({
    adAccountId: "a1",
    platform: "google_ads",
    externalId: "123",
    name: "Main",
    currency: "CAD",
    campaigns,
  }) as unknown as AccountPerformance;

const label = (kind: ClassificationKind): Classification => ({ kind, label: kind, reason: "r" });

describe("buildWorklist", () => {
  it("keeps only what calls for attention, most urgent first, then by spend", () => {
    const items = buildWorklist(
      [
        account([
          campaign("scale", 900),
          campaign("wasteSmall", 50),
          campaign("below", 300),
          campaign("wasteBig", 500),
          campaign("ok", 1000),
          campaign("thin", 800),
          campaign("breakEven", 10),
        ]),
      ],
      new Map([
        ["scale", label("scale_candidate")],
        ["wasteSmall", label("wasted_spend")],
        ["below", label("below_target")],
        ["wasteBig", label("wasted_spend")],
        ["ok", label("on_track")],
        ["thin", label("insufficient_data")],
        ["breakEven", label("below_break_even")],
      ]),
    );
    expect(items.map((i) => i.adCampaignId)).toEqual([
      "wasteBig",
      "wasteSmall",
      "breakEven",
      "below",
      "scale",
    ]);
    expect(items[0]).toMatchObject({
      key: worklistKey("wasteBig", "wasted_spend"),
      priority: "high",
      accountLabel: "Google Ads Main",
    });
    expect(items.find((i) => i.adCampaignId === "below")!.priority).toBe("medium");
  });

  it("a campaign with no classification, or none that calls for action, is left out", () => {
    expect(buildWorklist([account([campaign("c", 10)])], new Map())).toEqual([]);
    expect(
      buildWorklist([account([campaign("c", 10)])], new Map([["c", label("no_target")]])),
    ).toEqual([]);
  });
});

describe("openWorklistTasks", () => {
  it("finds the open task for an item; completed or cancelled ones do not count", async () => {
    db.tasks = [
      {
        id: "t1",
        title: "a",
        sourceId: "c1:wasted_spend",
        status: "open",
        sourceType: WORKLIST_TASK_SOURCE,
      },
      {
        id: "t2",
        title: "b",
        sourceId: "c2:wasted_spend",
        status: "completed",
        sourceType: WORKLIST_TASK_SOURCE,
      },
      { id: "t3", title: "c", sourceId: "c3:wasted_spend", status: "open", sourceType: "manual" },
    ];
    const open = await openWorklistTasks(["c1:wasted_spend", "c2:wasted_spend", "c3:wasted_spend"]);
    expect([...open.keys()]).toEqual(["c1:wasted_spend"]);
    expect(await openWorklistTasks([])).toEqual(new Map());
  });
});

describe("the create-task action", () => {
  const action = readFileSync(
    join(__dirname, "../../../app/(dashboard)/marketing/intelligence/worklist-actions.ts"),
    "utf8",
  );

  it("needs tasks.create and marketing.view, and works the item out again on the server", () => {
    expect(action).toContain("requirePermission(PERMISSIONS.TASKS_CREATE)");
    expect(action).toContain("PERMISSIONS.MARKETING_VIEW");
    expect(action).toContain("buildWorklist(accounts, byCampaign).find((i) => i.key === key)");
    // A failed read is said so, never taken for "no longer calls for attention".
    expect(action).toContain("The figures could not be read just now");
    expect(action).toContain("openWorklistTasks([item.key])");
  });

  it("writes only a task, through the tasks service, and calls no platform", () => {
    expect(action).toContain("createTask(");
    expect(action).not.toMatch(/prisma\.|integrations\/|fetch\(|inngest/);
  });
});
