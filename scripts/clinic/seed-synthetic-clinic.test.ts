/**
 * The synthetic clinic seed writes only to a local database, or to a staging
 * host named on purpose, and never to production (CLN-01 D-7).
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("../../src/server/db/client", () => ({ prisma: {} }));

import { refusal, type Environment } from "./seed-synthetic-clinic";

const env = (over: Partial<Environment>): Environment => ({
  databaseUrl: "postgresql://u:p@localhost:5432/lifesupply_cc",
  allowedHost: undefined,
  nodeEnv: "development",
  render: undefined,
  deployEnv: undefined,
  ...over,
});

describe("synthetic clinic seed: where it may write", () => {
  it("allows a local database", () => {
    expect(refusal(env({}))).toBeNull();
    expect(refusal(env({ databaseUrl: "postgresql://u:p@127.0.0.1:5432/db" }))).toBeNull();
  });

  it("refuses any other host unless that exact host is named", () => {
    const remote = "postgresql://u:p@db.staging.example:5432/db";
    expect(refusal(env({ databaseUrl: remote }))).toContain("not local");
    expect(refusal(env({ databaseUrl: remote, allowedHost: "staging.example" }))).toContain(
      "not local",
    );
    expect(refusal(env({ databaseUrl: remote, allowedHost: "db.staging.example" }))).toBeNull();
  });

  it("refuses production however the host is named", () => {
    const remote = "postgresql://u:p@db.prod.example:5432/db";
    const named = { databaseUrl: remote, allowedHost: "db.prod.example" };
    expect(refusal(env({ ...named, nodeEnv: "production" }))).toContain("production");
    expect(refusal(env({ ...named, render: "true" }))).toContain("production");
    expect(refusal(env({ ...named, deployEnv: "production" }))).toContain("production");
    // A local address does not excuse a production environment either.
    expect(refusal(env({ nodeEnv: "production" }))).toContain("production");
  });

  it("refuses a hosted database even when it is named and nothing says production", () => {
    for (const host of ["dpg-abc-a.oregon-postgres.render.com", "db.xyz.supabase.co"]) {
      const named = { databaseUrl: `postgresql://u:p@${host}:5432/db`, allowedHost: host };
      expect(refusal(env(named))).toContain("hosted");
    }
  });

  it("never takes over a user who is not a demonstration user", () => {
    const source = readFileSync(join(__dirname, "seed-synthetic-clinic.ts"), "utf8");
    expect(source).toContain("held.role.name === DEMO_ROLE");
    expect(source).toContain("is not a demonstration user");
  });

  it("refuses a missing or unreadable database address", () => {
    expect(refusal(env({ databaseUrl: undefined }))).toContain("DATABASE_URL");
    expect(refusal(env({ databaseUrl: "not a url" }))).toContain("DATABASE_URL");
  });

  it("is a dry run unless --apply is given, and carries no password", () => {
    const source = readFileSync(join(__dirname, "seed-synthetic-clinic.ts"), "utf8");
    expect(source).toContain('const apply = process.argv.includes("--apply");');
    expect(source.indexOf("if (!apply)")).toBeLessThan(source.indexOf("await ensurePermissions()"));
    expect(source).toContain("process.env.CLINIC_DEMO_PASSWORD");
    expect(source).not.toMatch(/password\s*=\s*["'`]/i);
    expect(source).toContain("isSynthetic: true");
  });
});
