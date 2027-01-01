/**
 * Whether a person may change or remove work a Super Admin did (owner
 * decision, December 31, 2026: "Admin should not be able to delete or change
 * any Super Admin settings"; it applies to every role but Super Admin).
 *
 * A Super Admin is a person holding `admin.manage_roles`, which no other
 * seeded role holds (the Admin role does not). Whether someone is a Super
 * Admin is read from their roles now, whatever their account's status; a
 * person who loses the role loses the protection of their work with it.
 *
 * Product Studio adds the rule for marks an unattended run set
 * (product-studio/super-admin-work.ts); Pricing uses this directly for
 * competitors, rules, supplier price updates and pricing runs.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";

export const SUPER_ADMIN_MARKER = PERMISSIONS.ADMIN_MANAGE_ROLES;

export const SUPER_ADMIN_WORK_MESSAGE =
  "A Super Admin set this, so only a Super Admin can change or remove it.";

export function isSuperAdmin(permissions: readonly string[]): boolean {
  return permissions.includes(SUPER_ADMIN_MARKER);
}

export type People = readonly (string | null | undefined)[];

/** Which of these people hold the Super Admin marker through any role. */
export async function superAdminsAmong(userIds: People): Promise<Set<string>> {
  const ids = [...new Set(userIds.filter((id): id is string => Boolean(id)))];
  if (ids.length === 0) return new Set();
  const rows = await prisma.userRole.findMany({
    where: {
      userId: { in: ids },
      role: { rolePermissions: { some: { permission: { key: SUPER_ADMIN_MARKER } } } },
    },
    select: { userId: true },
  });
  return new Set(rows.map((row) => row.userId));
}

/**
 * Whether the actor may change or remove work done by these people. True for
 * a Super Admin, and for anyone when none of them is a Super Admin.
 */
export async function mayChangeWorkOf(
  actorPermissions: readonly string[],
  /** The people, or a function that reads them (only called for a non-Super Admin). */
  owners: People | (() => Promise<People>),
): Promise<boolean> {
  if (isSuperAdmin(actorPermissions)) return true;
  const ids = typeof owners === "function" ? await owners() : owners;
  return (await superAdminsAmong(ids)).size === 0;
}
