import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { parseArgs } from "./survey-unreturned-orders";

describe("parseArgs", () => {
  it("defaults to every store with the store read", () => {
    expect(parseArgs([])).toEqual({ storeId: null, storeRead: true, limit: null });
  });
  it("reads the options", () => {
    expect(parseArgs(["--store", "s1", "--no-store-read", "--limit", "5"])).toEqual({
      storeId: "s1",
      storeRead: false,
      limit: 5,
    });
  });
  it("refuses an apply flag and bad values", () => {
    expect(parseArgs(["--apply"])).toHaveProperty("error");
    expect(parseArgs(["--limit", "0"])).toHaveProperty("error");
    expect(parseArgs(["--store"])).toHaveProperty("error");
  });
});

describe("read-only canary", () => {
  it("never writes to the database or the store", () => {
    const files = [
      join(__dirname, "survey-unreturned-orders.ts"),
      join(__dirname, "../../src/server/services/data-quality/unreturned-orders.ts"),
      join(__dirname, "../../src/server/services/data-quality/unreturned-orders-reads.ts"),
    ];
    for (const file of files) {
      const source = readFileSync(file, "utf8");
      expect(source).not.toMatch(
        /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/,
      );
      expect(source).not.toMatch(/\$executeRaw|\$queryRaw|writeAudit/);
      expect(source).not.toMatch(/method:\s*"(POST|PUT|PATCH|DELETE)"/);
      expect(source).not.toMatch(/\$transaction|\[\s*["'`](create|update|upsert|delete)/);
      const imports = [...source.matchAll(/from\s+"([^"]+)"/g)].map((m) => m[1]);
      for (const spec of imports) {
        expect(spec).toMatch(
          /(db\/client|store-credentials|unreturned-orders|unreturned-orders-reads|orders\/sale-rule)$/,
        );
      }
    }
  });
});
