/**
 * A Super Admin's competitors, pricing rules, supplier price updates and
 * pricing runs are changed only by a Super Admin (owner decisions,
 * 2026-12-31). Behaviour, against a fake database.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = Record<string, unknown> & { id: string; createdById: string | null };

const db = vi.hoisted(() => ({
  competitors: [] as Row[],
  rules: [] as Row[],
  updates: [] as (Row & { approvedById: string | null; status: string })[],
  runs: [] as (Row & { status: string })[],
  writes: [] as string[],
}));

vi.mock("@/server/db/client", () => {
  const table = (rows: () => Row[], name: string) => ({
    findUnique: async ({ where }: { where: { id?: string; name?: string } }) =>
      rows().find((r) => (where.id ? r.id === where.id : r.name === where.name)) ?? null,
    findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
      const row = rows().find((r) => r.id === where.id);
      if (!row) throw new Error("not found");
      return { ...row, _count: { observations: 0, productUrls: 0 } };
    },
    create: async ({ data }: { data: Row }) => {
      const row = { ...data, id: name + (rows().length + 1) };
      rows().push(row);
      db.writes.push(name + ":create");
      return row;
    },
    update: async () => {
      db.writes.push(name + ":update");
    },
    updateMany: async () => {
      db.writes.push(name + ":update");
      return { count: 1 };
    },
    delete: async () => {
      db.writes.push(name + ":delete");
    },
    count: async () => 2,
  });
  return {
    prisma: {
      userRole: {
        // "vid" is the Super Admin.
        findMany: async ({ where }: { where: { userId: { in: string[] } } }) =>
          where.userId.in.filter((id) => id === "vid").map((userId) => ({ userId })),
      },
      pricingCompetitor: table(() => db.competitors, "competitor"),
      pricingRule: {
        ...table(() => db.rules, "rule"),
        count: async () => 2,
        findFirst: async () => null,
      },
      supplierPriceUpdate: table(() => db.updates, "update"),
      pricingRun: table(() => db.runs, "run"),
      store: { count: async () => 1 },
    },
  };
});
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

import {
  createPricingCompetitor,
  deletePricingCompetitor,
  deletePricingRule,
  mayChangePricingRecord,
  setPricingCompetitorEnabled,
  updatePricingCompetitor,
} from "./index";
import { cancelDraftPricingRun } from "./runs";
import { cancelSupplierPriceUpdate } from "./supplier-price-update/service";

const ADMIN = ["pricing.view", "pricing.manage_competitors", "pricing.manage_rules"];
const SUPER = [...ADMIN, "admin.manage_roles"];

const input = {
  name: "Example Supply",
  siteType: "competitor_retailer",
  useForPriceChecks: true,
  useForComparisons: true,
  useForPhotos: true,
  baseUrl: "https://example.test",
  country: null,
  currency: "CAD",
  searchUrlTemplate: null,
  productUrlPattern: null,
  rateLimitPerHour: 60,
  termsReviewStatus: "pending",
  requiresManualUrlMapping: false,
  enabled: true,
  notes: null,
};

beforeEach(() => {
  db.competitors = [
    { id: "c-vid", name: "Super's site", createdById: "vid", enabled: true },
    { id: "c-amy", name: "Admin's site", createdById: "amy", enabled: true },
    { id: "c-old", name: "Old site", createdById: null, enabled: true },
  ];
  db.rules = [{ id: "r-vid", name: "Super's rule", createdById: "vid", storeId: null }];
  db.updates = [
    { id: "u-vid", createdById: "amy", approvedById: "vid", status: "approved" },
    { id: "u-amy", createdById: "amy", approvedById: null, status: "draft" },
  ];
  db.runs = [{ id: "run-vid", createdById: "vid", status: "draft" }];
  db.writes = [];
});

describe("competitors", () => {
  it("records who added one", async () => {
    await createPricingCompetitor({ actorUserId: "amy", input: { ...input, name: "New" } });
    expect(db.competitors.at(-1)).toMatchObject({ name: "New", createdById: "amy" });
  });

  it("an Admin cannot change, switch off or delete a Super Admin's, and nothing is written", async () => {
    await expect(
      updatePricingCompetitor({ actorUserId: "amy", actorPermissions: ADMIN, id: "c-vid", input }),
    ).rejects.toThrow(/only a Super Admin/);
    await expect(
      setPricingCompetitorEnabled({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        id: "c-vid",
        enabled: false,
      }),
    ).rejects.toThrow(/only a Super Admin/);
    await expect(
      deletePricingCompetitor({ actorUserId: "amy", actorPermissions: ADMIN, id: "c-vid" }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });

  it("nor one from before creators were recorded", async () => {
    await expect(
      deletePricingCompetitor({ actorUserId: "amy", actorPermissions: ADMIN, id: "c-old" }),
    ).rejects.toThrow(/only a Super Admin/);
  });

  it("an Admin may change an Admin's; a Super Admin may change anyone's", async () => {
    await setPricingCompetitorEnabled({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      id: "c-amy",
      enabled: false,
    });
    await deletePricingCompetitor({ actorUserId: "vid", actorPermissions: SUPER, id: "c-vid" });
    expect(db.writes).toEqual(["competitor:update", "competitor:delete"]);
  });

  it("the rule, on its own", async () => {
    expect(await mayChangePricingRecord(SUPER, null)).toBe(true);
    expect(await mayChangePricingRecord(ADMIN, null)).toBe(false);
    expect(await mayChangePricingRecord(ADMIN, "vid")).toBe(false);
    expect(await mayChangePricingRecord(ADMIN, "amy")).toBe(true);
  });
});

describe("pricing rules", () => {
  it("an Admin cannot delete a Super Admin's rule", async () => {
    await expect(
      deletePricingRule({ actorUserId: "amy", actorPermissions: ADMIN, id: "r-vid" }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });
});

describe("supplier price updates and pricing runs", () => {
  it("an Admin cannot cancel an update a Super Admin approved, and may cancel an Admin's", async () => {
    await expect(
      cancelSupplierPriceUpdate({ actorUserId: "amy", actorPermissions: ADMIN, updateId: "u-vid" }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
    await cancelSupplierPriceUpdate({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      updateId: "u-amy",
    });
    expect(db.writes).toEqual(["update:update"]);
  });

  it("an Admin cannot cancel a Super Admin's draft pricing run", async () => {
    await expect(
      cancelDraftPricingRun({ actorUserId: "amy", actorPermissions: ADMIN, runId: "run-vid" }),
    ).rejects.toThrow(/only a Super Admin/);
    await cancelDraftPricingRun({ actorUserId: "vid", actorPermissions: SUPER, runId: "run-vid" });
    expect(db.writes).toEqual(["run:update"]);
  });
});
