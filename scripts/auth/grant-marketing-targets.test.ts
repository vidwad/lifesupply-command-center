import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { ROLE_PERMISSIONS } from "../../prisma/seed/auth";
import { planTargetsGrant, TARGETS_PERMISSION, TARGETS_ROLES } from "./grant-marketing-targets";

const code = () =>
  readFileSync(join(__dirname, "grant-marketing-targets.ts"), "utf8").replace(
    /\/\*[\s\S]*?\*\//g,
    "",
  );

describe("the marketing targets grant", () => {
  it("grants one permission to Super Admin and Admin, as the seed does", () => {
    expect(TARGETS_PERMISSION).toBe("marketing.manage_targets");
    expect([...TARGETS_ROLES]).toEqual(["Super Admin", "Admin"]);
    for (const role of TARGETS_ROLES) {
      expect(ROLE_PERMISSIONS[role], role).toContain(TARGETS_PERMISSION);
    }
  });

  it("plans only what is missing and skips roles that do not exist", () => {
    expect(
      planTargetsGrant({
        permissionExists: false,
        roles: [
          { name: "Super Admin", holds: false },
          { name: "Admin", holds: false },
        ],
      }),
    ).toEqual({
      createPermission: true,
      grantTo: ["Super Admin", "Admin"],
      alreadyHeldBy: [],
      missingRoles: [],
    });
    expect(
      planTargetsGrant({ permissionExists: true, roles: [{ name: "Super Admin", holds: true }] }),
    ).toEqual({
      createPermission: false,
      grantTo: [],
      alreadyHeldBy: ["Super Admin"],
      missingRoles: ["Admin"],
    });
  });

  it("writes only the permission row and the two grants, and needs the production phrase", () => {
    const writes = [
      ...code().matchAll(
        /tx\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/g,
      ),
    ].map((m) => `${m[1]}.${m[2]}`);
    expect(writes.sort()).toEqual(["permission.upsert", "rolePermission.createMany"]);
    expect(code()).not.toMatch(/prisma\.\w+\.(create|update|upsert|delete)/);
    expect(code()).not.toMatch(/userRole|featureFlag|\.delete/);
    expect(code()).toContain("--i-understand-this-writes-to-production");
    expect(code()).toContain("skipDuplicates: true");
  });
});
