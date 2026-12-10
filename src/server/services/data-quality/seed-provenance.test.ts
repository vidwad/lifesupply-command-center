import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.hoisted(() => vi.fn());
const groupBy = vi.hoisted(() => vi.fn());
vi.mock("@/server/db/client", () => ({
  prisma: {
    integrationConnection: { findMany },
    integrationSyncLog: { groupBy },
  },
}));

import { loadSourceProvenance, unknownSourceProvenance } from "./seed-provenance";

type Conn = {
  id: string;
  integrationType: "quickbooks" | "ga4";
  status: "configured" | "not_configured" | "error" | "disabled";
  storeId: string | null;
};

const at = (iso: string) => new Date(iso);

function given(connections: Conn[], firstSyncs: Record<string, string> = {}) {
  findMany.mockResolvedValue(connections);
  groupBy.mockResolvedValue(
    Object.entries(firstSyncs).map(([integrationConnectionId, startedAt]) => ({
      integrationConnectionId,
      _min: { startedAt: at(startedAt) },
    })),
  );
}

beforeEach(() => {
  findMany.mockReset();
  groupBy.mockReset();
});

describe("loadSourceProvenance", () => {
  it("counts only a configured connection as connected", async () => {
    given([
      { id: "q1", integrationType: "quickbooks", status: "configured", storeId: null },
      { id: "g1", integrationType: "ga4", status: "not_configured", storeId: "s1" },
    ]);
    const p = await loadSourceProvenance();
    expect(p.quickbooksConnected).toBe(true);
    expect(p.ga4Connected).toBe(false);
  });

  it("says nothing about a source whose connections are in error or disabled", async () => {
    given([
      { id: "q1", integrationType: "quickbooks", status: "error", storeId: null },
      { id: "g1", integrationType: "ga4", status: "disabled", storeId: "s1" },
    ]);
    const p = await loadSourceProvenance();
    expect(p.quickbooksConnected).toBeNull();
    expect(p.ga4Connected).toBeNull();
  });

  it("treats no connection at all as not configured, and skips the sync-log read", async () => {
    given([]);
    const p = await loadSourceProvenance();
    expect(p).toEqual({
      quickbooksConnected: false,
      ga4Connected: false,
      firstGa4SyncByStore: new Map(),
    });
    expect(groupBy).not.toHaveBeenCalled();
  });

  it("keeps the earliest start across several GA4 connections for one store", async () => {
    given(
      [
        { id: "g1", integrationType: "ga4", status: "configured", storeId: "s1" },
        { id: "g2", integrationType: "ga4", status: "configured", storeId: "s1" },
        { id: "g3", integrationType: "ga4", status: "configured", storeId: "s2" },
      ],
      {
        g1: "2026-12-05T10:00:00Z",
        g2: "2026-12-01T08:00:00Z",
        g3: "2026-12-07T09:00:00Z",
      },
    );
    const p = await loadSourceProvenance();
    expect(p.firstGa4SyncByStore).toEqual(
      new Map([
        ["s1", at("2026-12-01T08:00:00Z")],
        ["s2", at("2026-12-07T09:00:00Z")],
      ]),
    );
    // Only the GA4 connections' logs are read.
    expect(groupBy).toHaveBeenCalledWith(
      expect.objectContaining({
        where: { integrationConnectionId: { in: ["g1", "g2", "g3"] } },
      }),
    );
  });

  it("skips a GA4 connection with no store", async () => {
    given(
      [
        { id: "g1", integrationType: "ga4", status: "configured", storeId: null },
        { id: "g2", integrationType: "ga4", status: "configured", storeId: "s2" },
      ],
      { g1: "2026-12-01T08:00:00Z", g2: "2026-12-02T08:00:00Z" },
    );
    const p = await loadSourceProvenance();
    expect([...p.firstGa4SyncByStore.keys()]).toEqual(["s2"]);
  });

  it("falls back to labelling everything and saying nothing about connections", () => {
    expect(unknownSourceProvenance()).toEqual({
      quickbooksConnected: null,
      ga4Connected: null,
      firstGa4SyncByStore: new Map(),
    });
  });
});

describe("a rejected lookup does not stop either page", () => {
  const root = join(__dirname, "..", "..", "..", "..");
  const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

  it("the dashboard catches it and drops only the connection sentence", () => {
    const src = read("src/server/services/dashboard/index.ts");
    expect(src).toMatch(
      /await getSourceProvenance\(\)\.catch\(\(err: unknown\) => \{[\s\S]*?return null;/,
    );
  });

  it("analytics catches it and labels every row", () => {
    const src = read("src/server/services/analytics/index.ts");
    expect(src).toMatch(
      /await getSourceProvenance\(\)\.catch\(\(err: unknown\) => \{[\s\S]*?return unknownSourceProvenance\(\);/,
    );
  });
});
