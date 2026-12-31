/**
 * An unattended run making a new product visible (owner decision, 2026-12-31).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import { DEFAULT_AUTOPILOT_SETTINGS, type AutopilotSettings } from "./autopilot-settings";

const state = vi.hoisted(() => ({
  approval: { status: "approved", relatedEntityId: "run-1" } as {
    status: string;
    relatedEntityId: string;
  } | null,
  permissions: ["products.approve_bigcommerce_update"] as string[],
  calls: [] as { projectId: string; actorPermissions: readonly string[] }[],
  outcome: "made_visible" as "made_visible" | "already_visible" | "not_new" | "input" | "crash",
}));

vi.mock("@/server/db/client", () => ({
  prisma: { approval: { findUnique: async () => state.approval } },
}));
vi.mock("@/server/logger", () => ({ logger: { error: vi.fn() } }));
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

import { makeVisibleForRun } from "./autopilot-visibility";

const settings = (over: Partial<AutopilotSettings> = {}): AutopilotSettings => ({
  ...DEFAULT_AUTOPILOT_SETTINGS,
  publishMode: "images_and_description",
  makeNewProductsVisible: true,
  ...over,
});
const run = (over: Partial<AutopilotSettings> = {}, approvalId: string | null = "ap-1") =>
  makeVisibleForRun({
    runId: "run-1",
    approvalId,
    projectId: "p",
    actorUserId: "u",
    settings: settings(over),
  });

beforeEach(() => {
  state.approval = { status: "approved", relatedEntityId: "run-1" };
  state.permissions = ["products.approve_bigcommerce_update"];
  state.calls = [];
  state.outcome = "made_visible";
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

  it("is refused without the run's approval, or when the creator lost the permission", async () => {
    state.approval = null;
    expect((await run()).status).toBe("refused");
    state.approval = { status: "approved", relatedEntityId: "another-run" };
    expect((await run()).status).toBe("refused");
    state.approval = { status: "approved", relatedEntityId: "run-1" };
    state.permissions = ["products.update"];
    expect(await run()).toMatchObject({ status: "refused", message: /no longer holds/ });
    expect(state.calls).toEqual([]);
  });

  it("passes over a listing not created from a supplier's sheet, and reports other refusals and faults", async () => {
    state.outcome = "not_new";
    expect((await run()).status).toBe("not_new");
    state.outcome = "input";
    expect(await run()).toMatchObject({ status: "refused", message: /switched off/ });
    state.outcome = "crash";
    expect(await run()).toMatchObject({ status: "failed", message: /socket hang up/ });
  });
});

describe("wiring", () => {
  const read = (file: string) => readFileSync(join(__dirname, file), "utf8");

  it("the run calls it only after a product was published, and a refusal leaves the product for a person", () => {
    const autopilot = read("autopilot.ts");
    const published = autopilot.indexOf('if (outcome.status === "published") {');
    const call = autopilot.indexOf("const shown = await makeVisibleForRun({");
    expect(published).toBeGreaterThan(0);
    expect(call).toBeGreaterThan(published);
    expect(autopilot.match(/makeVisibleForRun\(/g)).toHaveLength(1);
    expect(autopilot).toContain('if (shown.status === "refused" || shown.status === "failed") {');
  });

  it("a run cannot ask to make products visible without publishing", () => {
    const autopilot = read("autopilot.ts");
    expect(autopilot).toContain(
      "if (settings.makeNewProductsVisible && !publishesToStore(settings)) {",
    );
  });
});
