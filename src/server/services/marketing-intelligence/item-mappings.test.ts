import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  storeId: string;
  platform: string;
  itemId: string;
  productId: string | null;
  status: string;
  method: string | null;
  reviewedById: string | null;
  reviewedAt: Date | null;
  effectiveFrom: Date;
  effectiveTo: Date | null;
};

const db = vi.hoisted(() => ({
  rows: [] as Row[],
  audits: [] as string[],
  n: 0,
  products: [
    { id: "p1", storeId: "s1", sku: "GLV-1", deletedAt: null as Date | null },
    { id: "p2", storeId: "s1", sku: "glv-1", deletedAt: null as Date | null },
    { id: "p3", storeId: "s1", sku: "CATH-9", deletedAt: null as Date | null },
    { id: "gone", storeId: "s1", sku: "OLD", deletedAt: new Date("2026-12-01") as Date | null },
    { id: "other", storeId: "s2", sku: "X", deletedAt: null as Date | null },
  ],
}));

const match = (r: Record<string, unknown>, where: Record<string, unknown>) =>
  Object.entries(where).every(([k, c]) => {
    const v = r[k];
    if (c instanceof Date) return v instanceof Date && v.getTime() === c.getTime();
    if (c && typeof c === "object") {
      const cond = c as { in?: unknown[]; not?: unknown; equals?: string };
      if (cond.in) return cond.in.includes(v);
      if ("not" in cond) return v !== cond.not;
      if (cond.equals != null) return String(v).toLowerCase() === cond.equals.toLowerCase();
    }
    return v === c;
  });

vi.mock("@/server/db/client", () => {
  const adItemMapping = {
    findMany: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.filter((r) => match(r, where)),
    findFirst: async ({ where }: { where: Record<string, unknown> }) =>
      db.rows.find((r) => match(r, where)) ?? null,
    updateMany: async ({ where, data }: { where: Record<string, unknown>; data: Partial<Row> }) => {
      const hit = db.rows.filter((r) => match(r, where));
      for (const r of hit) Object.assign(r, data);
      return { count: hit.length };
    },
    update: async ({ where, data }: { where: { id: string }; data: Partial<Row> }) => {
      Object.assign(db.rows.find((r) => r.id === where.id)!, data);
    },
    create: async ({ data }: { data: Omit<Row, "id" | "effectiveTo"> }) => {
      // The real unique key: one row per store, platform, item and day.
      if (
        db.rows.some(
          (r) =>
            r.storeId === data.storeId &&
            r.platform === data.platform &&
            r.itemId === data.itemId &&
            r.effectiveFrom.getTime() === data.effectiveFrom.getTime(),
        )
      ) {
        throw Object.assign(new Error("Unique constraint failed"), { code: "P2002" });
      }
      db.n += 1;
      const row = { ...data, id: `m${db.n}`, effectiveTo: null } as Row;
      db.rows.push(row);
      return { id: row.id };
    },
  };
  const productWhere = (p: (typeof db.products)[number], where: Record<string, unknown>) =>
    Object.entries(where).every(([k, c]) => {
      if (k === "sku")
        return p.sku.toLowerCase() === (c as { equals: string }).equals.toLowerCase();
      return (p as Record<string, unknown>)[k] === c;
    });
  return {
    prisma: {
      adItemMapping,
      product: {
        findFirst: async ({ where }: { where: Record<string, unknown> }) =>
          db.products.find((p) => productWhere(p, where)) ?? null,
        findMany: async ({ where }: { where: Record<string, unknown> }) =>
          db.products.filter((p) => productWhere(p, where)),
      },
      productVariant: { findMany: async () => [] },
      // "vid" is the Super Admin.
      userRole: {
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
      },
      $transaction: async (fn: (tx: unknown) => unknown) => fn({ adItemMapping }),
    },
  };
});
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string }) => {
    db.audits.push(row.action);
  },
}));

import { clearItemMapping, decideItemMapping, findProductBySku } from "./item-mappings";

const ADMIN = ["marketing.manage_targets"];
const SUPER = [...ADMIN, "admin.manage_roles"];
const decide = (actor: string, perms: string[], productId: string | null, itemId = "ITEM-1") =>
  decideItemMapping({
    actorUserId: actor,
    actorPermissions: perms,
    storeId: "s1",
    platform: "google_ads",
    itemId,
    productId,
  });
const live = () => db.rows.filter((r) => r.effectiveTo === null);

beforeEach(() => {
  db.rows = [];
  db.audits = [];
  db.n = 0;
});

describe("decideItemMapping", () => {
  it("maps an item to a live store product and records it", async () => {
    await decide("amy", ADMIN, "p3");
    expect(live()).toEqual([
      expect.objectContaining({
        productId: "p3",
        status: "mapped",
        method: "manual",
        reviewedById: "amy",
      }),
    ]);
    expect(db.audits).toEqual(["marketing.item_mapped"]);
  });

  it("refuses a retired product, another store's product, or an unknown platform", async () => {
    await expect(decide("amy", ADMIN, "gone")).rejects.toThrow(/live products/);
    await expect(decide("amy", ADMIN, "other")).rejects.toThrow(/live products/);
    await expect(
      decideItemMapping({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        storeId: "s1",
        platform: "tiktok",
        itemId: "x",
        productId: "p3",
      }),
    ).rejects.toThrow(/Unknown platform/);
    expect(db.rows).toHaveLength(0);
  });

  it("a later decision ends the earlier row and keeps it; the same day replaces it", async () => {
    db.rows.push({
      id: "old",
      storeId: "s1",
      platform: "google_ads",
      itemId: "ITEM-1",
      productId: "p1",
      status: "mapped",
      method: "manual",
      reviewedById: "amy",
      reviewedAt: new Date("2026-12-01"),
      effectiveFrom: new Date("2026-12-01T00:00:00Z"),
      effectiveTo: null,
    });
    await decide("bob", ADMIN, "p3");
    expect(db.rows.find((r) => r.id === "old")!.effectiveTo).not.toBeNull();
    expect(live()).toHaveLength(1);
    await decide("bob", ADMIN, null);
    expect(live()).toEqual([expect.objectContaining({ status: "unmapped", productId: null })]);
    expect(db.rows).toHaveLength(2);
  });

  it("a Super Admin's decision is changed or cleared only by a Super Admin", async () => {
    await decide("vid", SUPER, "p3");
    await expect(decide("amy", ADMIN, "p1")).rejects.toThrow(/only a Super Admin/);
    const id = live()[0]!.id;
    await expect(
      clearItemMapping({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        storeId: "s1",
        mappingId: id,
      }),
    ).rejects.toThrow(/only a Super Admin/);
    await clearItemMapping({
      actorUserId: "vid",
      actorPermissions: SUPER,
      storeId: "s1",
      mappingId: id,
    });
    expect(live()).toHaveLength(0);
  });
});

describe("clearing then deciding again the same day", () => {
  it("reopens today's row instead of colliding with it", async () => {
    await decide("amy", ADMIN, "p3");
    const id = live()[0]!.id;
    await clearItemMapping({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      storeId: "s1",
      mappingId: id,
    });
    expect(live()).toHaveLength(0);
    await decide("amy", ADMIN, "p1");
    expect(live()).toEqual([expect.objectContaining({ id, productId: "p1", effectiveTo: null })]);
    expect(db.rows).toHaveLength(1);
  });

  it("an Admin cannot reopen a row a Super Admin decided and cleared today", async () => {
    await decide("vid", SUPER, "p3");
    const id = live()[0]!.id;
    await clearItemMapping({
      actorUserId: "vid",
      actorPermissions: SUPER,
      storeId: "s1",
      mappingId: id,
    });
    await expect(decide("amy", ADMIN, "p1")).rejects.toThrow(/only a Super Admin/);
  });
});

describe("findProductBySku", () => {
  it("finds the one live product with that SKU, and refuses none or several", async () => {
    expect(await findProductBySku("s1", "cath-9")).toBe("p3");
    await expect(findProductBySku("s1", "GLV-1")).rejects.toThrow(/2 products share/);
    await expect(findProductBySku("s1", "OLD")).rejects.toThrow(/No live product/);
    await expect(findProductBySku("s1", " ")).rejects.toThrow(/Give the product's SKU/);
  });
});

describe("the actions", () => {
  const action = readFileSync(
    join(__dirname, "../../../app/(dashboard)/marketing/intelligence/item-mappings/actions.ts"),
    "utf8",
  );
  it("need marketing.manage_targets, check the store, and write only through the service", () => {
    expect(
      action.match(/requirePermission\(PERMISSIONS\.MARKETING_MANAGE_TARGETS\)/g),
    ).toHaveLength(2);
    expect(action).toContain("listIntelligenceStores()");
    expect(action).not.toMatch(/prisma\.|integrations\/|fetch\(/);
  });
});
