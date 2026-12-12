/**
 * Refresh the planner's statistics for one table (December 12, 2026).
 *
 * WHY. A new column has no statistics until its table is analysed. After the
 * `Order.deletedAt` migration (DAT-01q) the planner estimated 484 live
 * orders of 96,922 and chose a nested loop for an orders-to-items join that
 * took 24.7 s on production (docs/44 §5). `ANALYZE` reads a sample of the
 * table and corrects the estimates. It changes no row, takes no lock that
 * blocks reads or writes, and is not a vacuum.
 *
 * Render runs a one-off job's command without a shell, so `echo … | psql`
 * style commands do nothing there. This file is the command instead.
 *
 * SAFETY. Dry run is the default: it prints the table's current statistics
 * state and stops. `--apply` runs `ANALYZE` on the named table, which must
 * be on the short list below; in a production environment it also requires
 * `--i-understand-this-writes-to-production`, as the other scripts do.
 *
 *   pnpm db:analyze --table orders
 *   pnpm db:analyze --table orders --apply --i-understand-this-writes-to-production
 */

// Relative imports (not `@/`) so plain tsx resolves them, as the other scripts.
import { prisma } from "../../src/server/db/client";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";

/** The tables this command may analyse: the large ones the pages read. */
export const ANALYZABLE_TABLES = ["orders", "order_items", "customers", "products"] as const;
export type AnalyzableTable = (typeof ANALYZABLE_TABLES)[number];

export type Options = {
  table: AnalyzableTable;
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. */
export function parseArgs(argv: string[]): Options | { error: string } {
  let table: string | null = null;
  let apply = false;
  let acknowledged = false;
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") apply = true;
    else if (arg === PRODUCTION_ACK) acknowledged = true;
    else if (arg === "--table") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return { error: "--table needs a value." };
      table = value;
      i += 1;
    } else return { error: `Unknown argument: ${arg}` };
  }
  if (!table) return { error: `--table is required: one of ${ANALYZABLE_TABLES.join(", ")}.` };
  if (!(ANALYZABLE_TABLES as readonly string[]).includes(table))
    return { error: `--table must be one of ${ANALYZABLE_TABLES.join(", ")}.` };
  return { table: table as AnalyzableTable, apply, acknowledged };
}

/** Pure: whether this process is running against production. */
export function isProductionEnvironment(env: Record<string, string | undefined>): boolean {
  return (
    (env.NODE_ENV ?? "").toLowerCase() === "production" ||
    (env.DEPLOY_ENV ?? "").toLowerCase() === "production" ||
    Boolean(env.RENDER)
  );
}

/**
 * Pure: the one statement an applied run sends. The name comes only from the
 * list above, so nothing a caller types reaches the statement.
 */
export function analyzeStatement(table: AnalyzableTable): string {
  if (!(ANALYZABLE_TABLES as readonly string[]).includes(table))
    throw new Error(`Not an analysable table: ${String(table)}`);
  return `ANALYZE "${table}"`;
}

type StatsRow = {
  last_analyze: Date | null;
  last_autoanalyze: Date | null;
  n_mod_since_analyze: bigint | number | null;
  n_live_tup: bigint | number | null;
  columns_with_stats: bigint | number | null;
};

async function readState(table: AnalyzableTable) {
  const rows = await prisma.$queryRaw<StatsRow[]>`
    SELECT t.last_analyze, t.last_autoanalyze, t.n_mod_since_analyze, t.n_live_tup,
           (SELECT count(*) FROM pg_stats s WHERE s.tablename = t.relname) AS columns_with_stats
    FROM pg_stat_user_tables t
    WHERE t.relname = ${table}`;
  return rows[0] ?? null;
}

/** Pure: one line describing a table's statistics state; counts and times only. */
export function formatState(label: string, table: string, row: StatsRow | null): string {
  if (!row) return `${label}: no statistics row for ${table}.`;
  const iso = (value: Date | null) => (value ? value.toISOString() : "never");
  return (
    `${label}: ${table} last analysed ${iso(row.last_analyze)} (automatic ${iso(row.last_autoanalyze)}); ` +
    `${Number(row.n_mod_since_analyze ?? 0)} row changes since; about ${Number(row.n_live_tup ?? 0)} live rows; ` +
    `${Number(row.columns_with_stats ?? 0)} columns with statistics.`
  );
}

/**
 * Pure: whether the table's manual-analyse time moved forward. Postgres
 * answers `ANALYZE` with success even when it skipped the table (a role that
 * does not own it gets a warning, not an error), so the statement returning
 * is not evidence. Both times are the database's own, never this machine's.
 */
export function analyzeTookEffect(
  before: Pick<StatsRow, "last_analyze"> | null,
  after: Pick<StatsRow, "last_analyze"> | null,
): boolean {
  if (!after?.last_analyze) return false;
  if (!before?.last_analyze) return true;
  return after.last_analyze.getTime() > before.last_analyze.getTime();
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    process.exitCode = 2;
    return;
  }
  if (parsed.apply && isProductionEnvironment(process.env) && !parsed.acknowledged) {
    console.error(
      `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`,
    );
    process.exitCode = 1;
    return;
  }
  console.log(
    parsed.apply
      ? `APPLY: refreshing planner statistics for ${parsed.table}. No row changes.`
      : `DRY RUN: reading the statistics state of ${parsed.table}; nothing is run.`,
  );
  const before = await readState(parsed.table);
  console.log(formatState("Before", parsed.table, before));
  if (!parsed.apply) {
    console.log("Dry run complete. Re-run with --apply to analyse the table.");
    return;
  }
  const started = Date.now();
  await prisma.$executeRawUnsafe(analyzeStatement(parsed.table));
  const elapsed = Date.now() - started;
  const after = await readState(parsed.table);
  console.log(formatState("After", parsed.table, after));
  if (!analyzeTookEffect(before, after)) {
    console.error(
      `FAILED: the statement returned after ${elapsed} ms but ${parsed.table}'s last-analysed time did not move. ` +
        "The database skipped it (the role may not own the table). Nothing changed.",
    );
    process.exitCode = 1;
    return;
  }
  console.log(`Analysed ${parsed.table} in ${elapsed} ms.`);
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /analyze-table\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
