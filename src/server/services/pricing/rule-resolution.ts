/**
 * Which pricing rule governs a store (owner decision, 2026-12-31).
 *
 * The most specific enabled rule wins: the store's own, else the global one.
 * Within a scope a rule a Super Admin set up, or one from before creators
 * were recorded (the bootstrapped global rule), comes before any other; then
 * the newest. So no one can replace a Super Admin's rule by creating a newer
 * one beside it: "Admin should not be able to delete or change any Super
 * Admin settings". And a store rule only a Super Admin set up overrides a
 * Super Admin's global rule (owner decision, January 1, 2027).
 */
import type { PricingRule } from "@prisma/client";

import { prisma } from "@/server/db/client";
import { superAdminsAmong } from "@/server/services/super-admin";

/** Pure: the governing rule among a scope's enabled rules, newest first. */
export function pickGoverningRule<T extends { createdById: string | null }>(
  newestFirst: readonly T[],
  superAdmins: ReadonlySet<string>,
): T | null {
  return (
    newestFirst.find((rule) => rule.createdById == null || superAdmins.has(rule.createdById)) ??
    newestFirst[0] ??
    null
  );
}

/** A rule a Super Admin set up, or one from before creators were recorded. */
export const isSuperAdminRule = (
  rule: { createdById: string | null },
  superAdmins: ReadonlySet<string>,
): boolean => rule.createdById == null || superAdmins.has(rule.createdById);

/**
 * Pure: the store's rule when it may govern, else the global one. Owner
 * decision, January 1, 2027: only a Super Admin can set a store rule that
 * overrides a Super Admin's global rule, so a store rule someone else set up
 * gives way to it (one set up before the decision included).
 */
export function pickStoreOrGlobal<T extends { createdById: string | null }>(
  storeRule: T | null,
  globalRule: T | null,
  superAdmins: ReadonlySet<string>,
): T | null {
  if (!storeRule) return globalRule;
  if (!globalRule) return storeRule;
  if (isSuperAdminRule(globalRule, superAdmins) && !isSuperAdminRule(storeRule, superAdmins)) {
    return globalRule;
  }
  return storeRule;
}

async function enabledInScope(storeId: string | null): Promise<PricingRule[]> {
  return prisma.pricingRule.findMany({
    where: { enabled: true, storeId },
    orderBy: { updatedAt: "desc" },
  });
}

/** The global rule in force, and whether a Super Admin's. */
export async function governingGlobalRule(): Promise<{
  rule: PricingRule;
  bySuperAdmin: boolean;
} | null> {
  const rules = await enabledInScope(null);
  if (rules.length === 0) return null;
  const superAdmins = await superAdminsAmong(rules.map((rule) => rule.createdById));
  const rule = pickGoverningRule(rules, superAdmins);
  return rule ? { rule, bySuperAdmin: isSuperAdminRule(rule, superAdmins) } : null;
}

/** The enabled rule that governs this store: its own, else the global one. */
export async function findGoverningRule(storeId: string): Promise<PricingRule | null> {
  const [storeRules, globalRules] = await Promise.all([
    enabledInScope(storeId),
    enabledInScope(null),
  ]);
  const superAdmins = await superAdminsAmong(
    [...storeRules, ...globalRules].map((rule) => rule.createdById),
  );
  return pickStoreOrGlobal(
    pickGoverningRule(storeRules, superAdmins),
    pickGoverningRule(globalRules, superAdmins),
    superAdmins,
  );
}
