/**
 * What a Super Admin set or did in Product Studio cannot be changed or
 * removed by anyone else (owner decision, December 31, 2026: "Admin should
 * not be able to delete or change any Super Admin settings"; it applies to
 * every role but Super Admin).
 *
 * A Super Admin is a person holding `admin.manage_roles`, which no other
 * seeded role holds (the Admin role does not). Whether someone is a Super
 * Admin is read from their roles now, whatever their account's status; a
 * person who loses the role loses the protection of their work with it.
 *
 * Two questions:
 *
 * - `mayChangeWorkOf(actor, people)`: whether the actor may change work these
 *   people did (a run they started, a listing they published to or linked, a
 *   project they created).
 * - `mayChangeProjectWork(actor, projectId, marks)`: the same for marks on a
 *   project (an upload mark, the description's mark, the main-image choice),
 *   except that a mark an unattended run set is the run's work, not its
 *   creator's (owner decision, 2026-12-31: an Admin may clear what a run did,
 *   but not what a Super Admin set by hand). A mark is the run's when the
 *   run's creator set it while that run was working on the project.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";

export const SUPER_ADMIN_MARKER = PERMISSIONS.ADMIN_MANAGE_ROLES;

export const SUPER_ADMIN_WORK_MESSAGE =
  "A Super Admin set this, so only a Super Admin can change or remove it.";

export function isSuperAdmin(permissions: readonly string[]): boolean {
  return permissions.includes(SUPER_ADMIN_MARKER);
}

type People = readonly (string | null | undefined)[];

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

/** A mark on a project: who set it and when. */
export type ProjectMark = { userId: string | null | undefined; at: Date | null | undefined };

export type RunWindow = { createdById: string | null; from: Date; to: Date | null };

/** Whether a mark was set by a run: by its creator, while it worked on the project. Pure. */
export function isRunWork(
  mark: ProjectMark,
  windows: readonly RunWindow[],
  now: Date = new Date(),
): boolean {
  if (!mark.userId || !mark.at) return false;
  const at = mark.at;
  return windows.some(
    (window) => window.createdById === mark.userId && at >= window.from && at <= (window.to ?? now),
  );
}

/**
 * The spans in which unattended runs worked on a project: from when the run
 * took up this product to when it finished with it, with the run's creator.
 * Only finished work counts: a run item not yet taken up, or never finished
 * (a run that stalled), has no span, so a mark made by hand meanwhile stays
 * protected rather than passing for the run's.
 */
export async function runWindowsFor(projectId: string): Promise<RunWindow[]> {
  const items = await prisma.productStudioRunItem.findMany({
    where: { projectId, startedAt: { not: null }, completedAt: { not: null } },
    select: { startedAt: true, completedAt: true, run: { select: { createdById: true } } },
  });
  return items.flatMap((item) =>
    item.startedAt && item.completedAt
      ? [{ createdById: item.run.createdById, from: item.startedAt, to: item.completedAt }]
      : [],
  );
}

/**
 * Whether the actor may change or clear these marks on a project: true for a
 * Super Admin, and for anyone when no mark was set by a Super Admin by hand
 * (a run's marks do not count).
 */
export async function mayChangeProjectWork(
  actorPermissions: readonly string[],
  projectId: string,
  marks: readonly ProjectMark[] | (() => Promise<readonly ProjectMark[]>),
): Promise<boolean> {
  if (isSuperAdmin(actorPermissions)) return true;
  const list = (typeof marks === "function" ? await marks() : marks).filter((m) => m.userId);
  if (list.length === 0) return true;
  const windows = await runWindowsFor(projectId);
  const byHand = list.filter((mark) => !isRunWork(mark, windows));
  return (await superAdminsAmong(byHand.map((mark) => mark.userId))).size === 0;
}

/** The main-image choice as a mark, or none when nothing is chosen. Pure. */
export function mainImageMark(project: {
  mainImageAssetId: string | null;
  mainImageChosenById: string | null;
  mainImageChosenAt: Date | null;
}): ProjectMark[] {
  return project.mainImageAssetId
    ? [{ userId: project.mainImageChosenById, at: project.mainImageChosenAt }]
    : [];
}
