/**
 * RPT-01d: the pack reads the newest successful reconciliation report that
 * covers exactly its month, on every request.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/server/db/client", () => ({ prisma: { reconciliationReport: { findFirst } } }));
vi.mock("@/server/services/data-quality/scorecard", () => ({ getDataQualityScorecard: vi.fn() }));

import { latestReconciliationReport } from "./index";

describe("latestReconciliationReport", () => {
  beforeEach(() => findFirst.mockReset().mockResolvedValue(null));

  it("asks for the store's newest ok or discrepancies report for exactly the month", async () => {
    await latestReconciliationReport("store-1", {
      rangeStart: "2026-10-01T00:00:00.000Z",
      rangeEnd: "2026-11-01T00:00:00.000Z",
    });
    expect(findFirst).toHaveBeenCalledTimes(1);
    const args = findFirst.mock.calls[0]![0];
    expect(args.where).toEqual({
      storeId: "store-1",
      rangeStart: new Date("2026-10-01T00:00:00.000Z"),
      rangeEnd: {
        gte: new Date("2026-10-31T23:59:59.000Z"),
        lt: new Date("2026-11-01T00:00:00.000Z"),
      },
      status: { in: ["ok", "discrepancies"] },
    });
    expect(args.orderBy).toEqual({ createdAt: "desc" });
  });
});
