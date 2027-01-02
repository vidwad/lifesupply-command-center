/**
 * The Admin role (owner decision, 2026-12-31) and the script that creates it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PERMISSIONS } from "../../src/lib/permissions";
import { ROLE_PERMISSIONS } from "../../prisma/seed/auth";
import { adminRoleWanted, isProductionEnvironment, planAdminRole } from "./create-admin-role";

const code = () => readFileSync(join(__dirname, "create-admin-role.ts"), "utf8");

describe("the Admin role's permissions", () => {
  it("are the Product Manager's plus the Product Studio store permission and the marketing targets, and nothing else", () => {
    const admin = new Set(ROLE_PERMISSIONS.Admin);
    const manager = new Set(ROLE_PERMISSIONS["Product Manager"]);
    for (const key of manager) expect(admin.has(key), key).toBe(true);
    expect([...admin].filter((key) => !manager.has(key))).toEqual([
      PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE,
      PERMISSIONS.MARKETING_MANAGE_TARGETS,
    ]);
  });

  it("do not reach store prices, users, roles, flags or system settings", () => {
    const admin = new Set<string>(ROLE_PERMISSIONS.Admin);
    for (const key of [
      PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE,
      PERMISSIONS.ADMIN_MANAGE_USERS,
      PERMISSIONS.ADMIN_MANAGE_ROLES,
      PERMISSIONS.ADMIN_MANAGE_SYSTEM_SETTINGS,
      PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS,
      // The targets permission opens its page only; the rest of Marketing stays closed.
      PERMISSIONS.MARKETING_VIEW,
    ]) {
      expect(admin.has(key), key).toBe(false);
    }
  });
});

describe("what the script grants", () => {
  it("is the seed's Admin set and nothing broader", () => {
    expect([...adminRoleWanted()]).toEqual([...ROLE_PERMISSIONS.Admin]);
    expect(adminRoleWanted()).not.toContain(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
    expect(adminRoleWanted()).not.toContain(PERMISSIONS.ADMIN_MANAGE_ROLES);
    expect(adminRoleWanted().length).toBe(ROLE_PERMISSIONS["Product Manager"].length + 2);
    expect(code()).toContain("const wanted = adminRoleWanted();");
  });

  it("treats Render, NODE_ENV or DEPLOY_ENV production as production", () => {
    expect(isProductionEnvironment({})).toBe(false);
    expect(isProductionEnvironment({ NODE_ENV: "development" })).toBe(false);
    expect(isProductionEnvironment({ RENDER: "true" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnvironment({ DEPLOY_ENV: "Production" })).toBe(true);
    expect(code()).toContain("const production = isProductionEnvironment(process.env);");
  });
});

describe("planAdminRole", () => {
  it("flags an existing Admin role with other grants, or members who would gain the new grants", () => {
    const extra = planAdminRole({
      roleExists: true,
      existingPermissionKeys: ["a.view"],
      grantedKeys: ["a.view", "z.extra"],
      wanted: ["a.view"],
    });
    expect(extra.extraGrants).toEqual(["z.extra"]);
    expect(extra.takeOverRisk).toMatch(/outside the Admin set/);
    const members = planAdminRole({
      roleExists: true,
      existingPermissionKeys: ["a.view", "b.publish"],
      grantedKeys: ["a.view"],
      wanted: ["a.view", "b.publish"],
      members: 3,
    });
    expect(members.takeOverRisk).toMatch(/3 person\(s\) already hold it/);
    // A fresh role, or one already exactly right, has nothing to take over.
    expect(
      planAdminRole({
        roleExists: false,
        existingPermissionKeys: [],
        grantedKeys: [],
        wanted: ["a.view"],
      }).takeOverRisk,
    ).toBeNull();
    expect(
      planAdminRole({
        roleExists: true,
        existingPermissionKeys: ["a.view"],
        grantedKeys: ["a.view"],
        wanted: ["a.view"],
        members: 2,
      }).takeOverRisk,
    ).toBeNull();
    expect(code()).toContain('!process.argv.includes("--take-over-existing-role")');
  });

  it("creates the role, any missing permission rows and the missing grants", () => {
    expect(
      planAdminRole({
        roleExists: false,
        existingPermissionKeys: ["a.view"],
        grantedKeys: [],
        wanted: ["a.view", "b.update", "b.update"],
      }),
    ).toMatchObject({
      createRole: true,
      permissionsToCreate: ["b.update"],
      grantsToAdd: ["a.view", "b.update"],
      alreadyGranted: 0,
      takeOverRisk: null,
    });
  });

  it("changes nothing when the role already holds everything", () => {
    expect(
      planAdminRole({
        roleExists: true,
        existingPermissionKeys: ["a.view"],
        grantedKeys: ["a.view", "z.extra"],
        wanted: ["a.view"],
      }),
    ).toMatchObject({
      createRole: false,
      permissionsToCreate: [],
      grantsToAdd: [],
      alreadyGranted: 1,
    });
  });
});

describe("the script's write surface", () => {
  it("writes only the role, permission rows and grants: no user, no other role, no removal", () => {
    const source = code();
    expect(source).toContain('import { ROLE_PERMISSIONS } from "../../prisma/seed/auth"');
    const writes = source.match(
      /\.(upsert|create|createMany|update|updateMany|delete|deleteMany)\(/g,
    );
    expect(writes).toEqual([".upsert(", ".upsert(", ".createMany("]);
    expect(source).toContain("tx.role.upsert({");
    expect(source).toContain("tx.permission.upsert({");
    expect(source).toContain("tx.rolePermission.createMany({");
    // It counts the role's members, but never writes a user's roles.
    expect(source).not.toMatch(/\.userRole\.|featureFlag|\$executeRaw|\$queryRaw/);
    // An existing Admin role keeps its description.
    expect(source).toMatch(/update: \{\},\s*select: \{ id: true \}/);
  });

  it("is a dry run unless told to apply, and production needs the second flag", () => {
    const source = code();
    expect(source).toContain('const apply = process.argv.includes("--apply");');
    expect(source).toContain("--i-understand-this-writes-to-production");
    expect(source.indexOf("if (!apply) {")).toBeLessThan(source.indexOf("prisma.$transaction("));
  });
});
