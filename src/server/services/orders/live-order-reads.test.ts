/**
 * Every order read honours retirement (DAT-01q, December 11, 2026): a source
 * canary. An order the store no longer has carries `deletedAt` and must
 * leave every list, count and figure, the way a retired product does.
 *
 * What it checks, per non-test file under src/ and scripts/:
 *   - raw SQL: every alias a file gives `orders` in a FROM or JOIN must be
 *     filtered somewhere in that file as `<alias>."deletedAt" IS NULL`;
 *   - Prisma: a file that lists, counts or aggregates orders, order items or
 *     shipments, or includes a relation's `orders`, must name the shared
 *     filter (`LIVE_ORDER_WHERE`, or the sale rule's `SALE_ORDER_WHERE` /
 *     `REVENUE_ORDER_WHERE`, which carry it).
 * Lookups of one order by id (`findUnique`) are not reads in this sense: a
 * retired order's own page, and labels that link to it, still resolve.
 *
 * The check is per file, not per call: a file that filters one query and
 * forgets another passes. It catches the common failure, a new file that
 * reads orders and never thinks about retirement. The allow-list names each
 * file that deliberately reads retired rows, and why.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..", "..");
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
function collectSource(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectSource(full));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}
const rel = (file: string) => file.slice(ROOT.length + 1).replace(/\\/g, "/");

/** Files that read retired orders on purpose. Each needs a reason. */
const ALLOWED: Record<string, string> = {
  "src/server/services/imports/bigcommerce.ts":
    "the CSV import looks an order up by its number to update it; a write's key lookup must see every row",
  "src/server/services/data-quality/backfill-order-channel.ts":
    "fills each row's channel from its own stored payload; a fact about the row, in no figure",
  "src/server/services/operations/resolution-metrics.ts":
    "measures how long people took over service tasks; the work happened whatever the store did later",
  "scripts/perf/measure-services.ts": "times whole-table reads, retired rows included",
  "scripts/perf/seed-volume.ts": "reads back the synthetic orders it created itself",
};

const PRISMA_READ =
  /\.(order|orderItem|orderShipment)\.(findMany|findFirst|findFirstOrThrow|count|aggregate|groupBy)\(|\borders:\s*\{\s*(where|orderBy|select|take|include)\b/;
const SHARED_FILTER = /\b(LIVE_ORDER_WHERE|SALE_ORDER_WHERE|REVENUE_ORDER_WHERE)\b/;
// SQL keywords are upper case in this repository; prose ("from orders synced") is not.
const RAW_ORDERS = /\b(?:FROM|JOIN)\s+"?orders"?\s+(?:AS\s+)?([A-Za-z_]\w*)/g;
const SQL_KEYWORDS = new Set([
  "WHERE",
  "ON",
  "JOIN",
  "LEFT",
  "RIGHT",
  "INNER",
  "CROSS",
  "GROUP",
  "ORDER",
  "LIMIT",
  "OFFSET",
  "USING",
  "WINDOW",
]);

describe("every order read honours retirement (DAT-01q)", () => {
  const files = [...collectSource(join(ROOT, "src")), ...collectSource(join(ROOT, "scripts"))];

  it("filters every raw-SQL alias of orders on deletedAt", () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (ALLOWED[rel(file)]) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      const aliases = new Set(
        [...code.matchAll(RAW_ORDERS)].map((m) =>
          SQL_KEYWORDS.has(m[1]!.toUpperCase()) ? null : m[1]!,
        ),
      );
      for (const alias of aliases) {
        // Unaliased, the column is named bare or by the table.
        const filtered =
          alias === null
            ? /(^|[^."\w])"deletedAt" IS NULL|"?orders"?\."deletedAt" IS NULL/.test(code)
            : code.includes(`${alias}."deletedAt" IS NULL`);
        if (!filtered) offenders.push(`${rel(file)} (alias ${alias ?? "none"})`);
      }
    }
    expect(offenders).toEqual([]);
  });

  it("names the shared live-order filter wherever Prisma lists, counts or aggregates orders", () => {
    const offenders: string[] = [];
    for (const file of files) {
      if (ALLOWED[rel(file)]) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      if (PRISMA_READ.test(code) && !SHARED_FILTER.test(code)) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });

  it("keeps the allow-list honest: every entry exists and still reads orders", () => {
    for (const [file, reason] of Object.entries(ALLOWED)) {
      expect(reason.length).toBeGreaterThan(20);
      const code = stripComments(readFileSync(join(ROOT, file), "utf8"));
      expect(PRISMA_READ.test(code) || /\b(?:FROM|JOIN)\s+"?orders"?\b/.test(code)).toBe(true);
    }
  });

  it("carries retirement into the sale rule itself", () => {
    const rule = stripComments(
      readFileSync(join(ROOT, "src/server/services/orders/sale-rule.ts"), "utf8"),
    );
    expect(rule).toContain("export const LIVE_ORDER_WHERE = { deletedAt: null }");
    expect(rule).toMatch(/SALE_ORDER_WHERE[\s\S]*?\.\.\.LIVE_ORDER_WHERE/);
    expect(rule).toContain("order.deletedAt == null &&");
  });
});
