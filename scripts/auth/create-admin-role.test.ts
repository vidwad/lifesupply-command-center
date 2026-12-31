/**
 * The Admin role (owner decision, 2026-12-31) and the script that creates it.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { PERMISSIONS } from "../../src/lib/permissions";
import { ROLE_PERMISSIONS } from "../../prisma/seed/auth";
import { planAdminRole } from "./create-admin-role";

const code = () => readFileSync(join(__dirname, "create-admin-role.ts"), "utf8");

describe("the Admin role's permissions", () => {
  it("are the Product Manager's plus the Product Studio store permission, and nothing else", () => {
    const admin = new Set(ROLE_PERMISSIONS.Admin);
    const manager = new Set(ROLE_PERMISSIONS["Product Manager"]);
    for (const key of manager) expect(admin.has(key), key).toBe(true);
    expect([...admin].filter((key) => !manager.has(key))).toEqual([
      PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE,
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
    ]) {
      expect(admin.has(key), key).toBe(false);
    }
  });
});

describe("planAdminRole", () => {
  it("creates the role, any missing permission rows and the missing grants", () => {
    expect(
      planAdminRole({
        roleExists: false,
        existingPermissionKeys: ["a.view"],
        grantedKeys: [],
        wanted: ["a.view", "b.update", "b.update"],
      }),
    ).toEqual({
      createRole: true,
      permissionsToCreate: ["b.update"],
      grantsToAdd: ["a.view", "b.update"],
      alreadyGranted: 0,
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
    ).toEqual({ createRole: false, permissionsToCreate: [], grantsToAdd: [], alreadyGranted: 1 });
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
    expect(source).not.toMatch(/userRole|featureFlag|\$executeRaw|\$queryRaw/);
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
