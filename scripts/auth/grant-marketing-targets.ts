/**
 * Adds the `marketing.manage_targets` permission and grants it to the Super
 * Admin and Admin roles (owner instruction, January 1, 2027; docs/49 §5a D-9
 * and §12). Safe to run against production.
 *
 * WRITE SURFACE, asserted by canary:
 *   1. Creates the `marketing.manage_targets` permission row if missing.
 *   2. Grants it to the "Super Admin" role and the "Admin" role, each only if
 *      that role exists and does not hold it yet.
 * It creates no role, assigns no role to anyone, removes no grant, and
 * touches no other permission, flag, credential, product or store.
 *
 *   pnpm auth:grant-marketing-targets              # dry run, writes nothing
 *   pnpm auth:grant-marketing-targets --apply      # writes (non-production)
 *   pnpm auth:grant-marketing-targets --apply --i-understand-this-writes-to-production
 */
import { PrismaClient } from "@prisma/client";

import { PERMISSIONS } from "../../src/lib/permissions";
import { isProductionEnvironment } from "./create-admin-role";

export const TARGETS_PERMISSION = PERMISSIONS.MARKETING_MANAGE_TARGETS;
export const TARGETS_ROLES = ["Super Admin", "Admin"] as const;

export type TargetsGrantPlan = {
  createPermission: boolean;
  grantTo: string[];
  alreadyHeldBy: string[];
  missingRoles: string[];
};

/** What would change, from the current state. Pure. */
export function planTargetsGrant(state: {
  permissionExists: boolean;
  roles: readonly { name: string; holds: boolean }[];
}): TargetsGrantPlan {
  const byName = new Map(state.roles.map((role) => [role.name, role]));
  return {
    createPermission: !state.permissionExists,
    grantTo: TARGETS_ROLES.filter((name) => byName.has(name) && !byName.get(name)!.holds),
    alreadyHeldBy: TARGETS_ROLES.filter((name) => byName.get(name)?.holds),
    missingRoles: TARGETS_ROLES.filter((name) => !byName.has(name)),
  };
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const production = isProductionEnvironment(process.env);
  if (apply && production && !process.argv.includes("--i-understand-this-writes-to-production")) {
    console.error(
      "Refusing: in production, --apply needs --i-understand-this-writes-to-production.",
    );
    process.exitCode = 1;
    return;
  }
  const prisma = new PrismaClient();
  try {
    const [permission, roles] = await Promise.all([
      prisma.permission.findUnique({ where: { key: TARGETS_PERMISSION }, select: { id: true } }),
      prisma.role.findMany({
        where: { name: { in: [...TARGETS_ROLES] } },
        select: {
          id: true,
          name: true,
          rolePermissions: {
            where: { permission: { key: TARGETS_PERMISSION } },
            select: { permissionId: true },
          },
        },
      }),
    ]);
    const plan = planTargetsGrant({
      permissionExists: permission != null,
      roles: roles.map((role) => ({ name: role.name, holds: role.rolePermissions.length > 0 })),
    });
    const verb = apply ? "APPLYING" : "DRY RUN, would";
    console.log(`Marketing targets permission ${apply ? "APPLY" : "DRY RUN (no writes)"}`);
    console.log(
      `Permission ${TARGETS_PERMISSION}: ${plan.createPermission ? `${verb} create` : "exists"}`,
    );
    for (const name of plan.grantTo) console.log(`    + ${verb} grant to ${name}`);
    for (const name of plan.alreadyHeldBy) console.log(`    = ${name} already holds it`);
    for (const name of plan.missingRoles)
      console.log(`    ! role ${name} does not exist (skipped)`);
    if (!apply) {
      console.log("Nothing written. Re-run with --apply to write.");
      return;
    }
    await prisma.$transaction(async (tx) => {
      const row = await tx.permission.upsert({
        where: { key: TARGETS_PERMISSION },
        create: { key: TARGETS_PERMISSION, module: "marketing", action: "manage_targets" },
        update: {},
        select: { id: true },
      });
      const roleIds = roles.filter((role) => plan.grantTo.includes(role.name)).map((r) => r.id);
      await tx.rolePermission.createMany({
        data: roleIds.map((roleId) => ({ roleId, permissionId: row.id })),
        skipDuplicates: true,
      });
    });
    console.log("Done.");
  } finally {
    await prisma.$disconnect();
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/auth/grant-marketing-targets.ts")) {
  main().catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  });
}
