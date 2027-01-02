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

const db = vi.hoisted(() => ({ rows: [] as Row[], audits: [] as string[] }));

const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, cond]) => {
    const v = (row as Record<string, unknown>)[key];
    if (cond === null) return v === null;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { lte?: Date; gte?: Date; in?: unknown[]; not?: unknown };
      if (c.in) return c.in.includes(v);
      if ("not" in c) return c.not === null ? v !== null : v !== c.not;
      if (c.lte && !((v as Date) <= c.lte)) return false;
      if (c.gte && !((v as Date) >= c.gte)) return false;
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
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ marketingTarget }),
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
    expect(b).toMatchObject({ value: 4, version: 2, supersededAt: null, createdById: "amy" });
    expect(db.rows).toHaveLength(2);
    expect(db.audits).toEqual(["marketing.target_set", "marketing.target_set"]);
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
