import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  storeId: string;
  scope: string;
  scopeRef: string | null;
  metric: string;
  value: number;
  currency: string | null;
  periodStart: Date;
  periodEnd: Date;
  version: number;
  createdById: string | null;
  supersededAt: Date | null;
  comment: string | null;
  createdAt: Date;
};

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  audits: [] as string[],
  accountCurrencies: ["CAD"] as string[],
  raceOnce: false,
}));

const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, cond]) => {
    const v = (row as Record<string, unknown>)[key];
    if (cond === null) return v === null;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { lte?: Date; gte?: Date; lt?: Date; in?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(v);
      if ("not" in c) return c.not === null ? v !== null : v !== c.not;
      if (c.lte && !((v as Date) <= c.lte)) return false;
      if (c.gte && !((v as Date) >= c.gte)) return false;
      if (c.lt && !((v as Date) < c.lt)) return false;
      return true;
    }
    return v === cond;
  });

vi.mock("@/server/db/client", () => {
  const marketingTarget = {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.filter((r) => matches(r, where)),
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.filter((r) => matches(r, where)).sort((a, b) => b.version - a.version)[0] ?? null,
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.rows.find((r) => r.id === where.id) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = db.rows.filter((r) => matches(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
    create: async ({ data }: { data: Omit<Row, "id" | "supersededAt" | "createdAt"> }) => {
      const row = {
        ...data,
        id: `t${db.rows.length + 1}`,
        supersededAt: null,
        createdAt: new Date(),
      };
      db.rows.push(row as Row);
      return { id: row.id };
    },
  };
  return {
    prisma: {
      marketingTarget,
      store: { count: async ({ where }: { where: { id: string } }) => (where.id === "s1" ? 1 : 0) },
      adCampaign: {
        findFirst: async ({ where }: { where: { id: string; adAccount: { storeId: string } } }) =>
          where.id === "camp1" && where.adAccount.storeId === "s1"
            ? { adAccount: { currency: "CAD" } }
            : null,
      },
      // "vid" is the Super Admin.
      userRole: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
      },
      adAccount: {
        findMany: async () => db.accountCurrencies.map((currency) => ({ currency })),
      },
      $transaction: async (fn: (tx: unknown) => unknown) => {
        if (db.raceOnce) {
          db.raceOnce = false;
          throw Object.assign(new Error("serialization failure"), { code: "P2034" });
        }
        return fn({ marketingTarget });
      },
    },
  };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string }) => {
    db.audits.push(row.action);
  },
}));

import {
  retireMarketingTarget,
  setMarketingTarget,
  validateTargetInput,
  type TargetInput,
} from "./targets-admin";

const ADMIN = ["marketing.manage_targets"];
const SUPER = [...ADMIN, "admin.manage_roles"];

const input = (over: Partial<TargetInput> = {}): TargetInput => ({
  storeId: "s1",
  scope: "store",
  scopeRef: null,
  metric: "roas",
  value: "3.5",
  currency: null,
  periodStart: "2027-01-01",
  periodEnd: "2027-12-31",
  comment: null,
  ...over,
});

beforeEach(() => {
  db.rows = [];
  db.audits = [];
  db.accountCurrencies = ["CAD"];
  db.raceOnce = false;
});

describe("validateTargetInput", () => {
  it("accepts a ROAS with no currency and a CPA with one", () => {
    expect(validateTargetInput(input())).toMatchObject({ value: 3.5, currency: null });
    expect(
      validateTargetInput(input({ metric: "cpa", value: "1,250.50", currency: "cad" })),
    ).toMatchObject({ value: 1250.5, currency: "CAD" });
    // A currency typed against a ratio is dropped, not stored.
    expect(validateTargetInput(input({ currency: "CAD" })).currency).toBeNull();
  });

  it("refuses what would mislead a classification", () => {
    for (const bad of [
      input({ value: "0" }),
      input({ value: "-2" }),
      input({ value: "abc" }),
      input({ value: "101" }),
      input({ value: "3.12345" }),
      input({ metric: "cpa", currency: null }),
      input({ metric: "ctr" }),
      input({ scope: "channel", scopeRef: "tiktok" }),
      input({ scope: "campaign", scopeRef: null }),
      input({ scope: "store", scopeRef: "camp1" }),
      input({ periodEnd: "2026-12-31" }),
      input({ periodStart: "2027-02-30" }),
      input({ periodEnd: "2030-12-31" }),
    ]) {
      expect(() => validateTargetInput(bad), JSON.stringify(bad)).toThrow();
    }
  });
});

describe("setMarketingTarget", () => {
  it("creates a target, then a later overlapping one supersedes it and keeps it", async () => {
    const first = await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input(),
    });
    const second = await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ value: "4", periodStart: "2027-06-01" }),
    });
    const a = db.rows.find((r) => r.id === first)!;
    const b = db.rows.find((r) => r.id === second)!;
    expect(a.supersededAt).not.toBeNull();
    expect(b).toMatchObject({ value: 4, version: 3, supersededAt: null, createdById: "amy" });
    // The days before June keep the old target, as a trimmed copy.
    const kept = db.rows.find((r) => r.id !== first && r.id !== second)!;
    expect(kept).toMatchObject({ value: 3.5, version: 2, supersededAt: null, createdById: "amy" });
    expect(kept.periodStart.toISOString().slice(0, 10)).toBe("2027-01-01");
    expect(kept.periodEnd.toISOString().slice(0, 10)).toBe("2027-05-31");
    expect(db.audits).toEqual(["marketing.target_set", "marketing.target_set"]);
  });

  it("a target inside a longer one keeps the longer one before and after it", async () => {
    await setMarketingTarget({ actorUserId: "amy", actorPermissions: ADMIN, input: input() });
    await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ value: "5", periodStart: "2027-03-01", periodEnd: "2027-04-30" }),
    });
    const live = db.rows
      .filter((r) => r.supersededAt === null)
      .map((r) => [
        r.periodStart.toISOString().slice(0, 10),
        r.periodEnd.toISOString().slice(0, 10),
        r.value,
      ])
      .sort();
    expect(live).toEqual([
      ["2027-01-01", "2027-02-28", 3.5],
      ["2027-03-01", "2027-04-30", 5],
      ["2027-05-01", "2027-12-31", 3.5],
    ]);
  });

  it("a cost per acquisition is kept per currency and only in the accounts' currencies", async () => {
    db.accountCurrencies = ["CAD", "USD"];
    const cpa = (currency: string, value: string) =>
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ metric: "cpa", currency, value }),
      });
    await cpa("CAD", "40");
    await cpa("USD", "30");
    expect(db.rows.filter((r) => r.supersededAt === null)).toHaveLength(2);
    await expect(cpa("XYZ", "10")).rejects.toThrow(/report in CAD, USD/);
  });

  it("a budget partly replaced keeps only its kept days' share, so totals stay true", async () => {
    const { budgetForPeriod } = await import("./budget");
    const budget = (value: string, periodStart: string, periodEnd: string) =>
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ metric: "media_budget", currency: "CAD", value, periodStart, periodEnd }),
      });
    const live = () =>
      db.rows.filter((r) => r.supersededAt === null).map((r) => ({ ...r, value: Number(r.value) }));
    const store = { scope: "store" as const, scopeRef: null, currency: "CAD" };

    await budget("3100", "2027-01-01", "2027-01-31");
    await budget("1600", "2027-01-16", "2027-01-31");
    // 15 days of the old 3,100 (1,500) plus the new 1,600.
    expect(budgetForPeriod(live(), store, "2027-01-01", "2027-01-31").amount).toBe(3100);

    db.rows = [];
    await budget("36500", "2027-01-01", "2027-12-31");
    await budget("500", "2027-03-01", "2027-03-31");
    // 334 kept days at 100 a day, plus the March budget of 500.
    expect(budgetForPeriod(live(), store, "2027-01-01", "2027-12-31").amount).toBe(33400 + 500);
    // A ROAS target keeps its value on the kept days.
    db.rows = [];
    await setMarketingTarget({ actorUserId: "amy", actorPermissions: ADMIN, input: input() });
    await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ value: "5", periodStart: "2027-06-01" }),
    });
    expect(
      live()
        .map((r) => r.value)
        .sort(),
    ).toEqual([3.5, 5]);
  });

  it("a save that loses a race at the same moment is asked to retry", async () => {
    db.raceOnce = true;
    await expect(
      setMarketingTarget({ actorUserId: "amy", actorPermissions: ADMIN, input: input() }),
    ).rejects.toThrow(/same moment/);
    expect(db.rows).toHaveLength(0);
  });

  it("leaves a target for other dates, another measure or another scope in force", async () => {
    await setMarketingTarget({ actorUserId: "amy", actorPermissions: ADMIN, input: input() });
    await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ periodStart: "2028-01-01", periodEnd: "2028-12-31" }),
    });
    await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ metric: "break_even_roas", value: "2" }),
    });
    await setMarketingTarget({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: input({ scope: "channel", scopeRef: "google_ads" }),
    });
    expect(db.rows.every((r) => r.supersededAt === null)).toBe(true);
  });

  it("a campaign target must be the store's campaign, and a CPA in its account's currency", async () => {
    await expect(
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ scope: "campaign", scopeRef: "other" }),
      }),
    ).rejects.toThrow(/not one of this store's/);
    await expect(
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ scope: "campaign", scopeRef: "camp1", metric: "cpa", currency: "USD" }),
      }),
    ).rejects.toThrow(/reports in CAD/);
    await expect(
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ storeId: "gone" }),
      }),
    ).rejects.toThrow(/no longer exists/);
    expect(db.rows).toHaveLength(0);
  });

  it("an Admin cannot replace or retire a Super Admin's target; the Super Admin can", async () => {
    const vids = await setMarketingTarget({
      actorUserId: "vid",
      actorPermissions: SUPER,
      input: input(),
    });
    await expect(
      setMarketingTarget({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        input: input({ value: "2" }),
      }),
    ).rejects.toThrow(/only a Super Admin can replace it/);
    await expect(
      retireMarketingTarget({ actorUserId: "amy", actorPermissions: ADMIN, id: vids }),
    ).rejects.toThrow(/only a Super Admin can retire it/);
    expect(db.rows.find((r) => r.id === vids)!.supersededAt).toBeNull();
    await retireMarketingTarget({ actorUserId: "vid", actorPermissions: SUPER, id: vids });
    expect(db.rows.find((r) => r.id === vids)!.supersededAt).not.toBeNull();
    await expect(
      retireMarketingTarget({ actorUserId: "vid", actorPermissions: SUPER, id: vids }),
    ).rejects.toThrow(/no longer applies/);
  });
});
