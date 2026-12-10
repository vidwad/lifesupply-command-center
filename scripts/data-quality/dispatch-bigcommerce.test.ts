/**
 * Safety tests for the dispatch script: argument handling, the production
 * guard, and that its only writes are the two dispatch functions the Admin
 * API routes use and one audit row.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { isProductionEnvironment, parseArgs, PRODUCTION_ACK } from "./dispatch-bigcommerce";

const source = readFileSync(join(__dirname, "dispatch-bigcommerce.ts"), "utf8").replace(
  /\r\n/g,
  "\n",
);
const code = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("parseArgs", () => {
  it("reads a sync and a reconciliation", () => {
    expect(
      parseArgs([
        "--actor-email",
        "o@x.com",
        "--sync",
        "customers",
        "--mode",
        "full",
        "--apply",
        PRODUCTION_ACK,
      ]),
    ).toEqual({
      actorEmail: "o@x.com",
      sync: "customers",
      mode: "full",
      reconcileMonth: null,
      apply: true,
      acknowledged: true,
    });
    expect(parseArgs(["--actor-email", "o@x.com", "--reconcile-month", "2026-09"])).toMatchObject({
      sync: null,
      mode: null,
      reconcileMonth: "2026-09",
      apply: false,
    });
  });

  it("refuses ambiguous, incomplete or unknown input", () => {
    expect(parseArgs(["--sync", "customers", "--mode", "full"])).toMatchObject({
      error: /actor-email/,
    });
    expect(parseArgs(["--actor-email", "o@x.com"])).toMatchObject({ error: /exactly one/ });
    expect(
      parseArgs([
        "--actor-email",
        "o@x.com",
        "--sync",
        "customers",
        "--mode",
        "full",
        "--reconcile-month",
        "2026-09",
      ]),
    ).toMatchObject({ error: /exactly one/ });
    expect(parseArgs(["--actor-email", "o@x.com", "--sync", "customers"])).toMatchObject({
      error: /--mode/,
    });
    expect(
      parseArgs(["--actor-email", "o@x.com", "--sync", "invoices", "--mode", "full"]),
    ).toMatchObject({
      error: /customers, orders or products/,
    });
    expect(
      parseArgs(["--actor-email", "o@x.com", "--sync", "orders", "--mode", "weekly"]),
    ).toMatchObject({
      error: /full or incremental/,
    });
    expect(
      parseArgs(["--actor-email", "o@x.com", "--reconcile-month", "2026-09", "--mode", "full"]),
    ).toMatchObject({
      error: /--mode only goes with --sync/,
    });
    expect(parseArgs(["--actor-email", "o@x.com", "--force"])).toMatchObject({
      error: /Unknown argument/,
    });
  });
});

describe("isProductionEnvironment", () => {
  it("recognises Render, NODE_ENV and DEPLOY_ENV", () => {
    expect(isProductionEnvironment({})).toBe(false);
    expect(isProductionEnvironment({ RENDER: "true" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnvironment({ DEPLOY_ENV: "Production" })).toBe(true);
  });
});

describe("write surface", () => {
  it("dry-runs by default, needs the acknowledgement in production, and refuses a running duplicate", () => {
    expect(code).toContain("if (!parsed.apply) {");
    expect(code).toContain("isProductionEnvironment(process.env) && !parsed.acknowledged");
    expect(code).toContain("if (blocked) {");
  });

  it("writes only through the dispatch functions and the audit helper, and imports nothing else", () => {
    expect(code).toContain("dispatchBigCommerceSync({");
    expect(code).toContain("dispatchBigCommerceReconciliation({");
    expect(code).toContain("writeAudit({");
    expect(code).not.toMatch(
      /prisma\.\w+\.(update|updateMany|delete|deleteMany|create|createMany|upsert)\(/,
    );
    expect(code).not.toMatch(/\$executeRaw|\$queryRaw|fetch\(/);
    const imports = [...code.matchAll(/^import [\s\S]*? from "(.+)";$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual([
      "../../src/lib/permissions",
      "../../src/server/audit",
      "../../src/server/db/client",
      "../../src/server/services/sync/bigcommerce-dispatch",
      "../../src/server/services/sync/reconciliation-request",
    ]);
  });

  it("requires an active actor holding the integrations permission", () => {
    expect(code).toContain("PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS");
    expect(code).toContain(`user.status !== "active"`);
  });
});
