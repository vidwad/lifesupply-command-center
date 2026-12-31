/**
 * Deleting the selected projects from the list, and the list's two tabs
 * (product owner, 2026-12-29).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  title: string;
  confirmedTitle: string | null;
  status: string;
  productId: string | null;
  autopilotRunId: string | null;
};

const state = vi.hoisted(() => ({
  projects: [] as Row[],
  audits: [] as { action: string; entityId: string }[],
  /** Ids another person deletes after the selection was read. */
  vanish: new Set<string>(),
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findMany: async ({ where }: { where: { id: { in: string[] } } }) =>
        state.projects.filter((p) => where.id.in.includes(p.id)),
      findUniqueOrThrow: async ({ where }: { where: { id: string } }) => {
        const found = state.vanish.has(where.id)
          ? undefined
          : state.projects.find((p) => p.id === where.id);
        if (!found) throw Object.assign(new Error("No record was found"), { code: "P2025" });
        return {
          ...found,
          compositions: [],
          _count: { assets: 0, researchSources: 0, priceObservations: 0 },
        };
      },
      delete: async ({ where }: { where: { id: string } }) => {
        state.projects = state.projects.filter((p) => p.id !== where.id);
      },
    },
    productStudioRun: { findUnique: async () => null },
  },
}));
vi.mock("@/server/audit", () => ({
  writeAudit: async (row: { action: string; entityId: string }) => {
    state.audits.push({ action: row.action, entityId: row.entityId });
  },
}));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

import {
  deleteProductStudioProjects,
  MAX_BULK_DELETE,
  OPEN_STATUS_FILTER_KEYS,
  COMPLETED_STATUS_FILTER_KEYS,
  PROJECT_STATUS_FILTER_KEYS,
  projectTabFor,
} from "./index";

const row = (id: string, status = "draft"): Row => ({
  id,
  title: `Project ${id}`,
  confirmedTitle: null,
  status,
  productId: null,
  autopilotRunId: null,
});

beforeEach(() => {
  state.projects = [row("a"), row("b", "researching"), row("c", "approved")];
  state.audits = [];
  state.vanish = new Set();
});

describe("deleting the selected projects", () => {
  it("deletes each one as its own card would, with an audit entry each", async () => {
    const result = await deleteProductStudioProjects({
      projectIds: ["a", "c"],
      actorUserId: "u",
      actorPermissions: ["admin.manage_roles"],
    });
    expect(result).toEqual({ deleted: 2, refused: [] });
    expect(state.projects.map((p) => p.id)).toEqual(["b"]);
    expect(state.audits).toEqual([
      { action: "product_studio.project_deleted", entityId: "a" },
      { action: "product_studio.project_deleted", entityId: "c" },
    ]);
  });

  it("a project with work in progress is kept and named, and the others still go", async () => {
    const result = await deleteProductStudioProjects({
      projectIds: ["a", "b", "c"],
      actorUserId: "u",
      actorPermissions: ["admin.manage_roles"],
    });
    expect(result.deleted).toBe(2);
    expect(result.refused).toHaveLength(1);
    expect(result.refused[0]?.title).toBe("Project b");
    expect(result.refused[0]?.reason).toMatch(/work in progress/);
    expect(state.projects.map((p) => p.id)).toEqual(["b"]);
  });

  it("a project deleted elsewhere during the run is passed over, not an error", async () => {
    state.vanish.add("a");
    const result = await deleteProductStudioProjects({
      projectIds: ["a", "c"],
      actorUserId: "u",
      actorPermissions: ["admin.manage_roles"],
    });
    expect(result).toEqual({ deleted: 1, refused: [] });
    expect(state.audits.map((a) => a.entityId)).toEqual(["c"]);
  });

  it("passes over ids that are gone or repeated, and refuses none or too many", async () => {
    const result = await deleteProductStudioProjects({
      projectIds: ["a", "a", "zz"],
      actorUserId: "u",
      actorPermissions: ["admin.manage_roles"],
    });
    expect(result).toEqual({ deleted: 1, refused: [] });
    await expect(
      deleteProductStudioProjects({
        projectIds: [],
        actorUserId: "u",
        actorPermissions: ["admin.manage_roles"],
      }),
    ).rejects.toThrow(/Select at least one/);
    const many = Array.from({ length: MAX_BULK_DELETE + 1 }, (_, i) => `p${i}`);
    await expect(
      deleteProductStudioProjects({
        projectIds: many,
        actorUserId: "u",
        actorPermissions: ["admin.manage_roles"],
      }),
    ).rejects.toThrow(/up to 100/);
    expect(state.projects.map((p) => p.id)).toEqual(["b", "c"]);
  });

  it("the action asks for the Studio permissions and the button asks twice", () => {
    const dir = join(__dirname, "..", "..", "..", "app", "(dashboard)", "products", "studio");
    const actions = readFileSync(join(dir, "actions.ts"), "utf8").replace(/\r\n/g, "\n");
    const body = actions.slice(actions.indexOf("export async function deleteProjectsAction"));
    expect(body.indexOf("await requireStudioUser()")).toBeGreaterThan(0);
    expect(body.indexOf("await requireStudioUser()")).toBeLessThan(
      body.indexOf("deleteProductStudioProjects("),
    );
    const bar = readFileSync(join(dir, "report-bar.tsx"), "utf8").replace(/\r\n/g, "\n");
    // The first press only opens the confirmation; only Confirm calls the action.
    expect(bar.match(/deleteProjectsAction\(/g)?.length).toBe(1);
    expect(bar).toContain("onClick={deleteSelected}");
    expect(bar).toContain("setConfirming(true)");
  });
});

describe("the list's two tabs", () => {
  it("every status pill is on exactly one tab", () => {
    const both = [...OPEN_STATUS_FILTER_KEYS, ...COMPLETED_STATUS_FILTER_KEYS];
    expect([...both].sort()).toEqual([...PROJECT_STATUS_FILTER_KEYS].sort());
    expect(COMPLETED_STATUS_FILTER_KEYS).toEqual(["approved"]);
  });

  it("a status or the removed view names its tab; otherwise open unless completed is asked", () => {
    const none = { status: undefined, listing: undefined };
    expect(projectTabFor({ tab: undefined, ...none })).toBe("open");
    expect(projectTabFor({ tab: "anything", ...none })).toBe("open");
    expect(projectTabFor({ tab: "completed", ...none })).toBe("completed");
    expect(projectTabFor({ tab: undefined, status: "approved", listing: undefined })).toBe(
      "completed",
    );
    expect(projectTabFor({ tab: "completed", status: "failed", listing: undefined })).toBe("open");
    expect(projectTabFor({ tab: undefined, status: undefined, listing: "removed" })).toBe(
      "completed",
    );
  });

  it("a batch with nothing open opens on Completed, unless a tab is asked for", () => {
    const none = { status: undefined, listing: undefined };
    const done = { open: 0, completed: 3 };
    expect(projectTabFor({ tab: undefined, ...none, batchCounts: done })).toBe("completed");
    expect(projectTabFor({ tab: "open", ...none, batchCounts: done })).toBe("open");
    expect(projectTabFor({ tab: undefined, ...none, batchCounts: { open: 1, completed: 3 } })).toBe(
      "open",
    );
    expect(projectTabFor({ tab: undefined, ...none, batchCounts: { open: 0, completed: 0 } })).toBe(
      "open",
    );
  });

  it("open leaves out removed listings; completed takes approved, archived and removed", () => {
    const service = readFileSync(join(__dirname, "index.ts"), "utf8").replace(/\r\n/g, "\n");
    expect(service).toContain(
      'const COMPLETED_STATUSES: readonly ProductStudioProjectStatus[] = ["approved", "archived"];',
    );
    expect(service).toContain(
      'if (!filter.status && filter.tab === "open") where.status = { in: [...OPEN_STATUSES] };',
    );
    expect(service).toContain("{ status: { in: [...COMPLETED_STATUSES] } },");
  });
});
