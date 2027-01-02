import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  productId: string;
  tier: string;
  status: string;
  reason: string | null;
  proposedById: string | null;
  proposedAt: Date;
  decidedById: string | null;
  decidedAt: Date | null;
  decisionNote: string | null;
  supersededAt: Date | null;
};

const db = vi.hoisted(() => ({ rows: [] as Row[], audits: [] as string[], n: 0 }));

const match = (r: Row, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, c]) => {
    const v = (r as Record<string, unknown>)[k];
    if (c && typeof c === "object" && !(c instanceof Date)) {
      const cond = c as { in?: unknown[]; not?: unknown };
      if (cond.in) return cond.in.includes(v);
      if ("not" in cond) return v !== cond.not;
    }
    return v === c;
  });

vi.mock("@/server/db/client", () => {
  const productTier = {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows
        .filter((r) => match(r, where))
        .sort((a, b) => (b.decidedAt?.getTime() ?? 0) - (a.decidedAt?.getTime() ?? 0)),
    findUnique: async ({ where }: { where: { id: string } }) =>
      db.rows.find((r) => r.id === where.id) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = db.rows.filter((r) => match(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
    create: async ({ data }: { data: Partial<Row> }) => {
      db.n += 1;
      const row: Row = {
        id: `t${db.n}`,
        status: "proposed",
        reason: null,
        proposedById: null,
        proposedAt: new Date(),
        decidedById: null,
        decidedAt: null,
        decisionNote: null,
        supersededAt: null,
        productId: "",
        tier: "",
        ...data,
      };
      db.rows.push(row);
      return { id: row.id };
    },
  };
  return {
    prisma: {
      productTier,
      product: {
        findFirst: async ({ where }: { where: { id: string } }) =>
          where.id === "p1" || where.id === "p2" ? { id: where.id } : null,
      },
      // "vid" is the Super Admin.
      userRole: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
      },
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ productTier }),
    },
  };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string }) => {
    db.audits.push(row.action);
  },
}));

import { approvedTiers, decideTier, proposeTier } from "./tiers";

const ADMIN = ["marketing.manage_targets"];
const SUPER = [...ADMIN, "admin.manage_roles"];

const propose = (actor: string, perms: string[], tier: string, productId = "p1") =>
  proposeTier({ actorUserId: actor, actorPermissions: perms, productId, tier, reason: null });
const decide = (
  actor: string,
  perms: string[],
  tierId: string,
  decision: "approve" | "reject",
  note: string | null = null,
) => decideTier({ actorUserId: actor, actorPermissions: perms, tierId, decision, note });

beforeEach(() => {
  db.rows = [];
  db.audits = [];
  db.n = 0;
});

describe("proposing", () => {
  it("needs a tier A to E and a live product", async () => {
    await expect(propose("amy", ADMIN, "F")).rejects.toThrow(/A to E/);
    await expect(propose("amy", ADMIN, "A", "gone")).rejects.toThrow(/no longer in the store/);
    expect(db.rows).toHaveLength(0);
  });

  it("a new proposal replaces an open one, which is kept", async () => {
    const first = await propose("amy", ADMIN, "B");
    await propose("bob", ADMIN, "A");
    expect(db.rows.find((r) => r.id === first)!.status).toBe("superseded");
    expect(db.rows.filter((r) => r.status === "proposed")).toHaveLength(1);
    expect(db.audits).toEqual(["marketing.tier_proposed", "marketing.tier_proposed"]);
  });

  it("an Admin cannot replace a Super Admin's open proposal", async () => {
    await propose("vid", SUPER, "A");
    await expect(propose("amy", ADMIN, "C")).rejects.toThrow(/only a Super Admin/);
  });
});

describe("deciding", () => {
  it("nobody decides their own proposal, except a Super Admin", async () => {
    const amy = await propose("amy", ADMIN, "B");
    await expect(decide("amy", ADMIN, amy, "approve")).rejects.toThrow(/Someone else/);
    await decide("bob", ADMIN, amy, "approve");
    expect(db.rows.find((r) => r.id === amy)).toMatchObject({
      status: "approved",
      decidedById: "bob",
    });

    const vid = await propose("vid", SUPER, "A", "p2");
    await decide("vid", SUPER, vid, "approve");
    expect(db.rows.find((r) => r.id === vid)!.status).toBe("approved");
  });

  it("a tier a Super Admin set is replaced only by a Super Admin", async () => {
    const vid = await propose("vid", SUPER, "A");
    await decide("vid", SUPER, vid, "approve");
    const amy = await propose("amy", ADMIN, "D");
    await expect(decide("bob", ADMIN, amy, "approve")).rejects.toThrow(
      /only a Super Admin can replace it/,
    );
    // Nothing changed: the Super Admin's tier still stands and the proposal is still open.
    expect(db.rows.find((r) => r.id === vid)!.status).toBe("approved");
    expect(db.rows.find((r) => r.id === amy)!.status).toBe("proposed");
    await decide("vid", SUPER, amy, "approve");
    expect(db.rows.find((r) => r.id === vid)!.status).toBe("superseded");
  });

  it("a Super Admin's proposal is decided only by a Super Admin", async () => {
    const vid = await propose("vid", SUPER, "A");
    await expect(decide("amy", ADMIN, vid, "approve")).rejects.toThrow(/only a Super Admin/);
  });

  it("a rejection needs a reason; a decided proposal cannot be decided again", async () => {
    const amy = await propose("amy", ADMIN, "D");
    await expect(decide("bob", ADMIN, amy, "reject")).rejects.toThrow(/Say why/);
    await decide("bob", ADMIN, amy, "reject", "Sells well; keep it at C");
    expect(db.rows.find((r) => r.id === amy)).toMatchObject({
      status: "rejected",
      decisionNote: "Sells well; keep it at C",
    });
    await expect(decide("bob", ADMIN, amy, "approve")).rejects.toThrow(/already been decided/);
  });

  it("approving supersedes the product's earlier approved tier; only the latest counts", async () => {
    const first = await propose("amy", ADMIN, "C");
    await decide("bob", ADMIN, first, "approve");
    const second = await propose("amy", ADMIN, "A");
    await decide("bob", ADMIN, second, "approve");
    expect(db.rows.find((r) => r.id === first)!.status).toBe("superseded");
    expect((await approvedTiers(["p1", "p2"])).get("p1")).toBe("A");
    expect((await approvedTiers(["p1", "p2"])).has("p2")).toBe(false);
    expect(db.audits.filter((a) => a === "marketing.tier_approved")).toHaveLength(2);
  });
});
