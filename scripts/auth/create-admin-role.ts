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
 *
 * Production is detected as NODE_ENV or DEPLOY_ENV "production", or RENDER
 * set. A role named "Admin" that already exists with other grants or members
 * is reported and not changed unless --take-over-existing-role is given.
 */
import { PrismaClient } from "@prisma/client";

import { ROLE_PERMISSIONS } from "../../prisma/seed/auth";

export const ADMIN_ROLE_NAME = "Admin";
export const ADMIN_ROLE_DESCRIPTION =
  "Product Manager rights plus Product Studio publishing, making new products visible, and unattended runs.";

/** The permissions the Admin role is given: the seed's, nothing else. */
export function adminRoleWanted(): readonly string[] {
  return ROLE_PERMISSIONS[ADMIN_ROLE_NAME];
}

/** Pure: whether this process is running against production (as scripts/ai/set-live-voice.ts). */
export function isProductionEnvironment(env: Record<string, string | undefined>): boolean {
  return (
    (env.NODE_ENV ?? "").toLowerCase() === "production" ||
    (env.DEPLOY_ENV ?? "").toLowerCase() === "production" ||
    Boolean(env.RENDER)
  );
}

export type AdminRolePlan = {
  createRole: boolean;
  permissionsToCreate: string[];
  grantsToAdd: string[];
  alreadyGranted: number;
  /** An existing role's grants outside the wanted set: kept, never removed. */
  extraGrants: string[];
  /** People already holding an existing role of that name. */
  members: number;
  /**
   * Why --apply is refused without --take-over-existing-role: a role named
   * Admin made by hand would otherwise gain the store permission, and its
   * members with it, silently. Null when there is nothing to take over.
   */
  takeOverRisk: string | null;
};

/** What would change, from the current state. Pure. */
export function planAdminRole(state: {
  roleExists: boolean;
  existingPermissionKeys: readonly string[];
  grantedKeys: readonly string[];
  wanted: readonly string[];
  members?: number;
}): AdminRolePlan {
  const existing = new Set(state.existingPermissionKeys);
  const granted = new Set(state.grantedKeys);
  const wanted = [...new Set(state.wanted)];
  const wantedSet = new Set(wanted);
  const extraGrants = state.roleExists ? [...granted].filter((key) => !wantedSet.has(key)) : [];
  const members = state.roleExists ? (state.members ?? 0) : 0;
  const grantsToAdd = wanted.filter((key) => !granted.has(key));
  const risks: string[] = [];
  if (state.roleExists && extraGrants.length > 0) {
    risks.push(`it already holds ${extraGrants.length} permission(s) outside the Admin set`);
  }
  if (state.roleExists && members > 0 && grantsToAdd.length > 0) {
    risks.push(`${members} person(s) already hold it and would gain the new grants at once`);
  }
  return {
    createRole: !state.roleExists,
    permissionsToCreate: wanted.filter((key) => !existing.has(key)),
    grantsToAdd,
    alreadyGranted: wanted.filter((key) => granted.has(key)).length,
    extraGrants,
    members,
    takeOverRisk: risks.length > 0 ? `A role named "Admin" exists and ${risks.join("; ")}.` : null,
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const production = isProductionEnvironment(process.env);
  if (apply && production && !process.argv.includes("--i-understand-this-writes-to-production")) {
    console.error(
      "Refusing: DEPLOY_ENV=production needs --i-understand-this-writes-to-production with --apply.",
    );
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  try {
    const wanted = adminRoleWanted();
    const [role, permissions] = await Promise.all([
      prisma.role.findUnique({
        where: { name: ADMIN_ROLE_NAME },
        select: {
          id: true,
          isSystemRole: true,
          _count: { select: { userRoles: true } },
          rolePermissions: { select: { permission: { select: { key: true } } } },
        },
      }),
      prisma.permission.findMany({ where: { key: { in: [...wanted] } }, select: { key: true } }),
    ]);
    const plan = planAdminRole({
      roleExists: role != null,
      existingPermissionKeys: permissions.map((p) => p.key),
      grantedKeys: role?.rolePermissions.map((rp) => rp.permission.key) ?? [],
      wanted,
      members: role?._count.userRoles ?? 0,
    });

    const verb = apply ? "APPLYING" : "DRY RUN, would";
    console.log(`Admin role ${apply ? "APPLY" : "DRY RUN (no writes)"}`);
    console.log(
      `Role "${ADMIN_ROLE_NAME}": ${
        plan.createRole
          ? `${verb} create`
          : `exists (system role: ${String(role?.isSystemRole)}, members: ${plan.members})`
      }`,
    );
    for (const key of plan.extraGrants) console.log(`    = already holds ${key} (kept)`);
    if (plan.takeOverRisk) console.log(`WARNING: ${plan.takeOverRisk}`);
    console.log(`Permission rows: ${verb} create ${plan.permissionsToCreate.length}`);
    for (const key of plan.permissionsToCreate) console.log(`    + ${key}`);
    console.log(`Grants: ${verb} add ${plan.grantsToAdd.length} (${plan.alreadyGranted} held)`);
    for (const key of plan.grantsToAdd) console.log(`    + ${ADMIN_ROLE_NAME} -> ${key}`);
    if (!apply) {
      console.log("Nothing written. Re-run with --apply to write.");
      return;
    }
    if (plan.takeOverRisk && !process.argv.includes("--take-over-existing-role")) {
      console.error(
        "Refusing: " + plan.takeOverRisk + " Re-run with --take-over-existing-role to proceed.",
      );
      process.exitCode = 1;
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
