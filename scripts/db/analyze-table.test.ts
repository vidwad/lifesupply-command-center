import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ANALYZABLE_TABLES,
  PRODUCTION_ACK,
  analyzeStatement,
  analyzeTookEffect,
  formatState,
  isProductionEnvironment,
  parseArgs,
  type AnalyzableTable,
} from "./analyze-table";

describe("db:analyze", () => {
  it("is a dry run unless --apply is given, and needs a listed table", () => {
    expect(parseArgs(["--table", "orders"])).toEqual({
      table: "orders",
      apply: false,
      acknowledged: false,
    });
    expect(parseArgs(["--table", "orders", "--apply", PRODUCTION_ACK])).toEqual({
      table: "orders",
      apply: true,
      acknowledged: true,
    });
    expect(parseArgs([])).toEqual({ error: expect.stringContaining("--table is required") });
    expect(parseArgs(["--table"])).toEqual({ error: "--table needs a value." });
    expect(parseArgs(["--table", "users"])).toEqual({
      error: expect.stringContaining("must be one of"),
    });
    expect(parseArgs(["--table", 'orders"; DROP TABLE orders; --'])).toEqual({
      error: expect.stringContaining("must be one of"),
    });
    expect(parseArgs(["--table", "orders", "--vacuum"])).toEqual({
      error: "Unknown argument: --vacuum",
    });
  });

  it("builds only ANALYZE on a listed table, never anything a caller typed", () => {
    for (const table of ANALYZABLE_TABLES)
      expect(analyzeStatement(table)).toBe(`ANALYZE "${table}"`);
    expect(() => analyzeStatement("users" as AnalyzableTable)).toThrow("Not an analysable table");
    expect(() => analyzeStatement('orders"; DELETE FROM orders; --' as AnalyzableTable)).toThrow();
  });

  it("recognises a production environment", () => {
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnvironment({ RENDER: "true" })).toBe(true);
    expect(isProductionEnvironment({ DEPLOY_ENV: "Production" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "development" })).toBe(false);
  });

  it("prints times and counts only", () => {
    expect(formatState("Before", "orders", null)).toBe("Before: no statistics row for orders.");
    const line = formatState("After", "orders", {
      last_analyze: new Date("2026-12-12T03:00:00.000Z"),
      last_autoanalyze: null,
      n_mod_since_analyze: 0n,
      n_live_tup: 97627n,
      columns_with_stats: 31n,
    });
    expect(line).toBe(
      "After: orders last analysed 2026-12-12T03:00:00.000Z (automatic never); 0 row changes since; about 97627 live rows; 31 columns with statistics.",
    );
  });

  it("counts a run only when the database's own last-analysed time moved forward", () => {
    const at = (iso: string) => ({ last_analyze: new Date(iso) });
    // Never analysed before, analysed now.
    expect(analyzeTookEffect({ last_analyze: null }, at("2026-12-12T03:30:00Z"))).toBe(true);
    expect(analyzeTookEffect(null, at("2026-12-12T03:30:00Z"))).toBe(true);
    // Analysed before, and again now.
    expect(analyzeTookEffect(at("2026-12-12T03:00:00Z"), at("2026-12-12T03:30:00Z"))).toBe(true);
    // The statement returned but the database skipped the table.
    expect(analyzeTookEffect({ last_analyze: null }, { last_analyze: null })).toBe(false);
    expect(analyzeTookEffect(at("2026-12-12T03:00:00Z"), at("2026-12-12T03:00:00Z"))).toBe(false);
    expect(analyzeTookEffect(at("2026-12-12T03:00:00Z"), null)).toBe(false);
  });

  it("sends nothing but the statistics read and ANALYZE", () => {
    const source = readFileSync(join(__dirname, "analyze-table.ts"), "utf8").replace(
      /\/\*[\s\S]*?\*\/|\/\/.*$/gm,
      "",
    );
    expect(source.match(/\$executeRawUnsafe\(/g)).toHaveLength(1);
    expect(source).toContain("$executeRawUnsafe(analyzeStatement(parsed.table))");
    expect(source).not.toMatch(/\$queryRawUnsafe|\$executeRaw`/);
    expect(source).not.toMatch(
      /\b(VACUUM|DELETE|UPDATE|INSERT|DROP|TRUNCATE|ALTER|REINDEX)\b(?! \w+ since)/i,
    );
    // The apply path reports success only after the effect is confirmed.
    expect(source.indexOf("analyzeTookEffect(before, after)")).toBeLessThan(
      source.indexOf("`Analysed ${parsed.table}"),
    );
    expect(source).not.toMatch(/prisma\.\w+\.(create|update|delete|upsert)/);
  });
});
