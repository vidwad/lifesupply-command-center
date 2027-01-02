/**
 * Pricing Intelligence services (DP-1 — docs/22 PRD).
 *
 * Setup CRUD for competitors and pricing rules only. This phase contacts no
 * competitor website and contains no BigCommerce write path: runs, checks,
 * recommendations, approvals, and writebacks arrive in later DP phases, each
 * behind its own flags, permissions, and approvals.
 *
 * Callers (server actions/pages) enforce permissions; every rule mutation
 * here re-checks the module flag so direct calls fail closed when disabled,
 * and every mutation writes an audit entry with before/after data. The
 * competitor list is not behind the flag (2026-12-31): Product Studio reads
 * it too, and editing it contacts nothing. A Super Admin's entry or rule is
 * changed only by a Super Admin.
 */
import { isSuperAdmin, mayChangeWorkOf } from "@/server/services/super-admin";
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { requireFeature } from "@/server/services/feature-flags";

import {
  competitorHostKey,
  PricingValidationError,
  validateCompetitorInput,
  validatePricingRuleInput,
  type CompetitorInput,
  type PricingRuleInput,
} from "./validation";
import { governingGlobalRule } from "./rule-resolution";

export { PricingValidationError };

// ---------------------------------------------------------------------------
// Overview
// ---------------------------------------------------------------------------

export async function getPricingOverview() {
  const [competitorCount, enabledCompetitorCount, ruleCount, enabledRuleCount] = await Promise.all([
    prisma.pricingCompetitor.count(),
    prisma.pricingCompetitor.count({ where: { enabled: true } }),
    prisma.pricingRule.count(),
    prisma.pricingRule.count({ where: { enabled: true } }),
  ]);
  return { competitorCount, enabledCompetitorCount, ruleCount, enabledRuleCount };
}

// ---------------------------------------------------------------------------
// Competitors
// ---------------------------------------------------------------------------

export async function listPricingCompetitors() {
  return prisma.pricingCompetitor.findMany({
    orderBy: [{ enabled: "desc" }, { name: "asc" }],
    include: { _count: { select: { observations: true, productUrls: true } } },
  });
}

export async function createPricingCompetitor(args: {
  actorUserId: string;
  input: CompetitorInput;
}): Promise<string> {
  // The list serves Product Studio too (2026-12-31), so it is not behind the
  // Pricing Intelligence switch; it changes nothing outside the Command Center.
  const input = validateCompetitorInput(args.input);
  const existing = await prisma.pricingCompetitor.findUnique({ where: { name: input.name } });
  if (existing)
    throw new PricingValidationError(`A competitor named "${input.name}" already exists.`);
  await assertNoOtherEntryForSite(input.baseUrl, null);
  const competitor = await prisma.pricingCompetitor.create({
    data: { ...input, createdById: args.actorUserId },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.competitor_created",
    entityType: "PricingCompetitor",
    entityId: competitor.id,
    afterData: input,
  });
  return competitor.id;
}

export async function updatePricingCompetitor(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
  input: CompetitorInput;
}): Promise<void> {
  const input = validateCompetitorInput(args.input);
  const before = await prisma.pricingCompetitor.findUniqueOrThrow({ where: { id: args.id } });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "competitor");
  await assertNoOtherEntryForSite(input.baseUrl, args.id);
  const clash = await prisma.pricingCompetitor.findUnique({ where: { name: input.name } });
  if (clash && clash.id !== args.id) {
    throw new PricingValidationError(`A competitor named "${input.name}" already exists.`);
  }
  await prisma.pricingCompetitor.update({ where: { id: args.id }, data: input });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.competitor_updated",
    entityType: "PricingCompetitor",
    entityId: args.id,
    beforeData: {
      name: before.name,
      baseUrl: before.baseUrl,
      enabled: before.enabled,
      currency: before.currency,
      termsReviewStatus: before.termsReviewStatus,
      rateLimitPerHour: before.rateLimitPerHour,
    },
    afterData: input,
  });
}

export async function setPricingCompetitorEnabled(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
  enabled: boolean;
}): Promise<void> {
  const before = await prisma.pricingCompetitor.findUniqueOrThrow({ where: { id: args.id } });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "competitor");
  if (before.enabled === args.enabled) return;
  await prisma.pricingCompetitor.update({
    where: { id: args.id },
    data: { enabled: args.enabled },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.enabled ? "pricing.competitor_enabled" : "pricing.competitor_disabled",
    entityType: "PricingCompetitor",
    entityId: args.id,
    beforeData: { enabled: before.enabled },
    afterData: { enabled: args.enabled },
  });
}

export async function deletePricingCompetitor(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
}): Promise<void> {
  const before = await prisma.pricingCompetitor.findUniqueOrThrow({
    where: { id: args.id },
    include: { _count: { select: { observations: true, productUrls: true } } },
  });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "competitor");
  if (before._count.observations > 0 || before._count.productUrls > 0) {
    throw new PricingValidationError(
      "This competitor has price evidence or URL mappings. Disable it instead of deleting so history stays auditable.",
    );
  }
  await prisma.pricingCompetitor.delete({ where: { id: args.id } });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.competitor_deleted",
    entityType: "PricingCompetitor",
    entityId: args.id,
    beforeData: { name: before.name, baseUrl: before.baseUrl, enabled: before.enabled },
  });
}

/**
 * Whether the actor may change a competitor or a rule with this creator
 * (owner decision, 2026-12-31). A Super Admin may change anything; anyone
 * else only what no Super Admin created. A row with no recorded creator
 * (set up before creators were recorded, such as the bootstrapped global
 * rule) is treated as a Super Admin's.
 */
export async function mayChangePricingRecord(
  actorPermissions: readonly string[],
  createdById: string | null,
): Promise<boolean> {
  if (isSuperAdmin(actorPermissions)) return true;
  if (!createdById) return false;
  return mayChangeWorkOf(actorPermissions, [createdById]);
}

/**
 * One entry per website (2026-12-31): a second entry for the same site would
 * let someone set different terms or ticks beside a Super Admin's entry, and
 * price checks would use whichever matched first.
 */
async function assertNoOtherEntryForSite(baseUrl: string, exceptId: string | null): Promise<void> {
  const key = competitorHostKey(baseUrl);
  if (!key) return;
  const others = await prisma.pricingCompetitor.findMany({
    where: exceptId ? { id: { not: exceptId } } : {},
    select: { name: true, baseUrl: true },
  });
  const clash = others.find((row) => competitorHostKey(row.baseUrl) === key);
  if (clash) {
    throw new PricingValidationError(
      `"${clash.name}" is already on the list for ${key}. Change that entry instead of adding another.`,
    );
  }
}

async function assertMayChangePricingRecord(
  actorPermissions: readonly string[],
  createdById: string | null,
  what: "competitor" | "rule",
): Promise<void> {
  if (!(await mayChangePricingRecord(actorPermissions, createdById))) {
    throw new PricingValidationError(
      `A Super Admin set up this ${what}, so only a Super Admin can change or delete it.`,
    );
  }
}

// ---------------------------------------------------------------------------
// Pricing rules
// ---------------------------------------------------------------------------

export async function listPricingRules() {
  return prisma.pricingRule.findMany({
    orderBy: [{ enabled: "desc" }, { name: "asc" }],
    include: { store: { select: { id: true, name: true } } },
  });
}

/** True when the rule applies globally (no store/category/product/variant scope). */
function isGlobalRule(rule: {
  storeId: string | null;
  categoryId: string | null;
  productId: string | null;
  productVariantId: string | null;
}): boolean {
  return !rule.storeId && !rule.categoryId && !rule.productId && !rule.productVariantId;
}

/**
 * Only a Super Admin can set a store rule that overrides a Super Admin's
 * global rule (owner decision, January 1, 2027). Checked when a store rule is
 * created, edited or switched on; resolution holds to it as well.
 */
async function assertMayOverrideGlobalRule(
  actorPermissions: readonly string[],
  rule: { storeId: string | null; enabled: boolean },
): Promise<void> {
  if (!rule.storeId || !rule.enabled || isSuperAdmin(actorPermissions)) return;
  const global = await governingGlobalRule();
  if (global?.bySuperAdmin) {
    throw new PricingValidationError(
      "The global rule is a Super Admin's, so only a Super Admin can set a store rule that overrides it.",
    );
  }
}

async function assertNotLastGlobalRule(id: string): Promise<void> {
  const rule = await prisma.pricingRule.findUniqueOrThrow({ where: { id } });
  if (!isGlobalRule(rule) || !rule.enabled) return;
  const otherGlobals = await prisma.pricingRule.count({
    where: {
      id: { not: id },
      enabled: true,
      storeId: null,
      categoryId: null,
      productId: null,
      productVariantId: null,
    },
  });
  if (otherGlobals === 0) {
    throw new PricingValidationError(
      "This is the only enabled global rule — the default price floor. Create another global rule before removing it.",
    );
  }
}

export async function createPricingRule(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  input: PricingRuleInput;
}): Promise<string> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const input = validatePricingRuleInput(args.input);
  await assertMayOverrideGlobalRule(args.actorPermissions, {
    storeId: input.storeId ?? null,
    enabled: input.enabled,
  });
  const existing = await prisma.pricingRule.findUnique({ where: { name: input.name } });
  if (existing) throw new PricingValidationError(`A rule named "${input.name}" already exists.`);
  if (input.storeId) {
    const store = await prisma.store.count({ where: { id: input.storeId } });
    if (!store) throw new PricingValidationError("The selected store no longer exists.");
  }
  const rule = await prisma.pricingRule.create({
    data: { ...input, createdById: args.actorUserId },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.rule_created",
    entityType: "PricingRule",
    entityId: rule.id,
    afterData: input,
  });
  return rule.id;
}

export async function updatePricingRule(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
  input: PricingRuleInput;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const input = validatePricingRuleInput(args.input);
  const before = await prisma.pricingRule.findUniqueOrThrow({ where: { id: args.id } });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "rule");
  await assertMayOverrideGlobalRule(args.actorPermissions, {
    storeId: input.storeId ?? null,
    enabled: input.enabled,
  });
  const clash = await prisma.pricingRule.findUnique({ where: { name: input.name } });
  if (clash && clash.id !== args.id) {
    throw new PricingValidationError(`A rule named "${input.name}" already exists.`);
  }
  if (input.storeId) {
    const store = await prisma.store.count({ where: { id: input.storeId } });
    if (!store) throw new PricingValidationError("The selected store no longer exists.");
  }
  if (!input.enabled) await assertNotLastGlobalRule(args.id);
  await prisma.pricingRule.update({ where: { id: args.id }, data: input });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.rule_updated",
    entityType: "PricingRule",
    entityId: args.id,
    beforeData: {
      name: before.name,
      minCostMultiplier: Number(before.minCostMultiplier),
      dailyBatchSize: before.dailyBatchSize,
      requiresApproval: before.requiresApproval,
      enabled: before.enabled,
      storeId: before.storeId,
    },
    afterData: input,
  });
}

export async function setPricingRuleEnabled(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
  enabled: boolean;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const before = await prisma.pricingRule.findUniqueOrThrow({ where: { id: args.id } });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "rule");
  if (before.enabled === args.enabled) return;
  await assertMayOverrideGlobalRule(args.actorPermissions, {
    storeId: before.storeId,
    enabled: args.enabled,
  });
  if (!args.enabled) await assertNotLastGlobalRule(args.id);
  await prisma.pricingRule.update({ where: { id: args.id }, data: { enabled: args.enabled } });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.enabled ? "pricing.rule_enabled" : "pricing.rule_disabled",
    entityType: "PricingRule",
    entityId: args.id,
    beforeData: { enabled: before.enabled },
    afterData: { enabled: args.enabled },
  });
}

export async function deletePricingRule(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const before = await prisma.pricingRule.findUniqueOrThrow({ where: { id: args.id } });
  await assertMayChangePricingRecord(args.actorPermissions, before.createdById, "rule");
  await assertNotLastGlobalRule(args.id);
  await prisma.pricingRule.delete({ where: { id: args.id } });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.rule_deleted",
    entityType: "PricingRule",
    entityId: args.id,
    beforeData: {
      name: before.name,
      minCostMultiplier: Number(before.minCostMultiplier),
      dailyBatchSize: before.dailyBatchSize,
      enabled: before.enabled,
      storeId: before.storeId,
    },
  });
}
