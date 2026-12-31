/**
 * An unattended run making a new product visible (owner decision, 2026-12-31).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_AUTOPILOT_SETTINGS, type AutopilotSettings } from "./autopilot-settings";

const state = vi.hoisted(() => ({
  publishedImages: 1,
  archived: 0,
  shownBefore: 0,
  flagsOn: true,
  cancelRequestedAt: null as Date | null,
  approval: { status: "approved", relatedEntityId: "run-1" } as {
    status: string;
    relatedEntityId: string;
  } | null,
  permissions: ["products.approve_bigcommerce_update"] as string[],
  calls: [] as { projectId: string; actorPermissions: readonly string[] }[],
  outcome: "made_visible" as "made_visible" | "already_visible" | "not_new" | "input" | "crash",
  readThrows: false,
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findMany: async ({ where }: { where: { productId: string } }) =>
        where.productId === "prod" ? [{ id: "p" }, { id: "p-old" }] : [],
      findUnique: async ({
        select,
      }: {
        select: { assets: { where: { kind: string; publishedAt: { not: null } } } };
      }) => {
        if (state.readThrows) throw new Error("connection reset");
        // Only this project's generated images count, not a store photo.
        const counts =
          select.assets.where.kind === "generated" && select.assets.where.publishedAt.not === null;
        return {
          assets: counts
            ? Array.from({ length: state.publishedImages }, (_, i) => ({ id: "g" + i }))
            : [{ id: "store-photo" }],
          product: {
            id: "prod",
            name: "ZOLL SurePower charger",
            sku: "ZOLL 8200-000100-06",
            storeId: "ls",
            sourceSystem: "bigcommerce",
            sourceId: "85984",
            deletedAt: null,
            store: { name: "LifeSupply.ca" },
          },
        };
      },
    },
    supplierListingArchiveLog: {
      count: async ({
        where,
      }: {
        where: { storeId: string; bigcommerceProductId: string; status: string };
      }) =>
        where.storeId === "ls" && where.bigcommerceProductId === "85984" && where.status === "sent"
          ? state.archived
          : 0,
    },
    auditLog: {
      // Applies the filter: the index-served project look-up, the action, and
      // both JSON paths (BigCommerce ids repeat across stores).
      count: async ({
        where,
      }: {
        where: {
          entityType: string;
          entityId: { in: string[] };
          action: string;
          AND: { afterData: { path: string[]; equals: string } }[];
        };
      }) => {
        const paths = Object.fromEntries(
          where.AND.map((c) => [c.afterData.path.join("."), c.afterData.equals]),
        );
        const ok =
          where.entityType === "ProductStudioProject" &&
          where.entityId.in.includes("p-old") &&
          where.action === "product_studio.listing_made_visible" &&
          paths.storeId === "ls" &&
          paths.sourceProductId === "85984";
        return ok ? state.shownBefore : 0;
      },
    },
    productStudioRun: {
      findUnique: async () => ({ cancelRequestedAt: state.cancelRequestedAt, approvalId: "ap-1" }),
    },
    approval: { findUnique: async () => state.approval },
  },
}));
vi.mock("@/server/logger", () => ({ logger: { error: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ isFeatureOn: async () => state.flagsOn }));
vi.mock("./index", () => ({
  ProductStudioInputError: class ProductStudioInputError extends Error {},
}));
vi.mock("./autopilot-publish", () => ({
  loadCurrentPermissions: async () => state.permissions,
}));
vi.mock("./make-visible", async () => {
  const { ProductStudioInputError } = await import("./index");
  class NotSupplierCreatedListingError extends ProductStudioInputError {}
  return {
    NotSupplierCreatedListingError,
    makeStudioListingVisible: async (args: {
      projectId: string;
      actorPermissions: readonly string[];
    }) => {
      state.calls.push(args);
      if (state.outcome === "not_new") throw new NotSupplierCreatedListingError("not created here");
      if (state.outcome === "input") throw new ProductStudioInputError("switched off");
      if (state.outcome === "crash") throw new Error("socket hang up");
      return { status: state.outcome, message: "Shown." };
    },
  };
});

import { applyRunVisibility, makeVisibleForRun } from "./autopilot-visibility";

const settings = (over: Partial<AutopilotSettings> = {}): AutopilotSettings => ({
  ...DEFAULT_AUTOPILOT_SETTINGS,
  publishMode: "images_and_description",
  makeNewProductsVisible: true,
  ...over,
});
const run = (over: Partial<AutopilotSettings> = {}, partial = false) =>
  makeVisibleForRun({
    runId: "run-1",
    approvalId: "ap-1",
    projectId: "p",
    actorUserId: "u",
    settings: settings(over),
    partial,
  });

beforeEach(() => {
  state.publishedImages = 1;
  state.archived = 0;
  state.shownBefore = 0;
  state.flagsOn = true;
  state.cancelRequestedAt = null;
  state.approval = { status: "approved", relatedEntityId: "run-1" };
  state.permissions = ["products.approve_bigcommerce_update"];
  state.calls = [];
  state.outcome = "made_visible";
  state.readThrows = false;
});

describe("makeVisibleForRun", () => {
  it("does nothing unless the run asked for it and publishes", async () => {
    expect(await run({ makeNewProductsVisible: false })).toEqual({ status: "not_requested" });
    expect(await run({ publishMode: "none" })).toEqual({ status: "not_requested" });
    expect(state.calls).toEqual([]);
  });

  it("shows the listing through the same service, with the creator's current permissions", async () => {
    expect(await run()).toEqual({ status: "made_visible", message: "Shown." });
    expect(state.calls).toEqual([
      { actorUserId: "u", actorPermissions: state.permissions, projectId: "p" },
    ]);
  });

  it("holds back a product published under the minimum, or with no image of its own on the listing", async () => {
    expect(await run({}, true)).toMatchObject({ status: "held_back", message: /not every/ });
    state.publishedImages = 0;
    expect(await run()).toMatchObject({
      status: "held_back",
      message: /none of this project's images/,
    });
    expect(state.calls).toEqual([]);
  });

  it("passes over a listing the archive hid, or one shown before", async () => {
    state.archived = 1;
    expect(await run()).toMatchObject({ status: "held_back", message: /archive/ });
    state.archived = 0;
    state.shownBefore = 1;
    expect(await run()).toMatchObject({ status: "held_back", message: /shown before/ });
    expect(state.calls).toEqual([]);
  });

  it("is refused when the run was stopped or its switch is off", async () => {
    state.cancelRequestedAt = new Date();
    expect(await run()).toMatchObject({ status: "refused", message: /stopped/ });
    state.cancelRequestedAt = null;
    state.flagsOn = false;
    expect(await run()).toMatchObject({ status: "refused", message: /turned off/ });
    expect(state.calls).toEqual([]);
  });

  it("is refused without an approved approval for this run, or when the creator lost the permission", async () => {
    for (const approval of [
      null,
      { status: "pending", relatedEntityId: "run-1" },
      { status: "rejected", relatedEntityId: "run-1" },
      { status: "approved", relatedEntityId: "another-run" },
    ]) {
      state.approval = approval;
      expect((await run()).status, JSON.stringify(approval)).toBe("refused");
    }
    state.approval = { status: "approved", relatedEntityId: "run-1" };
    state.permissions = ["products.update"];
    expect(await run()).toMatchObject({ status: "refused", message: /no longer holds/ });
    expect(state.calls).toEqual([]);
  });

  it("passes over a listing not created from a supplier's sheet, and reports refusals and faults", async () => {
    state.outcome = "not_new";
    expect((await run()).status).toBe("held_back");
    state.outcome = "input";
    expect(await run()).toMatchObject({ status: "refused", message: /switched off/ });
    state.outcome = "crash";
    expect(await run()).toMatchObject({ status: "failed", message: /socket hang up/ });
  });

  it("never throws: a database fault in its own checks is a failed outcome", async () => {
    state.readThrows = true;
    expect(await run()).toMatchObject({ status: "failed", message: /connection reset/ });
  });
});

describe("applyRunVisibility", () => {
  const done = { stage: "done" as const, note: "Published." };

  it("leaves the product as it was when nothing was asked", () => {
    expect(applyRunVisibility(done, { status: "not_requested" })).toEqual(done);
  });

  it("adds the outcome to the note, and a refusal or fault leaves the product for a person", () => {
    expect(applyRunVisibility(done, { status: "made_visible", message: "Shown." })).toEqual({
      stage: "done",
      note: "Published. Shown.",
    });
    expect(applyRunVisibility(done, { status: "held_back", message: "Left hidden." })).toEqual({
      stage: "done",
      note: "Published. Left hidden.",
    });
    for (const status of ["refused", "failed"] as const) {
      const after = applyRunVisibility(done, { status, message: "No." });
      expect(after.stage).toBe("attention");
      expect(after.note).toContain("Published. No.");
      expect(after.note).toContain("Make it visible from the project page");
    }
  });
});

describe("settings and wiring", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("a run frozen before the setting existed does not make anything visible", async () => {
    const { parseAutopilotSettings } = await import("./autopilot-settings");
    const { makeNewProductsVisible: _dropped, ...older } = DEFAULT_AUTOPILOT_SETTINGS;
    expect(parseAutopilotSettings({ ...older, publishMode: "all" }).makeNewProductsVisible).toBe(
      false,
    );
  });

  it("the run calls it once, after the publish step, with the product's partial flag and the frozen settings", () => {
    const autopilot = read("autopilot.ts");
    const published = autopilot.indexOf('if (outcome.status === "published") {');
    const call = autopilot.indexOf("const shown = await makeVisibleForRun({");
    expect(published).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(published);
    expect(autopilot.match(/makeVisibleForRun\(/g)).toHaveLength(1);
    expect(autopilot).toContain(
      'if (outcome.status === "published" || outcome.status === "nothing") {',
    );
    const args = autopilot.slice(call, autopilot.indexOf("});", call));
    expect(args).toContain("settings,");
    expect(args).toContain("partial,");
    expect(args).not.toMatch(/makeNewProductsVisible/);
    expect(autopilot).toContain("({ stage, note } = applyRunVisibility({ stage, note }, shown));");
  });

  it("a run cannot ask to make products visible without publishing", () => {
    expect(read("autopilot.ts")).toContain(
      "if (settings.makeNewProductsVisible && !publishesToStore(settings)) {",
    );
  });
});
