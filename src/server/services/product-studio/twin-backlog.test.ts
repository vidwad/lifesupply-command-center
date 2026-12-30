/**
 * The backlog of Studio work never copied to the other store (2026-12-30).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

const db = vi.hoisted(() => ({ rows: [] as Record<string, unknown>[] }));

vi.mock("@/server/db/client", () => ({
  prisma: { $queryRaw: async () => db.rows },
}));

import { getTwinBacklogStores, listTwinBacklog } from "./twin-backlog";

const row = (over: Record<string, unknown>) => ({
  projectId: "p1",
  title: "BX/100 LABSTIX URINE TEST STRIPS",
  confirmedTitle: null,
  sku: "SIE 2181",
  mainProductId: "m1",
  mainName: "Siemens - SIE 2181 - BX/100 LABSTIX URINE TEST STRIPS",
  twinProductId: "t1",
  twinName: "Siemens - SIE 2181 - BX/100 LABSTIX URINE TEST STRIPS",
  lastPublishedAt: new Date("2026-11-04"),
  storeId: "wm",
  storeName: "WellmartMedical.com",
  ...over,
});

describe("the backlog", () => {
  it("keeps plainly the same product on both stores, once per project and per listing", async () => {
    db.rows = [
      row({}),
      row({ projectId: "p1", twinProductId: "t9" }), // a second twin for the same project
      row({ projectId: "p2", twinProductId: "t1" }), // a second project for the same twin
      row({
        projectId: "p3",
        mainName: "SECA 354 digital baby scale",
        twinName: "SECA 354 digital baby scale",
      }), // project no longer matches its listing
      row({ projectId: "p4", twinProductId: "t4", twinName: "Walker wheel replacement kit" }), // twin is another product
    ];
    const list = await listTwinBacklog("wm");
    expect(list.map((c) => [c.projectId, c.twinProductId])).toEqual([["p1", "t1"]]);
    const stores = await getTwinBacklogStores();
    // Counted as the list counts them.
    expect(stores).toEqual([{ storeId: "wm", storeName: "WellmartMedical.com", count: 1 }]);
    expect(await listTwinBacklog("")).toEqual([]);
  });

  it("reads only, and excludes restores, retired listings, rival projects and other links in its query", () => {
    const source = readFileSync(join(__dirname, "twin-backlog.ts"), "utf8");
    expect(source).not.toMatch(/\.(create|update|upsert|delete|deleteMany|updateMany)\(/);
    expect(source).toContain(`coalesce(l."requestPayload"->>'restore', '') <> 'true'`);
    expect(source).toContain(`m."deletedAt" IS NULL`);
    expect(source).toContain(`t."deletedAt" IS NULL`);
    expect(source).toContain("FROM product_studio_listings k");
    // Not undone since, not already failed or refused for its own reason, one listing of the SKU.
    expect(source).toContain(`pub."lastPublishedAt" > pub."lastRestoredAt"`);
    expect(source).toContain(`f.status = 'failed'`);
    expect(source).toContain("product_studio.twin_publish_refused");
    expect(source).toContain(`t2.sku = t.sku AND t2.id <> t.id`);
  });
});
