import { beforeEach, describe, expect, it, vi } from "vitest";

const mocks = vi.hoisted(() => ({
  accountsByStore: {} as Record<string, unknown[] | Error>,
  calls: [] as string[],
  inFlight: 0,
  overlapped: false,
  heldThrough: new Date("2099-01-01T00:00:00Z") as Date | null,
}));

vi.mock("@/server/services/product-intelligence", () => ({
  listIntelligenceStores: async () => [
    { id: "s-none", name: "No ads" },
    { id: "s-broken", name: "Broken" },
    { id: "s-ok", name: "Running" },
  ],
}));
vi.mock("./reads", () => ({
  storeAdPerformance: async ({ storeId }: { storeId: string }) => {
    // Fails the test if two stores are ever read at once.
    mocks.inFlight += 1;
    if (mocks.inFlight > 1) mocks.overlapped = true;
    await new Promise((resolve) => setTimeout(resolve, 5));
    mocks.inFlight -= 1;
    mocks.calls.push(`read:${storeId}`);
    const v = mocks.accountsByStore[storeId];
    if (v instanceof Error) throw v;
    return v ?? [];
  },
}));
vi.mock("./health", () => ({
  ordersHeldThrough: async () => mocks.heldThrough,
}));
vi.mock("@/server/services/sales-intelligence/net-sales", () => ({
  getNetSales: async () => ({ netSales: 10_000, orderCount: 100, coverage: 1 }),
}));
vi.mock("./classify-store", () => ({
  classifyStoreCampaigns: async () => ({
    read: true,
    byCampaign: new Map([["c1", { kind: "wasted_spend", label: "Wasted spend", reason: "r" }]]),
  }),
}));

import { loadMarketingSummary } from "./dashboard-summary";

const account = {
  adAccountId: "a1",
  platform: "google_ads",
  externalId: "123",
  name: "Main",
  currency: "CAD",
  campaigns: [
    {
      adCampaignId: "c1",
      externalId: "1",
      name: "Gloves",
      campaignType: null,
      status: null,
      brandClass: "unknown",
      spend: 500,
      impressions: 1000,
      clicks: 50,
      daysWithImpressions: 30,
      daysWithClicks: 30,
      daysWithConversions: 30,
      daysWithConversionValue: 30,
      conversions: 0,
      conversionValue: 0,
      days: 30,
    },
  ],
  totals: {
    spend: 500,
    impressions: 1000,
    clicks: 50,
    daysWithImpressions: 30,
    daysWithClicks: 30,
    daysWithConversions: 30,
    daysWithConversionValue: 30,
    conversions: 0,
    conversionValue: 0,
    days: 30,
  },
  conversionBasis: ["reported_total"],
  daysHeld: 30,
  daysCovered: 30,
  rowsRejected: 0,
  firstDate: null,
  lastDate: null,
  lastConfirmedAt: null,
};

beforeEach(() => {
  mocks.calls = [];
  mocks.inFlight = 0;
  mocks.overlapped = false;
  mocks.heldThrough = new Date("2099-01-01T00:00:00Z");
});

describe("loadMarketingSummary", () => {
  it("reads each store in turn and never shows a zero it does not know", async () => {
    mocks.accountsByStore = { "s-broken": new Error("db down"), "s-ok": [account] };
    const summary = await loadMarketingSummary(new Date("2027-01-15T12:00:00Z"));
    expect(summary).toMatchObject({ from: "2026-12-16", to: "2027-01-14" });
    expect(mocks.calls).toEqual(["read:s-none", "read:s-broken", "read:s-ok"]);
    expect(mocks.overlapped).toBe(false);
    const [none, broken, ok] = summary.stores;
    expect(none).toMatchObject({ accounts: 0, worklist: 0, spend: { kind: "unavailable" } });
    expect(broken).toMatchObject({
      read: false,
      accounts: 0,
      worklist: null,
      spend: { kind: "unavailable", note: "Could not be read just now" },
    });
    expect(ok).toMatchObject({ accounts: 1, worklist: 1, spend: { kind: "value", value: 500 } });
    // 500 of spend on 10,000 of net sales.
    expect(ok!.tacos).toMatchObject({ kind: "value", value: 0.05 });
  });

  it("when every store fails, the load fails, so nothing false is cached", async () => {
    mocks.accountsByStore = {
      "s-none": new Error("down"),
      "s-broken": new Error("down"),
      "s-ok": new Error("down"),
    };
    await expect(loadMarketingSummary(new Date("2027-01-15T12:00:00Z"))).rejects.toThrow(
      /could be read/,
    );
  });

  it("with no successful order sync, TACoS is withheld, spend still shown", async () => {
    mocks.accountsByStore = { "s-ok": [account] };
    mocks.heldThrough = null;
    const summary = await loadMarketingSummary(new Date("2027-01-15T12:00:00Z"));
    const ok = summary.stores.find((s) => s.storeId === "s-ok")!;
    expect(ok.spend).toMatchObject({ kind: "value", value: 500 });
    expect(ok.tacos).toMatchObject({ kind: "unavailable", reason: "not_connected" });
  });
});
