/**
 * WP-06 of the RPT-01 contract: filing the pack creates a `generated`
 * report row with a plain month period and no FinancialPeriod, writes one
 * audit row naming the actor, and sends nothing anywhere.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const reportCreate = vi.fn();
const connectionFindFirst = vi.fn();
const writeAudit = vi.fn();
const getCommercialPack = vi.fn();

vi.mock("next/cache", () => ({ revalidatePath: vi.fn() }));
vi.mock("@/server/audit", () => ({ writeAudit: (...a: unknown[]) => writeAudit(...a) }));
vi.mock("@/server/db/client", () => ({
  prisma: {
    report: { create: (...a: unknown[]) => reportCreate(...a) },
    integrationConnection: { findFirst: (...a: unknown[]) => connectionFindFirst(...a) },
  },
}));
vi.mock("./index", () => ({ getCommercialPack: (...a: unknown[]) => getCommercialPack(...a) }));

import { generateCommercialPackReport } from "../index";

const pack = {
  generatedAt: "2026-12-10T03:00:00.000Z",
  period: {
    month: "2026-10",
    label: "October 2026",
    timezone: "UTC",
    rangeStart: "2026-10-01T00:00:00.000Z",
    rangeEnd: "2026-11-01T00:00:00.000Z",
    currency: "CAD",
  },
  stores: [
    {
      storeId: "ls",
      storeName: "LifeSupply.ca",
      period: { currency: "CAD" },
      sales: { orders: { value: 10 }, grossSales: { value: 1300 }, netSales: { value: 1285 } },
      excluded: {
        fullyRefunded: { count: { value: 1 } },
        cancelledOrDeclined: { count: { value: 1 } },
      },
      coverage: { customerLinkRate: 0.4 },
    },
  ],
  consolidated: { currency: "mixed" },
  decisions: [{ id: "DAT-POL-5", question: "tz", status: "open" }],
};

describe("generateCommercialPackReport", () => {
  beforeEach(() => {
    reportCreate.mockReset().mockImplementation(async ({ data }) => ({ id: "rep-1", ...data }));
    connectionFindFirst.mockReset().mockResolvedValue(null);
    writeAudit.mockReset().mockResolvedValue(undefined);
    getCommercialPack.mockReset().mockResolvedValue(pack);
  });

  it("files a generated row with a plain month period, empty source periods and periodClosed null", async () => {
    const report = await generateCommercialPackReport({
      month: "2026-10",
      preparedById: "u1",
      preparedByName: "Analyst",
      note: "  First filing.  ",
    });
    expect(report.id).toBe("rep-1");
    const data = reportCreate.mock.calls[0]![0].data;
    expect(data).toMatchObject({
      reportType: "commercial_pack",
      status: "generated",
      title: "Commercial pack — October 2026 (All stores)",
      preparedById: "u1",
    });
    expect(data.periodStart.toISOString()).toBe("2026-10-01T00:00:00.000Z");
    expect(data.periodEnd.toISOString()).toBe("2026-10-31T00:00:00.000Z");
    expect(data.sourceReferences.sourcePeriods).toEqual([]);
    expect(data.sourceReferences.dataFreshness).toMatchObject({
      periodClosed: null,
      unaudited: true,
    });
    expect(data.metadata).toMatchObject({
      kind: "commercial_pack",
      notes: [{ authorUserId: "u1", authorName: "Analyst", text: "First filing." }],
    });
    expect(data.metadata.pack).toBe(pack);
    expect(data.summary).toContain("LifeSupply.ca: 10 sale orders");
    expect(writeAudit).toHaveBeenCalledTimes(1);
    expect(writeAudit.mock.calls[0]![0]).toMatchObject({
      actorUserId: "u1",
      action: "report.generate",
      entityId: "rep-1",
      afterData: { reportType: "commercial_pack" },
    });
  });

  it("scopes the title to the store and refuses a month with no pack", async () => {
    await generateCommercialPackReport({
      month: "2026-10",
      storeId: "ls",
      preparedById: "u1",
      preparedByName: "Analyst",
    });
    expect(reportCreate.mock.calls[0]![0].data.title).toBe(
      "Commercial pack — October 2026 (LifeSupply.ca)",
    );
    expect(reportCreate.mock.calls[0]![0].data.metadata.notes).toEqual([]);

    getCommercialPack.mockResolvedValueOnce(null);
    await expect(
      generateCommercialPackReport({ month: "2027-05", preparedById: "u1", preparedByName: "A" }),
    ).rejects.toThrow(/No pack for 2027-05/);
    expect(reportCreate).toHaveBeenCalledTimes(1);
  });
});
