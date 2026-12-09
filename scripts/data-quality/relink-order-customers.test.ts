/**
 * Safety tests for the relink script. It can be pointed at the production
 * database as a one-off job, so what has to be proved is the shape of what it
 * can touch: the pure argument handling, the production guard, and that its
 * only writes are the one relink module and an audit row.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { isProductionEnvironment, parseArgs, PRODUCTION_ACK } from "./relink-order-customers";

const source = readFileSync(join(__dirname, "relink-order-customers.ts"), "utf8").replace(
  /\r\n/g,
  "\n",
);
const code = source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

describe("parseArgs", () => {
  it("reads the actor, the optional store and the acknowledgements", () => {
    expect(
      parseArgs(["--actor-email", "owner@example.com", "--store", "s1", "--apply", PRODUCTION_ACK]),
    ).toEqual({ actorEmail: "owner@example.com", storeId: "s1", apply: true, acknowledged: true });
    expect(parseArgs(["--actor-email", "o@x.com"])).toMatchObject({
      storeId: null,
      apply: false,
      acknowledged: false,
    });
  });

  it("refuses a missing actor, a missing value and an unknown argument", () => {
    expect(parseArgs([])).toMatchObject({ error: /--actor-email is required/ });
    expect(parseArgs(["--store", "--actor-email", "o@x.com"])).toMatchObject({
      error: /--store needs a value/,
    });
    expect(parseArgs(["--actor-email", "o@x.com", "--force"])).toMatchObject({
      error: /Unknown argument: --force/,
    });
  });
});

describe("isProductionEnvironment", () => {
  it("recognises Render, NODE_ENV and DEPLOY_ENV", () => {
    expect(isProductionEnvironment({})).toBe(false);
    expect(isProductionEnvironment({ NODE_ENV: "development" })).toBe(false);
    expect(isProductionEnvironment({ RENDER: "true" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnvironment({ DEPLOY_ENV: "Production" })).toBe(true);
  });
});

describe("write surface", () => {
  it("defaults to a dry run and needs the acknowledgement in production", () => {
    expect(code).toContain("if (!parsed.apply) {");
    expect(code).toContain("isProductionEnvironment(process.env) && !parsed.acknowledged");
  });

  it("writes only through the relink module and the audit helper", () => {
    expect(code).toContain("relinkOrderCustomers({");
    expect(code).toContain("writeAudit({");
    expect(code).not.toMatch(/prisma\.\w+\.(update|updateMany|delete|deleteMany|create|upsert)\(/);
    expect(code).not.toMatch(/\$executeRaw|\$queryRaw/);
    expect(code).not.toMatch(/fetch\(|bigcommerce\/client|store-credentials/i);
  });

  it("requires an actor who holds the integrations permission", () => {
    expect(code).toContain("PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS");
    expect(code).toContain(`user.status !== "active"`);
  });
});

describe("imports", () => {
  it("imports exactly the permissions, the audit helper, the client and the relink module", () => {
    const imports = [...code.matchAll(/^import .* from "(.+)";$/gm)].map((m) => m[1]).sort();
    expect(imports).toEqual([
      "../../src/lib/permissions",
      "../../src/server/audit",
      "../../src/server/db/client",
      "../../src/server/services/data-quality/relink-order-customers",
    ]);
  });

  it("writes no audit row when nothing was linked", () => {
    expect(code).toContain("if (!result.applied) return;");
  });
});
