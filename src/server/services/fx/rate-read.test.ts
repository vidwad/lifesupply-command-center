/**
 * The rate reads (owner decision, 2026-12-31): which rate a past calculation
 * used, and that the read module stays read-only.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

const { findFirst } = vi.hoisted(() => ({ findFirst: vi.fn() }));
vi.mock("@/server/db/client", () => ({ prisma: { exchangeRate: { findFirst } } }));

import { getLatestUsdCadRate, getUsdCadRateAsOf } from "./rate-read";

const row = (rateDate: string) => ({
  rate: "1.443400",
  rateDate: new Date(rateDate + "T00:00:00Z"),
  source: "Bank of Canada",
});

beforeEach(() => findFirst.mockReset());

describe("the rate a past calculation used", () => {
  it("asks for the latest rate dated and stored by that moment", async () => {
    findFirst.mockResolvedValue(row("2026-12-31"));
    const at = new Date("2027-01-02T12:00:00Z");
    expect(await getUsdCadRateAsOf(at)).toEqual({
      rate: 1.4434,
      rateDate: "2026-12-31",
      source: "Bank of Canada",
    });
    const where = findFirst.mock.calls[0]![0].where;
    expect(where.rateDate).toEqual({ lte: at });
    expect(where.fetchedAt).toEqual({ lte: at });
  });

  it("is none when no rate was on record, or only one more than a week old", async () => {
    findFirst.mockResolvedValue(null);
    expect(await getUsdCadRateAsOf(new Date("2027-01-02T12:00:00Z"))).toBeNull();
    findFirst.mockResolvedValue(row("2026-12-01"));
    expect(await getUsdCadRateAsOf(new Date("2027-01-02T12:00:00Z"))).toBeNull();
  });

  it("the latest rate is read as stored, whatever its age (pages show its date)", async () => {
    findFirst.mockResolvedValue(row("2026-12-01"));
    expect((await getLatestUsdCadRate())?.rateDate).toBe("2026-12-01");
  });
});

describe("read only", () => {
  it("the read module writes nothing and calls out to nothing", () => {
    const code = readFileSync(join(__dirname, "rate-read.ts"), "utf8");
    expect(code).not.toMatch(/\.(create|createMany|update|upsert|delete)\w*\(/);
    expect(code).not.toMatch(/writeAudit|fetch\(|bank-of-canada/);
  });

  it("the assistant and the recommendation page read rates only through it", () => {
    const root = join(__dirname, "..", "..", "..");
    for (const file of [
      "server/services/ai/assistant/tools.ts",
      "app/(dashboard)/products/pricing/recommendations/[id]/page.tsx",
    ]) {
      const code = readFileSync(join(root, file), "utf8");
      expect(code).toContain("@/server/services/fx/rate-read");
      expect(code).not.toContain("@/server/services/fx/rates");
    }
  });
});
