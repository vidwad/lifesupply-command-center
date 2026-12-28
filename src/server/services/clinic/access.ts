/**
 * Who may see and change what in the clinic supply module.
 *
 * The Command Center's permission tables have no tenancy: a permission is
 * held or not. Clinic accounts are tenants, so every read and write here is
 * also scoped by rows. A person who works for one clinic account holds
 * `clinic.access` and a membership row, and sees that account only. Staff
 * who hold `clinic.view` see every account, and may change one on a
 * clinic's behalf only with `clinic.manage_accounts`.
 *
 * Pure functions over a loaded actor, so the scoping can be tested without
 * a database.
 */
import type { Prisma } from "@prisma/client";

import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";

import { ClinicAccessError } from "./rules";

export type ClinicMembership = {
  clinicAccountId: string;
  role: "buyer" | "admin";
  siteIds: string[];
};

export type ClinicActor = {
  userId: string;
  /** Holds `clinic.view`: sees every clinic account. */
  isStaff: boolean;
  /** Staff who may change an account on the clinic's behalf. */
  canManage: boolean;
  /** May decide a submitted draft, if not its submitter. */
  canApprove: boolean;
  memberships: ClinicMembership[];
};

export function buildClinicActor(
  user: { id: string; permissions: string[] },
  memberships: ClinicMembership[],
): ClinicActor {
  const has = (key: string) => user.permissions.includes(key);
  if (!has(PERMISSIONS.CLINIC_ACCESS)) throw new ClinicAccessError();
  const isStaff = has(PERMISSIONS.CLINIC_VIEW);
  return {
    userId: user.id,
    isStaff,
    canManage: isStaff && has(PERMISSIONS.CLINIC_MANAGE_ACCOUNTS),
    canApprove: isStaff && has(PERMISSIONS.CLINIC_APPROVE_DRAFTS),
    memberships,
  };
}

/** Loads the actor's memberships. Refuses a user without the module's door. */
export async function loadClinicActor(user: {
  id: string;
  permissions: string[];
}): Promise<ClinicActor> {
  if (!user.permissions.includes(PERMISSIONS.CLINIC_ACCESS)) throw new ClinicAccessError();
  const rows = await prisma.clinicAccountMember.findMany({
    where: { userId: user.id },
    select: { clinicAccountId: true, role: true, siteIds: true },
  });
  return buildClinicActor(user, rows);
}

export const membershipFor = (actor: ClinicActor, accountId: string): ClinicMembership | null =>
  actor.memberships.find((m) => m.clinicAccountId === accountId) ?? null;

export const canSeeAccount = (actor: ClinicActor, accountId: string): boolean =>
  actor.isStaff || membershipFor(actor, accountId) != null;

/** A buyer sees the sites they are assigned to; an admin and staff see all. */
export function canSeeSite(actor: ClinicActor, accountId: string, siteId: string): boolean {
  if (actor.isStaff) return true;
  const membership = membershipFor(actor, accountId);
  if (!membership) return false;
  return membership.role === "admin" || membership.siteIds.includes(siteId);
}

/** Members edit their own sites' lists and drafts; staff only on behalf. */
export function canEditSite(actor: ClinicActor, accountId: string, siteId: string): boolean {
  if (actor.canManage) return true;
  const membership = membershipFor(actor, accountId);
  return membership != null && (membership.role === "admin" || membership.siteIds.includes(siteId));
}

/**
 * Who may submit a draft: the clinic's admin, or staff on the clinic's
 * behalf. A buyer prepares a draft and the admin submits it (CLN-01 D-6,
 * the default until the owner decides otherwise).
 */
export function canSubmitFor(actor: ClinicActor, accountId: string, siteId: string): boolean {
  if (!canSeeSite(actor, accountId, siteId)) return false;
  return actor.canManage || membershipFor(actor, accountId)?.role === "admin";
}

/** True when the actor is changing an account they are not a member of. */
export const actsOnBehalf = (actor: ClinicActor, accountId: string): boolean =>
  membershipFor(actor, accountId) == null;

/** The accounts the actor may list. */
export function accountScope(actor: ClinicActor): Prisma.ClinicAccountWhereInput {
  if (actor.isStaff) return {};
  return { id: { in: actor.memberships.map((m) => m.clinicAccountId) } };
}

/** The sites of one account the actor may see: null means all of them. */
export function visibleSiteIds(actor: ClinicActor, accountId: string): string[] | null {
  if (actor.isStaff) return null;
  const membership = membershipFor(actor, accountId);
  if (!membership) return [];
  return membership.role === "admin" ? null : membership.siteIds;
}

export function assertSeesSite(actor: ClinicActor, accountId: string, siteId: string): void {
  if (!canSeeSite(actor, accountId, siteId)) throw new ClinicAccessError();
}

export function assertEditsSite(actor: ClinicActor, accountId: string, siteId: string): void {
  // Not seeing it and not being allowed to change it answer alike.
  if (!canSeeSite(actor, accountId, siteId) || !canEditSite(actor, accountId, siteId)) {
    throw new ClinicAccessError();
  }
}
