/**
 * Which pricing rule governs a store (owner decision, 2026-12-31).
 *
 * The most specific enabled rule wins: the store's own, else the global one.
 * Within a scope a rule a Super Admin set up, or one from before creators
 * were recorded (the bootstrapped global rule), comes before any other; then
 * the newest. So no one can replace a Super Admin's rule by creating a newer
 * one beside it: "Admin should not be able to delete or change any Super
 * Admin settings".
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

async function governingInScope(storeId: string | null): Promise<PricingRule | null> {
  const rules = await prisma.pricingRule.findMany({
    where: { enabled: true, storeId },
    orderBy: { updatedAt: "desc" },
  });
  if (rules.length === 0) return null;
  const superAdmins = await superAdminsAmong(rules.map((rule) => rule.createdById));
  return pickGoverningRule(rules, superAdmins);
}

/** The enabled rule that governs this store: its own, else the global one. */
export async function findGoverningRule(storeId: string): Promise<PricingRule | null> {
  return (await governingInScope(storeId)) ?? (await governingInScope(null));
}
