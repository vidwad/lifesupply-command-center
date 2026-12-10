import { readFileSync } from "node:fs";
import { join } from "node:path";

import type { PrismaClient } from "@prisma/client";
import { describe, expect, it, vi } from "vitest";

import {
  loadIncrementalSince,
  resolveIncrementalSince,
  syncTypesForEntity,
} from "./sync-watermark";

const customersRunLastMonth = new Date("2026-11-09T04:41:12.900Z");

describe("where an incremental sync starts reading", () => {
  it("starts five minutes before the entity's own last successful run, to the second", () => {
    expect(
      resolveIncrementalSince({
        mode: "incremental",
        latestEntityRunStartedAt: customersRunLastMonth,
      }),
    ).toEqual({ sinceIso: "2026-11-09T04:36:12Z", sinceSource: "entity_run" });
  });

  it("walks everything when the entity has no successful run on record", () => {
    expect(
      resolveIncrementalSince({ mode: "incremental", latestEntityRunStartedAt: null }),
    ).toEqual({ sinceIso: undefined, sinceSource: "none" });
  });

  it("never bounds a full run, whatever is on record", () => {
    expect(
      resolveIncrementalSince({ mode: "full", latestEntityRunStartedAt: customersRunLastMonth }),
    ).toEqual({ sinceIso: undefined, sinceSource: "none" });
  });
});

describe("the record a customers incremental consults", () => {
  it("asks only for successful customers runs, newest first", async () => {
    const findFirst = vi.fn().mockResolvedValue({ startedAt: customersRunLastMonth });
    const db = { integrationSyncLog: { findFirst } } as unknown as Pick<
      PrismaClient,
      "integrationSyncLog"
    >;

    const since = await loadIncrementalSince({
      connectionId: "conn_1",
      entity: "customers",
      mode: "incremental",
      db,
    });

    expect(since).toEqual({ sinceIso: "2026-11-09T04:36:12Z", sinceSource: "entity_run" });
    expect(findFirst).toHaveBeenCalledWith(
      expect.objectContaining({
        where: {
          integrationConnectionId: "conn_1",
          syncType: { in: ["customers.full", "customers.incremental"] },
          status: "success",
        },
        orderBy: { startedAt: "desc" },
      }),
    );
  });

  it("does not touch the database for a full run", async () => {
    const findFirst = vi.fn();
    const db = { integrationSyncLog: { findFirst } } as unknown as Pick<
      PrismaClient,
      "integrationSyncLog"
    >;

    await loadIncrementalSince({ connectionId: "conn_1", entity: "orders", mode: "full", db });

    expect(findFirst).not.toHaveBeenCalled();
  });

  it("names both modes of one entity and nothing else", () => {
    expect(syncTypesForEntity("orders")).toEqual(["orders.full", "orders.incremental"]);
  });
});

describe("canary: no sync job reads the shared connection watermark", () => {
  // The defect this module fixes was three jobs each reading
  // IntegrationConnection.lastSuccessfulSyncAt for their window. They may still
  // write it for the Admin display, but none may read it or build sinceIso.
  for (const job of ["sync-customers", "sync-orders", "sync-products"]) {
    it(`${job} derives its window through loadIncrementalSince`, () => {
      const source = readFileSync(
        join(__dirname, "..", "..", "..", "inngest", "functions", "bigcommerce", `${job}.ts`),
        "utf8",
      );
      expect(source).toContain("loadIncrementalSince({");
      expect(source).not.toContain("select: { lastSuccessfulSyncAt: true }");
      expect(source).not.toContain("toISOString()");
    });
  }
});
