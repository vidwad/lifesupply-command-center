/**
 * Creates the "Admin" role and grants it its permissions (owner decision,
 * December 31, 2026). Safe to run against production.
 *
 * The Admin role holds the Product Manager's rights plus the Product Studio
 * store permission (`products.approve_bigcommerce_update`): publishing images
 * and descriptions, copying them to the same product on another store,
 * restoring a listing, making a new supplier product visible, and starting
 * unattended runs. The list is the seed's own (`ROLE_PERMISSIONS.Admin` in
 * prisma/seed/auth.ts), so the script and the seed cannot drift apart.
 *
 * `pnpm db:seed` is not safe for production (it writes synthetic records and
 * a development login), so this does the one thing needed and nothing else.
 *
 * WRITE SURFACE, asserted by canary:
 *   1. Creates the "Admin" role if it does not exist (an existing one keeps
 *      its description).
 *   2. Creates any of its permission rows the database does not have yet.
 *   3. Grants the role each permission it is missing.
 * It assigns the role to no one, changes no other role, removes no grant,
 * and touches no flag, credential, product or store.
 *
 *   pnpm auth:create-admin-role              # dry run, writes nothing
 *   pnpm auth:create-admin-role --apply      # writes (non-production)
 *   pnpm auth:create-admin-role --apply --i-understand-this-writes-to-production
 */
import { PrismaClient } from "@prisma/client";

import { ROLE_PERMISSIONS } from "../../prisma/seed/auth";

export const ADMIN_ROLE_NAME = "Admin";
export const ADMIN_ROLE_DESCRIPTION =
  "Product Manager rights plus Product Studio publishing, making new products visible, and unattended runs.";

export type AdminRolePlan = {
  createRole: boolean;
  permissionsToCreate: string[];
  grantsToAdd: string[];
  alreadyGranted: number;
};

/** What would change, from the current state. Pure. */
export function planAdminRole(state: {
  roleExists: boolean;
  existingPermissionKeys: readonly string[];
  grantedKeys: readonly string[];
  wanted: readonly string[];
}): AdminRolePlan {
  const existing = new Set(state.existingPermissionKeys);
  const granted = new Set(state.grantedKeys);
  const wanted = [...new Set(state.wanted)];
  return {
    createRole: !state.roleExists,
    permissionsToCreate: wanted.filter((key) => !existing.has(key)),
    grantsToAdd: wanted.filter((key) => !granted.has(key)),
    alreadyGranted: wanted.filter((key) => granted.has(key)).length,
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const production = process.env.DEPLOY_ENV === "production";
  if (apply && production && !process.argv.includes("--i-understand-this-writes-to-production")) {
    console.error(
      "Refusing: DEPLOY_ENV=production needs --i-understand-this-writes-to-production with --apply.",
    );
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  try {
    const wanted = ROLE_PERMISSIONS[ADMIN_ROLE_NAME];
    const [role, permissions] = await Promise.all([
      prisma.role.findUnique({
        where: { name: ADMIN_ROLE_NAME },
        select: {
          id: true,
          rolePermissions: { select: { permission: { select: { key: true } } } },
        },
      }),
      prisma.permission.findMany({ where: { key: { in: wanted } }, select: { key: true } }),
    ]);
    const plan = planAdminRole({
      roleExists: role != null,
      existingPermissionKeys: permissions.map((p) => p.key),
      grantedKeys: role?.rolePermissions.map((rp) => rp.permission.key) ?? [],
      wanted,
    });

    const verb = apply ? "APPLYING" : "DRY RUN, would";
    console.log(`Admin role ${apply ? "APPLY" : "DRY RUN (no writes)"}`);
    console.log(`Role "${ADMIN_ROLE_NAME}": ${plan.createRole ? `${verb} create` : "exists"}`);
    console.log(`Permission rows: ${verb} create ${plan.permissionsToCreate.length}`);
    for (const key of plan.permissionsToCreate) console.log(`    + ${key}`);
    console.log(`Grants: ${verb} add ${plan.grantsToAdd.length} (${plan.alreadyGranted} held)`);
    for (const key of plan.grantsToAdd) console.log(`    + ${ADMIN_ROLE_NAME} -> ${key}`);
    if (!apply) {
      console.log("Nothing written. Re-run with --apply to write.");
      return;
    }

    await prisma.$transaction(async (tx) => {
      const ensured = await tx.role.upsert({
        where: { name: ADMIN_ROLE_NAME },
        create: { name: ADMIN_ROLE_NAME, description: ADMIN_ROLE_DESCRIPTION, isSystemRole: true },
        update: {},
        select: { id: true },
      });
      for (const key of plan.permissionsToCreate) {
        const [moduleName, action] = key.split(".");
        await tx.permission.upsert({
          where: { key },
          create: { key, module: moduleName ?? "unknown", action: action ?? "unknown" },
          update: {},
        });
      }
      const rows = await tx.permission.findMany({
        where: { key: { in: plan.grantsToAdd } },
        select: { id: true },
      });
      await tx.rolePermission.createMany({
        data: rows.map((row) => ({ roleId: ensured.id, permissionId: row.id })),
        skipDuplicates: true,
      });
    });
    console.log("Done. Assign the role to people from Admin -> Users.");
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/auth/create-admin-role.ts")) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
