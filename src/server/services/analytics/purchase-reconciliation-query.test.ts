import { readFileSync } from "node:fs";
import { join } from "node:path";
import { beforeEach, describe, expect, it, vi } from "vitest";

const { queryRaw } = vi.hoisted(() => ({ queryRaw: vi.fn() }));
vi.mock("@/server/db/client", () => ({ prisma: { $queryRaw: queryRaw } }));

import {
  MAX_TRANSACTION_IDS,
  orderDiscount,
  toStatusId,
  readOrderFacts,
  readPeriodOrders,
} from "./purchase-reconciliation-query";

const period = { start: new Date("2026-10-01T00:00:00Z"), end: new Date("2026-11-01T00:00:00Z") };

describe("readOrderFacts", () => {
  beforeEach(() => queryRaw.mockReset());

  it("returns nothing without a query for an empty list", async () => {
    expect(await readOrderFacts({ storeId: "s", transactionIds: [], ...period })).toEqual([]);
    expect(queryRaw).not.toHaveBeenCalled();
  });

  it("refuses a list past the bound", async () => {
    const ids = Array.from({ length: MAX_TRANSACTION_IDS + 1 }, (_, i) => String(i));
    await expect(readOrderFacts({ storeId: "s", transactionIds: ids, ...period })).rejects.toThrow(
      /exceed/,
    );
  });

  it("scopes by store and source and maps decimals to strings", async () => {
    queryRaw.mockResolvedValue([
      {
        sourceId: "1",
        status: "completed",
        paymentStatus: "paid",
        channelId: 1,
        orderSource: "www",
        currency: "CAD",
        taxTotal: { toString: () => "13" },
        discountTotal: { toString: () => "2.5" },
        couponDiscount: "10",
        statusId: "10",
        itemsSubtotal: null,
        inPeriod: true,
      },
    ]);
    const facts = await readOrderFacts({ storeId: "s1", transactionIds: ["1", "1"], ...period });
    expect(facts[0]).toMatchObject({
      taxTotal: "13",
      itemsSubtotal: null,
      statusId: 10,
      discountTotal: "12.50",
    });
    const sql = queryRaw.mock.calls[0]?.[0] as { sql: string; values: unknown[] };
    expect(sql.sql).toMatch(/"storeId" = \?/);
    expect(sql.sql).toMatch(/"sourceSystem" = \?/);
    expect(sql.values).toContain("s1");
    expect(sql.values).toContainEqual(["1"]);
  });
});

describe("orderDiscount", () => {
  it("adds the coupon to the stored discount", () => {
    expect(orderDiscount("0.00", "8.5")).toBe("8.50");
    expect(orderDiscount("2", null)).toBe("2.00");
    expect(orderDiscount("2", "x")).toBe("2.00");
  });
});

describe("toStatusId", () => {
  it("reads the jsonb text", () => {
    expect(toStatusId("0")).toBe(0);
    expect(toStatusId("11")).toBe(11);
    expect(toStatusId(null)).toBeNull();
    expect(toStatusId("")).toBeNull();
    expect(toStatusId("x")).toBeNull();
  });
});

describe("readPeriodOrders", () => {
  it("bounds the period half-open by store", async () => {
    queryRaw.mockResolvedValue([
      { sourceId: "1", channelId: 1, orderSource: "www", statusId: "0" },
    ]);
    expect(await readPeriodOrders({ storeId: "s1", ...period })).toEqual([
      { sourceId: "1", channelId: 1, orderSource: "www", statusId: 0 },
    ]);
    const sql = queryRaw.mock.calls.at(-1)?.[0] as { sql: string };
    expect(sql.sql).toMatch(/"storeId" = \?\s+AND o\."orderDate" >= \? AND o\."orderDate" < \?/);
  });
});

describe("read-only canary", () => {
  it("issues only SELECTs", () => {
    const source = readFileSync(join(__dirname, "purchase-reconciliation-query.ts"), "utf8");
    expect(source).not.toMatch(/\$executeRaw|\.(create|update|upsert|delete)\w*\(/);
    expect(source).not.toMatch(/\b(INSERT|UPDATE|DELETE)\b/);
  });
});
