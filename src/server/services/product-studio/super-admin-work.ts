/**
 * What a Super Admin set or did in Product Studio cannot be changed or
 * removed by anyone else (owner decision, December 31, 2026: "Admin should
 * not be able to delete or change any Super Admin settings").
 *
 * A Super Admin is a person holding `admin.manage_roles`, which no other
 * seeded role holds (the Admin role does not). Whether someone was a Super
 * Admin is read from their roles now, whatever their account's status, so
 * work done by a Super Admin who later left stays protected.
 *
 * Each guarded action asks `mayChangeWorkOf` with the people whose work it
 * would change: the creator of a run, the person who set an upload mark,
 * chose the main image, published to a listing, linked a listing, or
 * created a project. A Super Admin may change anyone's work; anyone else
 * may change only work no Super Admin did.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";

export const SUPER_ADMIN_MARKER = PERMISSIONS.ADMIN_MANAGE_ROLES;

export function isSuperAdmin(permissions: readonly string[]): boolean {
  return permissions.includes(SUPER_ADMIN_MARKER);
}

/** Which of these people hold the Super Admin marker through any role. */
export async function superAdminsAmong(
  userIds: readonly (string | null | undefined)[],
): Promise<Set<string>> {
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
  owners:
    | readonly (string | null | undefined)[]
    | (() => Promise<readonly (string | null | undefined)[]>),
): Promise<boolean> {
  if (isSuperAdmin(actorPermissions)) return true;
  const ids = typeof owners === "function" ? await owners() : owners;
  return (await superAdminsAmong(ids)).size === 0;
}

/** The person who last chose (or cleared) a project's main image, from the audit log. */
export async function mainImageChosenBy(projectId: string): Promise<string | null> {
  const row = await prisma.auditLog.findFirst({
    where: {
      entityType: "ProductStudioProject",
      entityId: projectId,
      action: { in: ["product_studio.main_image_set", "product_studio.main_image_cleared"] },
    },
    orderBy: { createdAt: "desc" },
    select: { actorUserId: true },
  });
  return row?.actorUserId ?? null;
}

export const SUPER_ADMIN_WORK_MESSAGE =
  "A Super Admin set this, so only a Super Admin can change or remove it.";
