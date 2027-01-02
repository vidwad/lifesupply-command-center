import { beforeEach, describe, expect, it, vi } from "vitest";

import { actual, missing } from "@/server/services/product-intelligence/metrics";

type Row = {
  id: string;
  storeId: string;
  category: string;
  amount: number;
  currency: string;
  includesMedia: boolean;
  periodStart: Date;
  periodEnd: Date;
  note: string | null;
  createdById: string | null;
  createdAt: Date;
  voidedAt: Date | null;
  voidedById: string | null;
};

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  audits: [] as string[],
  raceOnce: false,
}));

const matches = (row: Row, where: Record<string, unknown>): boolean =>
  Object.entries(where).every(([key, cond]) => {
    const v = (row as Record<string, unknown>)[key];
    if (cond === null) return v === null;
    if (cond && typeof cond === "object" && !(cond instanceof Date)) {
      const c = cond as { lte?: Date; gte?: Date; not?: unknown };
      if ("not" in c) return c.not === null ? v !== null : v !== c.not;
      if (c.lte && !((v as Date) <= c.lte)) return false;
      if (c.gte && !((v as Date) >= c.gte)) return false;
      return true;
    }
    if (cond instanceof Date) return v instanceof Date && v.getTime() === cond.getTime();
    return v === cond;
  });

vi.mock("@/server/db/client", () => {
  const marketingExpense = {
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.find((r) => matches(r, where)) ?? null,
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.filter((r) => matches(r, where)),
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.rows.find((r) => r.id === where.id) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = db.rows.filter((r) => matches(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
    create: async ({
      data,
    }: {
      data: Omit<Row, "id" | "createdAt" | "voidedAt" | "voidedById">;
    }) => {
      const row: Row = {
        ...data,
        id: `e${db.rows.length + 1}`,
        createdAt: new Date(),
        voidedAt: null,
        voidedById: null,
      };
      db.rows.push(row);
      return { id: row.id };
    },
  };
  return {
    prisma: {
      marketingExpense,
      store: { count: async ({ where }: { where: { id: string } }) => (where.id === "s1" ? 1 : 0) },
      user: { findMany: async () => [] },
      // "vid" is the Super Admin.
      userRole: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
      },
      $transaction: async (fn: (tx: unknown) => unknown) => {
        if (db.raceOnce) {
          db.raceOnce = false;
          throw Object.assign(new Error("serialization failure"), { code: "P2034" });
        }
        return fn({ marketingExpense });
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
  allInMarketing,
  expensesInPeriod,
  otherMarketingFigure,
  recordMarketingExpense,
  validateExpenseInput,
  voidMarketingExpense,
  type ExpenseInput,
  type ExpenseRow,
} from "./expenses";

const ADMIN = ["marketing.manage_targets"];
const SUPER = [...ADMIN, "admin.manage_roles"];

const input = (over: Partial<ExpenseInput> = {}): ExpenseInput => ({
  storeId: "s1",
  category: "agency",
  amount: "3100",
  currency: "cad",
  includesMedia: false,
  periodStart: "2026-12-01",
  periodEnd: "2026-12-31",
  note: null,
  ...over,
});

const row = (over: Partial<ExpenseRow> = {}): ExpenseRow => ({
  category: "agency",
  amount: 3100,
  currency: "CAD",
  includesMedia: false,
  periodStart: new Date("2026-12-01T00:00:00Z"),
  periodEnd: new Date("2026-12-31T00:00:00Z"),
  ...over,
});
const DEC = { from: "2026-12-01", to: "2026-12-31", currency: "CAD" };

beforeEach(() => {
  db.rows = [];
  db.audits = [];
  db.raceOnce = false;
});

describe("validateExpenseInput", () => {
  it("normalises a cost and refuses what cannot be right", () => {
    expect(validateExpenseInput(input())).toMatchObject({
      category: "agency",
      amount: 3100,
      currency: "CAD",
    });
    expect(validateExpenseInput(input({ amount: "2,500.50" })).amount).toBe(2500.5);
    expect(() => validateExpenseInput(input({ amount: "2,50" }))).toThrow(/commas only between/);
    expect(() => validateExpenseInput(input({ amount: "1,2,3" }))).toThrow(/positive/);
    expect(() => validateExpenseInput(input({ category: "media" }))).toThrow(/Choose agency/);
    expect(() => validateExpenseInput(input({ amount: "0" }))).toThrow(/positive/);
    expect(() => validateExpenseInput(input({ amount: "-5" }))).toThrow(/positive/);
    expect(() => validateExpenseInput(input({ currency: null }))).toThrow(/currency/);
    expect(() => validateExpenseInput(input({ periodEnd: "2026-11-30" }))).toThrow(/on or after/);
    expect(() => validateExpenseInput(input({ periodEnd: "2028-01-31" }))).toThrow(
      /at most a year/,
    );
  });

  it("a confirmation carries no amount, no currency and no media", () => {
    expect(
      validateExpenseInput(input({ category: "complete", amount: "", currency: null })),
    ).toMatchObject({ amount: 0, currency: "XXX", includesMedia: false });
    expect(() => validateExpenseInput(input({ category: "complete", amount: "10" }))).toThrow(
      /no amount/,
    );
    expect(() =>
      validateExpenseInput(input({ category: "complete", amount: "", includesMedia: true })),
    ).toThrow(/no media/);
  });
});

const complete = (over: Partial<ExpenseRow> = {}) =>
  row({ category: "complete", amount: 0, currency: "XXX", ...over });

describe("otherMarketingFigure", () => {
  it("counts entries pro rata by day once the dates are confirmed complete", () => {
    const f = otherMarketingFigure(
      [row(), row({ category: "tools", amount: 100 }), complete()],
      DEC,
    );
    expect(f).toMatchObject({ kind: "value", value: 3200, basis: "actual" });
    const half = otherMarketingFigure([row(), complete()], {
      from: "2026-12-01",
      to: "2026-12-10",
      currency: "CAD",
    });
    expect(half).toMatchObject({ kind: "value", value: 1000, basis: "estimate" });
  });

  it("an entered cost alone is not the total; nothing entered is unknown; complete alone is a zero", () => {
    expect(otherMarketingFigure([row()], DEC)).toMatchObject({
      kind: "unavailable",
      reason: "missing",
      note: expect.stringMatching(/no one has confirmed/),
    });
    expect(otherMarketingFigure([], DEC)).toMatchObject({
      kind: "unavailable",
      reason: "not_connected",
    });
    expect(otherMarketingFigure([complete()], DEC)).toMatchObject({ kind: "value", value: 0 });
  });

  it("is withheld over days not confirmed, other currencies, or media inside an entry", () => {
    const part = otherMarketingFigure(
      [row(), complete({ periodEnd: new Date("2026-12-15T00:00:00Z") })],
      DEC,
    );
    expect(part).toMatchObject({ kind: "unavailable", reason: "missing" });
    expect(part.kind === "unavailable" && part.note).toMatch(/15 of the period's 31 days/);
    expect(otherMarketingFigure([row({ currency: "USD" }), complete()], DEC)).toMatchObject({
      kind: "unavailable",
      note: expect.stringMatching(/USD/),
    });
    expect(otherMarketingFigure([row({ includesMedia: true }), complete()], DEC)).toMatchObject({
      kind: "unavailable",
      note: expect.stringMatching(/count that media twice/),
    });
  });
});

describe("allInMarketing", () => {
  it("adds media and other costs and divides by net sales", () => {
    const r = allInMarketing({
      mediaSpend: actual(1000),
      otherMarketing: actual(500),
      netSales: actual(10_000),
      tacos: actual(0.1),
      excludedCurrencies: ["USD"],
    });
    expect(r.total).toMatchObject({ kind: "value", value: 1500 });
    expect(r.total.kind === "value" && r.total.notes).toContain(
      "Spend from accounts in USD is not included",
    );
    expect(r.ratio).toMatchObject({ kind: "value", value: 0.15 });
  });

  it("never adds a whole period of other costs to part of a period's spend", () => {
    const r = allInMarketing({
      mediaSpend: actual(400, ["12 of 31 days imported"], 12 / 31),
      otherMarketing: actual(3100),
      netSales: actual(10_000),
      tacos: missing("Google Ads has spend for only part of the period"),
    });
    expect(r.total).toMatchObject({ kind: "unavailable", reason: "missing" });
    expect(r.total.kind === "unavailable" && r.total.note).toMatch(/only part of the period/);
  });

  it("withholds the ratio whenever TACoS is withheld, or other costs are unknown", () => {
    const blocked = missing("Orders are synced only to yesterday");
    expect(
      allInMarketing({
        mediaSpend: actual(1000),
        otherMarketing: actual(500),
        netSales: actual(10_000),
        tacos: blocked,
      }).ratio,
    ).toBe(blocked);
    const r = allInMarketing({
      mediaSpend: actual(1000),
      otherMarketing: missing("confirmed for 15 of 31 days"),
      netSales: actual(10_000),
      tacos: actual(0.1),
    });
    expect(r.total).toMatchObject({ kind: "unavailable" });
    expect(r.ratio).toMatchObject({ kind: "unavailable", note: "confirmed for 15 of 31 days" });
  });
});

describe("recording and voiding", () => {
  it("records a cost with an audit row, and reads it back for the period", async () => {
    const id = await recordMarketingExpense({ actorUserId: "amy", input: input() });
    expect(db.rows).toHaveLength(1);
    expect(db.rows[0]).toMatchObject({ id, amount: 3100, currency: "CAD", createdById: "amy" });
    expect(db.audits).toEqual(["marketing.expense_recorded"]);
    expect(
      await expensesInPeriod({ storeId: "s1", from: "2026-12-10", to: "2026-12-20" }),
    ).toHaveLength(1);
  });

  it("a confirmation may cover dates with costs; the same entry twice is refused", async () => {
    await recordMarketingExpense({ actorUserId: "amy", input: input() });
    await recordMarketingExpense({ actorUserId: "amy", input: input({ category: "tools" }) });
    await recordMarketingExpense({
      actorUserId: "amy",
      input: input({ category: "complete", amount: "", currency: null }),
    });
    await expect(recordMarketingExpense({ actorUserId: "amy", input: input() })).rejects.toThrow(
      /already entered/,
    );
    await expect(
      recordMarketingExpense({
        actorUserId: "amy",
        input: input({ category: "complete", amount: "", currency: null }),
      }),
    ).rejects.toThrow(/already confirmed complete/);
    // A different amount on the same dates is a different cost.
    await recordMarketingExpense({ actorUserId: "amy", input: input({ amount: "200" }) });
    expect(db.rows).toHaveLength(4);
  });

  it("a void keeps the row; only a Super Admin voids a Super Admin's entry", async () => {
    const mine = await recordMarketingExpense({ actorUserId: "amy", input: input() });
    await voidMarketingExpense({ actorUserId: "amy", actorPermissions: ADMIN, id: mine });
    expect(db.rows[0]).toMatchObject({ voidedById: "amy" });
    expect(db.rows[0]!.voidedAt).toBeInstanceOf(Date);
    await expect(
      voidMarketingExpense({ actorUserId: "amy", actorPermissions: ADMIN, id: mine }),
    ).rejects.toThrow(/already void/);
    // Once void, the same cost may be entered again.
    const vids = await recordMarketingExpense({ actorUserId: "vid", input: input() });
    await expect(
      voidMarketingExpense({ actorUserId: "amy", actorPermissions: ADMIN, id: vids }),
    ).rejects.toThrow(/only a Super Admin/);
    await voidMarketingExpense({ actorUserId: "bob", actorPermissions: SUPER, id: vids });
    expect(db.audits.filter((a) => a === "marketing.expense_voided")).toHaveLength(2);
  });

  it("a concurrent save asks to retry; an unknown store is refused", async () => {
    db.raceOnce = true;
    await expect(recordMarketingExpense({ actorUserId: "amy", input: input() })).rejects.toThrow(
      /same moment/,
    );
    await expect(
      recordMarketingExpense({ actorUserId: "amy", input: input({ storeId: "gone" }) }),
    ).rejects.toThrow(/no longer exists/);
    expect(db.rows).toHaveLength(0);
  });
});
