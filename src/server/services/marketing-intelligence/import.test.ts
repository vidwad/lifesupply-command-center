/**
 * The paid-media import (MI-01): which figure counts, the campaign summary,
 * and the stage / confirm / reverse rules against an in-memory database.
 * Synthetic accounts and figures only.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

// ---------------------------------------------------------------------------
// In-memory tables: enough of Prisma for the import service.
// ---------------------------------------------------------------------------
type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  stores: [] as Row[],
  adAccount: [] as Row[],
  adCampaign: [] as Row[],
  marketingImportRun: [] as Row[],
  adCampaignDaily: [] as Row[],
  adConversionDaily: [] as Row[],
  adItemDaily: [] as Row[],
  audit: [] as Row[],
  seq: 0,
}));

vi.mock("@/server/audit", () => ({
  writeAudit: async (entry: Row) => {
    db.audit.push(entry);
  },
}));

vi.mock("@/server/db/client", () => {
  const id = () => `id${++db.seq}`;
  const matches = (row: Row, where: Row | undefined): boolean => {
    if (!where) return true;
    return Object.entries(where).every(([key, cond]) => {
      if (key === "importRun") {
        const run = db.marketingImportRun.find((r) => r.id === row.importRunId);
        return run != null && matches(run, cond as Row);
      }
      if (key === "OR") return (cond as Row[]).some((c) => matches(row, c));
      if (
        (key === "daily" || key === "conversions" || key === "items") &&
        cond &&
        typeof cond === "object"
      ) {
        const facts =
          key === "daily"
            ? db.adCampaignDaily
            : key === "items"
              ? db.adItemDaily
              : db.adConversionDaily;
        const some = (cond as { some: Row }).some;
        return facts.some((f) => f.adCampaignId === row.id && matches(f, some));
      }
      if (key === "adAccount") {
        const owner = db.adAccount.find((r) => r.id === row.adAccountId);
        return owner != null && matches(owner, cond as Row);
      }
      const value = row[key];
      if (cond && typeof cond === "object" && !(cond instanceof Date)) {
        const c = cond as Row;
        if ("in" in c) return (c.in as unknown[]).includes(value);
        if ("not" in c) return value !== c.not;
        if ("gte" in c || "lte" in c) {
          const t = (value as Date).getTime();
          return (
            (c.gte == null || t >= (c.gte as Date).getTime()) &&
            (c.lte == null || t <= (c.lte as Date).getTime())
          );
        }
      }
      return value === cond;
    });
  };
  const table = (name: keyof typeof db) => {
    const rows = () => db[name] as Row[];
    const withRun = (row: Row) => ({
      ...row,
      importRun: db.marketingImportRun.find((r) => r.id === row.importRunId),
    });
    return {
      findUnique: async ({ where }: { where: Row }) =>
        rows().find((r) => matches(r, where)) ?? null,
      findFirst: async ({ where, orderBy }: { where?: Row; orderBy?: Row }) => {
        const found = rows().filter((r) => matches(r, where));
        if (orderBy?.confirmedAt === "desc") {
          found.sort(
            (a, b) =>
              ((b.confirmedAt as Date)?.getTime() ?? 0) - ((a.confirmedAt as Date)?.getTime() ?? 0),
          );
        }
        const first = found[0] ?? null;
        return first && name === "adCampaign"
          ? { ...first, adAccount: db.adAccount.find((a) => a.id === first.adAccountId) }
          : first;
      },
      findMany: async ({ where }: { where?: Row } = {}) =>
        rows()
          .filter((r) => matches(r, where))
          .map((r) =>
            name === "adCampaignDaily" || name === "adConversionDaily" || name === "adItemDaily"
              ? withRun(r)
              : name === "adAccount"
                ? { ...r, campaigns: db.adCampaign.filter((c) => c.adAccountId === r.id) }
                : r,
          ),
      create: async ({ data }: { data: Row }) => {
        const row = { id: id(), createdAt: new Date(), ...data };
        rows().push(row);
        return row;
      },
      createMany: async ({ data, skipDuplicates }: { data: Row[]; skipDuplicates?: boolean }) => {
        let count = 0;
        for (const item of data) {
          if (
            skipDuplicates &&
            name === "adCampaign" &&
            rows().some(
              (r) => r.adAccountId === item.adAccountId && r.externalId === item.externalId,
            )
          ) {
            continue;
          }
          rows().push({ id: id(), ...item });
          count += 1;
        }
        return { count };
      },
      updateMany: async ({ where, data }: { where: Row; data: Row }) => {
        const found = rows().filter((r) => matches(r, where));
        for (const row of found) Object.assign(row, data);
        return { count: found.length };
      },
    };
  };
  const prisma = {
    store: table("stores"),
    adAccount: table("adAccount"),
    adCampaign: table("adCampaign"),
    marketingImportRun: table("marketingImportRun"),
    adCampaignDaily: table("adCampaignDaily"),
    adConversionDaily: table("adConversionDaily"),
    adItemDaily: table("adItemDaily"),
    $transaction: async (fn: (tx: unknown) => unknown) => fn(prisma),
  };
  return { prisma };
});

import { currentFacts, campaignDayKey, pendingExpired } from "./facts";
import {
  confirmAdImport,
  createAdAccount,
  decodeReport,
  discardAdImport,
  reverseAdImport,
  stageAdImport,
} from "./import";
import { storeAdPerformance, summariseCampaigns, totalsOf } from "./reads";

const REPORT = (cost1: string, cost2 = "5.00") =>
  Buffer.from(
    [
      "Day,Campaign ID,Campaign,Currency code,Cost,Impr.,Clicks,Conversions,Conv. value",
      `2026-11-01,111,Shopping A,CAD,${cost1},100,10,1,50`,
      `2026-11-02,111,Shopping A,CAD,${cost2},100,10,0,0`,
    ].join("\n"),
  );

beforeEach(() => {
  for (const key of [
    "stores",
    "adAccount",
    "adCampaign",
    "marketingImportRun",
    "adCampaignDaily",
    "adConversionDaily",
    "adItemDaily",
    "audit",
  ] as const) {
    db[key].length = 0;
  }
  db.stores.push({ id: "store1" });
});

async function account(currency = "CAD", externalId = "123-456-7890") {
  const created = await createAdAccount({
    actorUserId: "u1",
    storeId: "store1",
    platform: "google_ads",
    externalId,
    currency,
  });
  if (!created.ok) throw new Error(created.error);
  return created.id;
}

describe("which figure counts", () => {
  const run = (status: string, at: number | null) => ({
    status,
    confirmedAt: at == null ? null : new Date(at),
  });
  it("the latest confirmed run per key; pending, discarded and reversed never count", () => {
    const facts = [
      { adCampaignId: "c", date: new Date("2026-11-01"), v: 1, run: run("confirmed", 1) },
      { adCampaignId: "c", date: new Date("2026-11-01"), v: 2, run: run("confirmed", 2) },
      { adCampaignId: "c", date: new Date("2026-11-01"), v: 3, run: run("reversed", 3) },
      { adCampaignId: "c", date: new Date("2026-11-01"), v: 4, run: run("pending", null) },
      { adCampaignId: "c", date: new Date("2026-11-02"), v: 5, run: run("discarded", 5) },
    ];
    expect(currentFacts(facts, campaignDayKey).map((f) => f.v)).toEqual([2]);
  });

  it("a staged import can be confirmed for a day, then not", () => {
    const created = new Date("2027-01-01T00:00:00Z");
    expect(pendingExpired(created, new Date("2027-01-01T23:00:00Z"))).toBe(false);
    expect(pendingExpired(created, new Date("2027-01-02T01:00:00Z"))).toBe(true);
  });
});

describe("campaign figures", () => {
  it("sum the figures that count, keep unknown clicks unknown, and read the reported total only", () => {
    const confirmed = { status: "confirmed", confirmedAt: new Date(1) };
    const summary = summariseCampaigns(
      [
        {
          id: "c1",
          externalId: "1",
          name: "A",
          campaignType: null,
          status: null,
          brandClass: "unknown",
        },
      ],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-11-01"),
          spend: 10,
          impressions: 100,
          clicks: null,
          run: confirmed,
        },
        {
          adCampaignId: "c1",
          date: new Date("2026-11-02"),
          spend: 5.5,
          impressions: 50,
          clicks: null,
          run: confirmed,
        },
      ],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-11-01"),
          conversionAction: "reported_total",
          conversions: 2,
          conversionValue: 80,
          run: confirmed,
        },
        {
          adCampaignId: "c1",
          date: new Date("2026-11-01"),
          conversionAction: "Purchase",
          conversions: 1,
          conversionValue: 60,
          run: confirmed,
        },
      ],
    );
    expect(summary.campaigns[0]).toMatchObject({
      spend: 15.5,
      impressions: 150,
      clicks: null,
      conversions: 2,
      conversionValue: 80,
      days: 2,
    });
    expect(summary.conversionBasis).toEqual(["Purchase", "reported_total"]);
    expect(summary.firstDate).toBe("2026-11-01");
    expect(totalsOf(summary.campaigns)).toMatchObject({ spend: 15.5, clicks: null });
  });
});

describe("accounts", () => {
  it("refuses a second record of the same account, however its id is written", async () => {
    await account("CAD", "123-456-7890");
    const again = await createAdAccount({
      actorUserId: "u1",
      storeId: "store1",
      platform: "google_ads",
      externalId: "1234567890",
      currency: "CAD",
    });
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already recorded/) });
  });

  it("needs a known platform, a currency code and a real store", async () => {
    const base = { actorUserId: "u1", storeId: "store1", externalId: "1", currency: "CAD" };
    expect(await createAdAccount({ ...base, platform: "tiktok" })).toMatchObject({ ok: false });
    expect(
      await createAdAccount({ ...base, platform: "google_ads", currency: "dollars" }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await createAdAccount({ ...base, platform: "google_ads", storeId: "nope" }),
    ).toMatchObject({
      ok: false,
    });
  });
});

describe("stage, confirm, reverse", () => {
  it("stages with a preview, counts nothing until confirmed, then counts it", async () => {
    const adAccountId = await account();
    const staged = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "nov.csv",
      bytes: REPORT("10.00"),
    });
    if (!staged.ok) throw new Error(staged.error);
    expect(staged.preview).toMatchObject({
      rowsRead: 2,
      dateFrom: "2026-11-01",
      dateTo: "2026-11-02",
      sums: { spend: 15 },
      campaigns: { total: 1, new: 1 },
      supersedes: { keys: 0 },
    });
    const period = { storeId: "store1", from: "2026-11-01", to: "2026-11-30" };
    // Nothing counts before confirmation: unknown, not zero.
    expect((await storeAdPerformance(period))[0]!.totals.spend).toBeNull();

    expect(await confirmAdImport({ actorUserId: "u2", runId: staged.runId })).toEqual({ ok: true });
    const [performance] = await storeAdPerformance(period);
    expect(performance!.totals).toMatchObject({ spend: 15, conversions: 1, conversionValue: 50 });
    expect(performance!.conversionBasis).toEqual(["reported_total"]);
    expect(db.audit.map((a) => a.action)).toEqual([
      "marketing.ad_account_created",
      "marketing.ad_import_staged",
      "marketing.ad_import_confirmed",
    ]);
  });

  it("the same file twice is refused; an overlapping file supersedes rather than adds", async () => {
    const adAccountId = await account();
    const first = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "a.csv",
      bytes: REPORT("10.00"),
    });
    if (!first.ok) throw new Error(first.error);
    await confirmAdImport({ actorUserId: "u1", runId: first.runId });

    const again = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "a.csv",
      bytes: REPORT("10.00"),
    });
    expect(again).toMatchObject({ ok: false, error: expect.stringMatching(/already imported/) });

    const revised = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "b.csv",
      bytes: REPORT("12.00"),
    });
    if (!revised.ok) throw new Error(revised.error);
    expect(revised.preview.supersedes).toEqual({
      keys: 2,
      spendBefore: 15,
      spendAfter: 17,
      heldNotInFile: 0,
    });
    await confirmAdImport({
      actorUserId: "u1",
      runId: revised.runId,
      now: new Date(Date.now() + 1000),
    });

    const period = { storeId: "store1", from: "2026-11-01", to: "2026-11-30" };
    expect((await storeAdPerformance(period))[0]!.totals.spend).toBe(17);

    // Reversing the revision brings back the first import's figures; nothing deleted.
    const rowsBefore = db.adCampaignDaily.length;
    expect(
      await reverseAdImport({
        actorUserId: "u1",
        runId: revised.runId,
        reason: "wrong date range",
      }),
    ).toEqual({
      ok: true,
    });
    expect(db.adCampaignDaily.length).toBe(rowsBefore);
    expect((await storeAdPerformance(period))[0]!.totals.spend).toBe(15);
  });

  it("refuses a file for another account or in another currency", async () => {
    const adAccountId = await account("CAD");
    const otherCurrency = Buffer.from("Day,Campaign ID,Currency code,Cost\n2026-11-01,1,USD,1.00");
    expect(
      await stageAdImport({
        actorUserId: "u1",
        adAccountId,
        fileName: "x.csv",
        bytes: otherCurrency,
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/in USD/) });
    const otherAccount = Buffer.from(
      "Day,Customer ID,Campaign ID,Cost\n2026-11-01,999-999-9999,1,1.00",
    );
    expect(
      await stageAdImport({
        actorUserId: "u1",
        adAccountId,
        fileName: "x.csv",
        bytes: otherAccount,
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/for account 999-999-9999/) });
    expect(db.marketingImportRun).toHaveLength(0);
  });

  it("a reversal needs a reason; only pending imports are discarded, only confirmed reversed", async () => {
    const adAccountId = await account();
    const staged = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "a.csv",
      bytes: REPORT("1.00"),
    });
    if (!staged.ok) throw new Error(staged.error);
    expect(
      await reverseAdImport({ actorUserId: "u1", runId: staged.runId, reason: "oops" }),
    ).toMatchObject({
      ok: false,
    });
    expect(
      await reverseAdImport({
        actorUserId: "u1",
        runId: staged.runId,
        reason: "not confirmed yet",
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Only a confirmed/) });
    expect(await discardAdImport({ actorUserId: "u1", runId: staged.runId })).toEqual({ ok: true });
    expect(await confirmAdImport({ actorUserId: "u1", runId: staged.runId })).toMatchObject({
      ok: false,
      error: expect.stringMatching(/discarded/),
    });
  });

  it("a preview more than a day old cannot be confirmed", async () => {
    const adAccountId = await account();
    const staged = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "a.csv",
      bytes: REPORT("1.00"),
    });
    if (!staged.ok) throw new Error(staged.error);
    expect(
      await confirmAdImport({
        actorUserId: "u1",
        runId: staged.runId,
        now: new Date(Date.now() + 25 * 3_600_000),
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/more than a day old/) });
  });

  it("reads a UTF-16 export, with or without a byte order mark", () => {
    const text = "Day,Campaign ID,Cost";
    expect(decodeReport(Buffer.from(text, "utf16le"))).toBe(text);
    expect(
      decodeReport(Buffer.concat([Buffer.from([0xff, 0xfe]), Buffer.from(text, "utf16le")])),
    ).toBe(text);
  });
});

describe("review fixes (2026-12-31)", () => {
  it("the same file cannot count under two accounts", async () => {
    const lifesupply = await account("CAD", "111-111-1111");
    const wellmart = await account("CAD", "222-222-2222");
    const first = await stageAdImport({
      actorUserId: "u1",
      adAccountId: lifesupply,
      fileName: "a.csv",
      bytes: REPORT("10.00"),
    });
    if (!first.ok) throw new Error(first.error);
    expect(first.preview.accountIdentity).toBe("none");
    await confirmAdImport({ actorUserId: "u1", runId: first.runId });
    expect(
      await stageAdImport({
        actorUserId: "u1",
        adAccountId: wellmart,
        fileName: "a.csv",
        bytes: REPORT("10.00"),
      }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/under another account/) });
  });

  it("campaigns already held under another account are refused, whatever the file", async () => {
    const lifesupply = await account("CAD", "111-111-1111");
    const wellmart = await account("CAD", "222-222-2222");
    const first = await stageAdImport({
      actorUserId: "u1",
      adAccountId: lifesupply,
      fileName: "a.csv",
      bytes: REPORT("10.00"),
    });
    if (!first.ok) throw new Error(first.error);
    await confirmAdImport({ actorUserId: "u1", runId: first.runId });
    // A different file (another cost) with the same campaign, under the other store's account.
    expect(
      await stageAdImport({
        actorUserId: "u1",
        adAccountId: wellmart,
        fileName: "b.csv",
        bytes: REPORT("11.00"),
      }),
    ).toMatchObject({
      ok: false,
      error: expect.stringMatching(/Campaign 111 is already recorded under account 111-111-1111/),
    });
  });

  it("a wrong upload that was discarded does not block the right account", async () => {
    const wrong = await account("CAD", "111-111-1111");
    const right = await account("CAD", "222-222-2222");
    const mistaken = await stageAdImport({
      actorUserId: "u1",
      adAccountId: wrong,
      fileName: "w.csv",
      bytes: REPORT("10.00"),
    });
    if (!mistaken.ok) throw new Error(mistaken.error);
    await discardAdImport({ actorUserId: "u1", runId: mistaken.runId });
    const proper = await stageAdImport({
      actorUserId: "u1",
      adAccountId: right,
      fileName: "w.csv",
      bytes: REPORT("10.00"),
    });
    expect(proper.ok).toBe(true);
  });

  it("a Microsoft export is refused under a Google Ads account", async () => {
    const adAccountId = await account();
    const microsoft = Buffer.from("TimePeriod,CampaignId,Spend\n2026-11-01,1,1.00");
    expect(
      await stageAdImport({ actorUserId: "u1", adAccountId, fileName: "m.csv", bytes: microsoft }),
    ).toMatchObject({ ok: false, error: expect.stringMatching(/Microsoft Advertising export/) });
  });

  it("a later file covering part of the days replaces those and leaves the rest standing", async () => {
    const adAccountId = await account();
    const first = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "a.csv",
      bytes: REPORT("10.00"),
    });
    if (!first.ok) throw new Error(first.error);
    await confirmAdImport({ actorUserId: "u1", runId: first.runId });
    const partial = Buffer.from(
      "Day,Campaign ID,Campaign,Cost,Impr.,Clicks\n2026-11-01,111,Shopping A,20.00,100,10",
    );
    const second = await stageAdImport({
      actorUserId: "u1",
      adAccountId,
      fileName: "p.csv",
      bytes: partial,
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.preview.supersedes).toMatchObject({ keys: 1, spendBefore: 10, spendAfter: 20 });
    await confirmAdImport({
      actorUserId: "u1",
      runId: second.runId,
      now: new Date(Date.now() + 1000),
    });
    const [performance] = await storeAdPerformance({
      storeId: "store1",
      from: "2026-11-01",
      to: "2026-11-30",
    });
    // Day 1 from the later file (20), day 2 still the first file's (5).
    expect(performance!.totals.spend).toBe(25);
  });

  it("two runs confirmed in the same millisecond are settled by id, not by read order", () => {
    const at = new Date(5);
    const a = {
      adCampaignId: "c",
      date: new Date("2026-11-01"),
      v: "a",
      run: { id: "run-a", status: "confirmed", confirmedAt: at },
    };
    const b = {
      adCampaignId: "c",
      date: new Date("2026-11-01"),
      v: "b",
      run: { id: "run-b", status: "confirmed", confirmedAt: at },
    };
    expect(currentFacts([a, b], campaignDayKey)[0]!.v).toBe("b");
    expect(currentFacts([b, a], campaignDayKey)[0]!.v).toBe("b");
  });

  it("a campaign with conversions only has unknown spend, and partial click days are counted", () => {
    const confirmed = { status: "confirmed", confirmedAt: new Date(1) };
    const summary = summariseCampaigns(
      [
        {
          id: "c1",
          externalId: "1",
          name: "A",
          campaignType: null,
          status: null,
          brandClass: "unknown",
        },
        {
          id: "c2",
          externalId: "2",
          name: "B",
          campaignType: null,
          status: null,
          brandClass: "unknown",
        },
      ],
      [
        {
          adCampaignId: "c1",
          date: new Date("2026-11-01"),
          spend: 10,
          impressions: 100,
          clicks: 5,
          run: confirmed,
        },
        {
          adCampaignId: "c1",
          date: new Date("2026-11-02"),
          spend: 10,
          impressions: null,
          clicks: null,
          run: confirmed,
        },
      ],
      [
        {
          adCampaignId: "c2",
          date: new Date("2026-11-01"),
          conversionAction: "reported_total",
          conversions: 1,
          conversionValue: 30,
          run: confirmed,
        },
      ],
    );
    const b = summary.campaigns.find((c) => c.externalId === "2")!;
    expect(b.spend).toBeNull();
    const a = summary.campaigns.find((c) => c.externalId === "1")!;
    expect(a).toMatchObject({ days: 2, daysWithClicks: 1, daysWithImpressions: 1 });
    expect(totalsOf(summary.campaigns)).toMatchObject({ spend: 20, days: 2, daysWithClicks: 1 });
  });
});

describe("boundaries", () => {
  it("the module calls no platform, store, model or background job, and writes only its tables", () => {
    const dir = __dirname;
    for (const file of readdirSync(dir).filter(
      (f) => f.endsWith(".ts") && !f.endsWith(".test.ts"),
    )) {
      const code = readFileSync(join(dir, file), "utf8");
      expect(code, file).not.toMatch(
        /integrations\/|openai|inngest|fetch\(|feature-flags|\$executeRaw|\$queryRaw|\$execute/,
      );
      const writes = [
        ...code.matchAll(
          /(?:prisma|tx)\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/g,
        ),
      ].map((m) => m[1]);
      for (const model of writes) {
        expect(
          [
            "adAccount",
            "adCampaign",
            "marketingImportRun",
            "adCampaignDaily",
            "adConversionDaily",
            "marketingTarget",
            "productTier",
            "adItemDaily",
            "adItemMapping",
            "marketingExpense",
          ],
          `${file}: ${model}`,
        ).toContain(model);
      }
      expect(code, file).not.toMatch(/\.(delete|deleteMany)\(/);
    }
  });
});

describe("product-item reports (MI-03a)", () => {
  const ITEMS = (cost = "4.00") =>
    Buffer.from(
      [
        "Day,Campaign ID,Campaign,Item ID,Currency code,Cost,Impr.,Clicks,Conversions,Conv. value",
        `2026-11-01,111,Shopping A,SKU-1,CAD,${cost},60,6,1,50`,
        "2026-11-01,111,Shopping A,SKU-2,CAD,2.00,40,4,0,0",
      ].join("\n"),
    );

  it("keeps item figures in their own table, never in campaign spend or conversions", async () => {
    const acct = await account();
    const staged = await stageAdImport({
      actorUserId: "u1",
      adAccountId: acct,
      fileName: "items.csv",
      bytes: ITEMS(),
    });
    if (!staged.ok) throw new Error(staged.error);
    expect(staged.preview.grain).toBe("item_daily");
    expect(db.adItemDaily).toHaveLength(2);
    expect(db.adCampaignDaily).toHaveLength(0);
    expect(db.adConversionDaily).toHaveLength(0);
    expect(db.marketingImportRun[0]).toMatchObject({
      grain: "item_daily",
      source: "google_ads_item_csv",
    });
  });

  it("confirming an item import leaves campaign totals and covered days unchanged", async () => {
    const acct = await account();
    const campaign = await stageAdImport({
      actorUserId: "u1",
      adAccountId: acct,
      fileName: "campaign.csv",
      bytes: REPORT("10.00"),
    });
    if (!campaign.ok) throw new Error(campaign.error);
    await confirmAdImport({ actorUserId: "u1", runId: campaign.runId });
    const read = () =>
      storeAdPerformance({ storeId: "store1", from: "2026-11-01", to: "2026-11-30" });
    const before = await read();

    const items = await stageAdImport({
      actorUserId: "u1",
      adAccountId: acct,
      fileName: "items.csv",
      bytes: ITEMS(),
    });
    if (!items.ok) throw new Error(items.error);
    await confirmAdImport({ actorUserId: "u1", runId: items.runId });
    const after = await read();

    expect(after[0]!.totals).toEqual(before[0]!.totals);
    expect(after[0]!.daysCovered).toBe(before[0]!.daysCovered);
    expect(after[0]!.totals.spend).toBe(15);
  });

  it("a later item file supersedes the same item-days in the preview", async () => {
    const acct = await account();
    const first = await stageAdImport({
      actorUserId: "u1",
      adAccountId: acct,
      fileName: "a.csv",
      bytes: ITEMS(),
    });
    if (!first.ok) throw new Error(first.error);
    await confirmAdImport({ actorUserId: "u1", runId: first.runId });
    const second = await stageAdImport({
      actorUserId: "u1",
      adAccountId: acct,
      fileName: "b.csv",
      bytes: ITEMS("9.00"),
    });
    if (!second.ok) throw new Error(second.error);
    expect(second.preview.supersedes).toMatchObject({ keys: 2, spendBefore: 6, spendAfter: 11 });
  });
});
