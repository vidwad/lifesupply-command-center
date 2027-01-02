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
  sendRuns: [] as { id: string; startedById: string | null; updateId: string; status: string }[],
  planRun: null as null | { id: string; status: string; dailyBatchSize: number; items: Row[] },
  mappings: [] as {
    competitorId: string;
    competitorUrl: string;
    productId: string;
    verifiedAt: Date | null;
  }[],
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
    findMany: async (args?: { where?: { id?: { not?: string } } }) =>
      rows().filter((r) => !args?.where?.id?.not || r.id !== args.where.id.not),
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
        findMany: async ({ where }: { where: { enabled?: boolean; storeId?: string | null } }) =>
          db.rules
            .filter(
              (r) =>
                (where.enabled == null || r.enabled === where.enabled) &&
                r.storeId === where.storeId,
            )
            .sort((a, b) => Number(b.updatedAt ?? 0) - Number(a.updatedAt ?? 0)),
      },
      supplierPriceUpdate: table(() => db.updates, "update"),
      pricingRun: {
        ...table(() => db.runs, "run"),
        findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
          if (db.planRun && db.planRun.id === where.id) return db.planRun;
          const row = db.runs.find((r) => r.id === where.id);
          if (!row) throw new Error("not found");
          return row;
        },
      },
      supplierPriceSendRun: {
        // Resolves the required \`update\` relation, as Prisma does.
        findUnique: async ({ where }: { where: { id: string } }) => {
          const run = db.sendRuns.find((r) => r.id === where.id);
          if (!run) return null;
          const update = db.updates.find((u) => u.id === run.updateId)!;
          return {
            ...run,
            supplierPriceUpdateId: run.updateId,
            update: { createdById: update.createdById, approvedById: update.approvedById },
          };
        },
        updateMany: async () => {
          db.writes.push("sendRun:stop");
          return { count: 1 };
        },
      },
      competitorPriceObservation: { count: async () => 0 },
      productCompetitorUrl: {
        findMany: async ({ where }: { where: { competitorId: { in: string[] } } }) =>
          db.mappings.filter((m) => where.competitorId.in.includes(m.competitorId)),
      },
      store: { count: async () => 1 },
    },
  };
});
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/services/feature-flags", () => ({
  requireFeature: vi.fn(),
  isFeatureOn: async () => true,
}));

import {
  createPricingCompetitor,
  deletePricingCompetitor,
  deletePricingRule,
  mayChangePricingRecord,
  setPricingCompetitorEnabled,
  updatePricingCompetitor,
} from "./index";
import { planObservationBatch } from "./observations";
import { pickGoverningRule, pickStoreOrGlobal } from "./rule-resolution";
import { cancelDraftPricingRun, resolveMinCostMultiplier } from "./runs";
import { requestStopSupplierPriceRun, startSupplierPriceRun } from "./supplier-price-send/run";
import {
  approveSupplierPriceUpdate,
  cancelSupplierPriceUpdate,
  decideApprovedSupplierPriceUpdateItems,
  decideSupplierPriceUpdateItems,
} from "./supplier-price-update/service";
import { setPricingRuleEnabled, updatePricingRule } from "./index";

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
  db.sendRuns = [{ id: "send-1", startedById: "vid", updateId: "u-vid", status: "running" }];
  db.planRun = null;
  db.mappings = [];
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

const ruleInput = {
  name: "Super's rule",
  storeId: null,
  minCostMultiplier: 1.4,
  defaultUndercutAmount: 0.01,
  defaultUndercutPct: null,
  maxIncreasePct: 10,
  maxDecreasePct: 20,
  dailyBatchSize: 300,
  minConfidence: 0.85,
  evidenceFreshnessHours: 48,
  requiresApproval: true,
  autoApproveEligible: false,
  enabled: true,
  notes: null,
};

describe("rules: every change is guarded", () => {
  it("an Admin cannot edit or switch off a Super Admin's rule", async () => {
    await expect(
      updatePricingRule({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        id: "r-vid",
        input: ruleInput,
      }),
    ).rejects.toThrow(/only a Super Admin/);
    await expect(
      setPricingRuleEnabled({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        id: "r-vid",
        enabled: false,
      }),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });

  it("records who created a rule", async () => {
    const { createPricingRule } = await import("./index");
    await createPricingRule({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: { ...ruleInput, name: "Amy's rule" },
    });
    expect(db.rules.at(-1)).toMatchObject({ name: "Amy's rule", createdById: "amy" });
  });

  it("a newer rule does not displace a Super Admin's in the same scope", async () => {
    const at = (iso: string) => new Date(iso);
    const superRule = {
      id: "g1",
      name: "Global",
      createdById: "vid",
      storeId: null,
      enabled: true,
      minCostMultiplier: 1.4,
      updatedAt: at("2026-10-01"),
    };
    const newer = {
      id: "g2",
      name: "Global 2",
      createdById: "amy",
      storeId: null,
      enabled: true,
      minCostMultiplier: 1.0,
      updatedAt: at("2026-12-31"),
    };
    db.rules = [superRule, newer];
    expect(await resolveMinCostMultiplier("store-1")).toBe(1.4);
    // With no Super Admin rule in scope, the newest governs.
    db.rules = [{ ...superRule, createdById: "bob" }, newer];
    expect(await resolveMinCostMultiplier("store-1")).toBe(1.0);
    // A rule from before creators were recorded counts as a Super Admin's.
    expect(pickGoverningRule([{ createdById: "amy" }, { createdById: null }], new Set())).toEqual({
      createdById: null,
    });
  });
});

describe("one entry per website", () => {
  it("refuses a second entry for a site already on the list", async () => {
    db.competitors = [
      { id: "c1", name: "ExampleMed", createdById: "vid", baseUrl: "https://www.examplemed.test" },
    ];
    await expect(
      createPricingCompetitor({
        actorUserId: "amy",
        input: { ...input, name: "ExampleMed CA", baseUrl: "https://examplemed.test/ca" },
      }),
    ).rejects.toThrow(/already on the list/);
    expect(db.writes).toEqual([]);
  });
});

describe("supplier price updates: approve, decide, send, stop", () => {
  it("an Admin cannot approve or decide lines on a Super Admin's update", async () => {
    await expect(
      approveSupplierPriceUpdate({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        updateId: "u-vid",
      } as never),
    ).rejects.toThrow(/only a Super Admin/);
    await expect(
      decideSupplierPriceUpdateItems({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        updateId: "u-vid",
        decision: "skip",
        itemIds: ["x"],
      } as never),
    ).rejects.toThrow(/only a Super Admin/);
    await expect(
      decideApprovedSupplierPriceUpdateItems({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        updateId: "u-vid",
        decision: "skip",
        itemIds: ["x"],
        kind: "new_product",
      } as never),
    ).rejects.toThrow(/only a Super Admin/);
    expect(db.writes).toEqual([]);
  });

  it("a holder of the send permission cannot start or stop a send on a Super Admin's update", async () => {
    const SENDER = [...ADMIN, "pricing.writeback_bigcommerce"];
    await expect(
      requestStopSupplierPriceRun({
        runId: "send-1",
        actorUserId: "amy",
        actorPermissions: SENDER,
      }),
    ).rejects.toThrow(/only a Super Admin can stop it/);
    // The run's starter alone does not decide it: the update's approver counts.
    db.sendRuns[0]!.startedById = "amy";
    await expect(
      requestStopSupplierPriceRun({
        runId: "send-1",
        actorUserId: "amy",
        actorPermissions: SENDER,
      }),
    ).rejects.toThrow(/only a Super Admin can stop it/);
    expect(db.writes).toEqual([]);
    await expect(
      startSupplierPriceRun({
        updateId: "u-vid",
        kind: "send",
        actorUserId: "amy",
        actorPermissions: SENDER,
        now: new Date("2027-01-01T15:00:00Z"),
      }),
    ).rejects.toThrow(/only a Super Admin can send it/);
  });
});

describe("price checks never plan a manufacturer or an unticked site", () => {
  it("produces no target for either, and says why", async () => {
    const site = {
      createdById: null,
      enabled: true,
      termsReviewStatus: "reviewed_allowed",
      rateLimitPerHour: 60,
    };
    db.competitors = [
      {
        ...site,
        id: "maker",
        name: "Maker",
        baseUrl: "https://maker.test",
        siteType: "manufacturer",
        useForPriceChecks: true,
      },
      {
        ...site,
        id: "quiet",
        name: "Quiet",
        baseUrl: "https://quiet.test",
        siteType: "competitor_retailer",
        useForPriceChecks: false,
      },
    ];
    db.mappings = [
      {
        competitorId: "maker",
        competitorUrl: "https://maker.test/p",
        productId: "prod",
        verifiedAt: new Date(),
      },
      {
        competitorId: "quiet",
        competitorUrl: "https://quiet.test/p",
        productId: "prod",
        verifiedAt: new Date(),
      },
    ];
    db.planRun = {
      id: "plan",
      status: "draft",
      dailyBatchSize: 10,
      items: [
        {
          id: "i1",
          createdById: null,
          sku: "S1",
          productId: "prod",
          productVariantId: null,
          status: "pending",
          blockedReason: null,
          costPrice: 1,
          floorPrice: 1,
          metadata: null,
          productName: "P",
        },
      ],
    };
    const plan = await planObservationBatch({ pricingRunId: "plan" });
    expect(plan.targets).toEqual([]);
    expect(plan.skipCounts["competitor:not_for_price_checks"]).toBe(2);
  });
});

describe("the pricing actions pass the person's own permissions", () => {
  it("every guarded call passes user.permissions", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const root = join(__dirname, "../../../app/(dashboard)/products/pricing");
    const all = ["actions.ts", "supplier-updates/actions.ts", "runs/actions.ts"]
      .map((f) => readFileSync(join(root, f), "utf8"))
      .join("\n");
    expect(all).not.toMatch(/actorPermissions: \[/);
    for (const fn of [
      "updatePricingCompetitor",
      "setPricingCompetitorEnabled",
      "deletePricingCompetitor",
      "updatePricingRule",
      "setPricingRuleEnabled",
      "deletePricingRule",
      "approveSupplierPriceUpdate",
      "cancelSupplierPriceUpdate",
      "cancelDraftPricingRun",
    ]) {
      const at = all.indexOf("await " + fn + "({");
      expect(at, fn).toBeGreaterThan(-1);
      expect(all.slice(at, at + 200), fn).toContain("actorPermissions: user.permissions");
    }
    // Line decisions go through one input object.
    expect(all).toMatch(
      /const input = \{\s*actorUserId: user\.id,\s*actorPermissions: user\.permissions,/,
    );
  });
});

describe("the guards the last review asked to test", () => {
  it("editing an entry to another entry's website is refused too", async () => {
    db.competitors = [
      { id: "c1", name: "ExampleMed", createdById: "amy", baseUrl: "https://examplemed.test" },
      { id: "c2", name: "Other", createdById: "amy", baseUrl: "https://other.test" },
    ];
    await expect(
      updatePricingCompetitor({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        id: "c2",
        input: { ...input, name: "Other", baseUrl: "https://www.examplemed.test/" },
      }),
    ).rejects.toThrow(/already on the list/);
  });

  it("a batch sent by hand on a Super Admin's update is refused", async () => {
    const { sendSupplierPriceBatch } = await import("./supplier-price-send/send");
    await expect(
      sendSupplierPriceBatch({
        updateId: "u-vid",
        actorUserId: "amy",
        actorPermissions: [...ADMIN, "pricing.writeback_bigcommerce"],
        batchSize: 10,
      }),
    ).rejects.toThrow(/only a Super Admin can send it or put prices back/);
  });

  it("a cancel lands only if nobody approved the update meanwhile", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const service = readFileSync(join(__dirname, "supplier-price-update/service.ts"), "utf8");
    expect(service).toContain(
      "where: { id: update.id, status: update.status, approvedById: update.approvedById },",
    );
  });

  it("a running price check re-reads each site before contacting it", async () => {
    const { readFileSync } = await import("node:fs");
    const { join } = await import("node:path");
    const check = readFileSync(
      join(__dirname, "../../inngest/functions/pricing/competitor-check.ts"),
      "utf8",
    );
    const reread = check.indexOf("const current = await prisma.pricingCompetitor.findUnique(");
    const fetch = check.indexOf("await fetchCompetitorPage(target.competitorUrl)");
    expect(reread).toBeGreaterThan(0);
    expect(reread).toBeLessThan(fetch);
    expect(check).toContain("!canContactCompetitor(current, { checksInLastHour: 0 }).allowed");
  });
});

describe("store rules over a Super Admin's global rule (owner decision, 2027-01-01)", () => {
  const globalBy = (createdById: string | null) => ({
    id: "g",
    name: "Global",
    createdById,
    storeId: null,
    enabled: true,
    minCostMultiplier: 1.4,
    updatedAt: new Date("2026-10-01"),
  });
  const storeBy = (createdById: string) => ({
    id: "s",
    name: "Store rule",
    createdById,
    storeId: "store-1",
    enabled: true,
    minCostMultiplier: 1.1,
    updatedAt: new Date("2026-12-01"),
  });

  it("an Admin cannot create a store rule while the global rule is a Super Admin's", async () => {
    const { createPricingRule } = await import("./index");
    for (const owner of ["vid", null]) {
      db.rules = [globalBy(owner)];
      db.writes = [];
      await expect(
        createPricingRule({
          actorUserId: "amy",
          actorPermissions: ADMIN,
          input: { ...ruleInput, name: "Amy's store rule", storeId: "store-1", enabled: true },
        }),
      ).rejects.toThrow(/only a Super Admin can set a store rule/);
      expect(db.writes).toEqual([]);
    }
  });

  it("a Super Admin can; an Admin can when the global rule is an Admin's", async () => {
    const { createPricingRule } = await import("./index");
    db.rules = [globalBy("vid")];
    await createPricingRule({
      actorUserId: "vid",
      actorPermissions: SUPER,
      input: { ...ruleInput, name: "Vid's store rule", storeId: "store-1", enabled: true },
    });
    db.rules = [globalBy("bob")];
    await createPricingRule({
      actorUserId: "amy",
      actorPermissions: ADMIN,
      input: { ...ruleInput, name: "Amy's store rule", storeId: "store-1", enabled: true },
    });
    expect(db.writes).toEqual(["rule:create", "rule:create"]);
  });

  it("an Admin cannot switch on a store rule over a Super Admin's global rule", async () => {
    db.rules = [globalBy("vid"), { ...storeBy("amy"), enabled: false }];
    await expect(
      setPricingRuleEnabled({
        actorUserId: "amy",
        actorPermissions: ADMIN,
        id: "s",
        enabled: true,
      }),
    ).rejects.toThrow(/only a Super Admin can set a store rule/);
    expect(db.writes).toEqual([]);
  });

  it("a store rule someone else set up gives way to a Super Admin's global rule", async () => {
    db.rules = [globalBy("vid"), storeBy("amy")];
    expect(await resolveMinCostMultiplier("store-1")).toBe(1.4);
    db.rules = [globalBy("vid"), storeBy("vid")];
    expect(await resolveMinCostMultiplier("store-1")).toBe(1.1);
    db.rules = [globalBy("bob"), storeBy("amy")];
    expect(await resolveMinCostMultiplier("store-1")).toBe(1.1);
    expect(pickStoreOrGlobal(null, { createdById: "vid" }, new Set(["vid"]))).toEqual({
      createdById: "vid",
    });
  });
});
