/**
 * The two tabs and their counts, evaluated (product owner, 2026-12-29): the
 * real where clause is run over an in-memory table, so the lists and the
 * counts are shown to agree and the tabs to split every project exactly once.
 */
import { describe, expect, it, vi } from "vitest";

type Row = {
  id: string;
  status: string;
  batchId: string | null;
  product: { deletedAt: Date | null } | null;
};

const table = vi.hoisted(() => ({ rows: [] as Row[] }));

// Evaluates the parts of a Prisma where clause projectWhere writes.
function matches(row: Row, where: Record<string, unknown> | undefined): boolean {
  if (!where) return true;
  for (const [key, value] of Object.entries(where)) {
    if (value === undefined) continue;
    const v = value as Record<string, unknown>;
    if (key === "OR" && !(value as Record<string, unknown>[]).some((w) => matches(row, w)))
      return false;
    if (key === "AND" && !(value as Record<string, unknown>[]).every((w) => matches(row, w)))
      return false;
    if (key === "NOT" && matches(row, v)) return false;
    if (key === "status" && !(v.in as string[]).includes(row.status)) return false;
    if (key === "id" && !(v.in as string[]).includes(row.id)) return false;
    if (key === "batchId" && row.batchId !== value) return false;
    if (key === "product") {
      // Only { deletedAt: { not: null } } is written: "the product was removed".
      if (!row.product || row.product.deletedAt === null) return false;
    }
  }
  return true;
}

vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: {
      findMany: async ({ where }: { where: Record<string, unknown> }) =>
        table.rows.filter((row) => matches(row, where)),
      count: async ({ where }: { where: Record<string, unknown> }) =>
        table.rows.filter((row) => matches(row, where)).length,
      groupBy: async ({ where }: { where: Record<string, unknown> }) => {
        const by = new Map<string, number>();
        for (const row of table.rows.filter((r) => matches(r, where)))
          by.set(row.status, (by.get(row.status) ?? 0) + 1);
        return [...by].map(([status, n]) => ({ status, _count: { _all: n } }));
      },
    },
  },
}));
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

import {
  countProductStudioProjectsByStatus,
  listProductStudioProjects,
  PROJECT_STATUS_FILTER_KEYS,
} from "./index";

const STATUSES = [
  "draft",
  "research_queued",
  "researching",
  "ready_to_generate",
  "generating",
  "needs_review",
  "approved",
  "failed",
  "archived",
];
let n = 0;
for (const batchId of ["b1", "b2", null]) {
  for (const status of STATUSES) {
    for (const product of [null, { deletedAt: null }, { deletedAt: new Date() }]) {
      table.rows.push({ id: `p${n++}`, status, batchId, product });
    }
  }
}

const ids = (rows: { id: string }[]) => rows.map((r) => r.id).sort();

describe.each([
  ["every project", {}],
  ["a batch", { batchId: "b1" }],
  ["a batch with projects beside it", { batchId: "b1", includeIds: ["p60", "p61", "p62"] }],
])("the tabs over %s", (_label, scope) => {
  it("lists agree with counts, and the tabs split the scope exactly once", async () => {
    const counts = await countProductStudioProjectsByStatus(scope);
    const open = await listProductStudioProjects({ ...scope, tab: "open" });
    const completed = await listProductStudioProjects({ ...scope, tab: "completed" });
    const removed = await listProductStudioProjects({ ...scope, listing: "removed" });
    const inScope = table.rows.filter(
      (r) =>
        !("batchId" in scope) ||
        r.batchId === scope.batchId ||
        ("includeIds" in scope && scope.includeIds.includes(r.id)),
    );

    expect(open).toHaveLength(counts.open);
    expect(completed).toHaveLength(counts.completed);
    expect(removed).toHaveLength(counts.removed);
    expect(ids([...open, ...completed])).toEqual(ids(inScope));
    expect(open.filter((r) => completed.some((c) => c.id === r.id))).toEqual([]);
    expect(removed.every((r) => completed.some((c) => c.id === r.id))).toBe(true);
    expect(open.some((r) => (r as unknown as Row).product?.deletedAt)).toBe(false);

    for (const key of PROJECT_STATUS_FILTER_KEYS) {
      const pill = await listProductStudioProjects({ ...scope, status: key, tab: "completed" });
      expect(pill).toHaveLength(counts[key]);
      expect(pill.some((r) => (r as unknown as Row).product?.deletedAt)).toBe(false);
    }
  });
});
