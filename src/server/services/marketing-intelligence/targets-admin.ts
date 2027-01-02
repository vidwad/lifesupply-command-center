/**
 * Setting the Marketing Intelligence targets (MI-04b, docs/49 §12; owner
 * instruction, January 1, 2027). Writes only `marketing_targets` and the
 * audit log; calls no platform, store or model.
 *
 * A target is effective-dated and versioned. Setting one for a scope and
 * metric supersedes the targets of that scope and metric whose dates overlap
 * (they keep their row, with `supersededAt` set), so history is never lost
 * and nothing is deleted. Retiring a target supersedes it with nothing.
 *
 * A Super Admin's target is superseded or retired only by a Super Admin
 * (owner decisions, 2026-12-31 and 2027-01-01). Permission
 * (`marketing.manage_targets`) is checked by the caller.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { mayChangeWorkOf } from "@/server/services/super-admin";

import { PLATFORM_LABEL } from "./overview";
import { isIsoDay } from "./period";
import { TARGET_METRICS } from "./targets";

export class TargetValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "TargetValidationError";
  }
}

export const TARGET_SCOPES = {
  store: "Whole store",
  channel: "Platform",
  campaign: "Campaign",
} as const;
export type TargetScope = keyof typeof TARGET_SCOPES;

export const TARGET_METRIC_LABEL: Record<string, string> = {
  [TARGET_METRICS.roas]: "Target ROAS",
  [TARGET_METRICS.breakEvenRoas]: "Break-even ROAS",
  [TARGET_METRICS.cpa]: "Target cost per acquisition",
};

const MAX_RATIO = 100;
const MAX_CPA = 1_000_000;
const MAX_PERIOD_DAYS = 1096;
const DAY_MS = 86_400_000;

export type TargetInput = {
  storeId: string;
  scope: string;
  scopeRef: string | null;
  metric: string;
  value: string;
  currency: string | null;
  periodStart: string;
  periodEnd: string;
  comment: string | null;
};

export type ValidTarget = {
  storeId: string;
  scope: TargetScope;
  scopeRef: string | null;
  metric: string;
  value: number;
  currency: string | null;
  periodStart: string;
  periodEnd: string;
  comment: string | null;
};

/** Pure: the input checked and normalised, or a reason in plain words. */
export function validateTargetInput(input: TargetInput): ValidTarget {
  if (!Object.hasOwn(TARGET_SCOPES, input.scope)) {
    throw new TargetValidationError(
      "Choose whether the target is for the store, a platform or a campaign.",
    );
  }
  const scope = input.scope as TargetScope;
  const scopeRef = input.scopeRef?.trim() || null;
  if (scope === "store" && scopeRef) {
    throw new TargetValidationError("A store-wide target names no platform or campaign.");
  }
  if (scope === "channel" && (!scopeRef || !Object.hasOwn(PLATFORM_LABEL, scopeRef))) {
    throw new TargetValidationError("Choose the platform the target is for.");
  }
  if (scope === "campaign" && !scopeRef) {
    throw new TargetValidationError("Choose the campaign the target is for.");
  }
  if (!Object.values(TARGET_METRICS).includes(input.metric as never)) {
    throw new TargetValidationError(
      "Choose a target ROAS, a break-even ROAS or a target cost per acquisition.",
    );
  }
  const raw = input.value.trim().replace(/,/g, "");
  const value = /^\d+(\.\d{1,4})?$/.test(raw) ? Number(raw) : NaN;
  const money = input.metric === TARGET_METRICS.cpa;
  if (!Number.isFinite(value) || value <= 0 || value > (money ? MAX_CPA : MAX_RATIO)) {
    throw new TargetValidationError(
      money
        ? "The cost per acquisition must be a positive amount, with up to four decimals."
        : `The ROAS must be a positive multiple up to ${MAX_RATIO}, with up to four decimals (3 means 3x).`,
    );
  }
  const currency = input.currency?.trim().toUpperCase() || null;
  if (money && (!currency || !/^[A-Z]{3}$/.test(currency))) {
    throw new TargetValidationError("A cost per acquisition needs its currency (for example CAD).");
  }
  if (!isIsoDay(input.periodStart) || !isIsoDay(input.periodEnd)) {
    throw new TargetValidationError("Give the first and last day the target applies, as dates.");
  }
  const span = (Date.parse(input.periodEnd) - Date.parse(input.periodStart)) / DAY_MS + 1;
  if (span < 1) throw new TargetValidationError("The last day must be on or after the first.");
  if (span > MAX_PERIOD_DAYS) {
    throw new TargetValidationError("A target covers at most three years; set another for later.");
  }
  const comment = input.comment?.trim().slice(0, 500) || null;
  return {
    storeId: input.storeId,
    scope,
    scopeRef: scope === "store" ? null : scopeRef,
    metric: input.metric,
    value,
    currency: money ? currency : null,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    comment,
  };
}

const day = (iso: string) => new Date(iso + "T00:00:00Z");

/** What the targets page offers for a store: its platforms and campaigns. */
export async function targetScopeOptions(storeId: string): Promise<{
  platforms: { key: string; label: string }[];
  campaigns: { id: string; name: string; platform: string; currency: string }[];
}> {
  const campaigns = await prisma.adCampaign.findMany({
    where: { adAccount: { storeId } },
    select: { id: true, name: true, adAccount: { select: { platform: true, currency: true } } },
    orderBy: { name: "asc" },
    take: 1000,
  });
  return {
    platforms: Object.entries(PLATFORM_LABEL).map(([key, label]) => ({ key, label })),
    campaigns: campaigns.map((c) => ({
      id: c.id,
      name: c.name,
      platform: c.adAccount.platform,
      currency: c.adAccount.currency,
    })),
  };
}

/** The store's targets in force and its recent history, newest first. */
export async function listStoreTargets(storeId: string) {
  const [current, past] = await Promise.all([
    prisma.marketingTarget.findMany({
      where: { storeId, supersededAt: null, metric: { in: Object.values(TARGET_METRICS) } },
      orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    prisma.marketingTarget.findMany({
      where: {
        storeId,
        supersededAt: { not: null },
        metric: { in: Object.values(TARGET_METRICS) },
      },
      orderBy: { supersededAt: "desc" },
      take: 50,
    }),
  ]);
  const rows = [...current, ...past];
  const campaignIds = [
    ...new Set(rows.filter((r) => r.scope === "campaign").map((r) => r.scopeRef!)),
  ];
  const userIds = [...new Set(rows.map((r) => r.createdById).filter((id): id is string => !!id))];
  const [campaigns, users] = await Promise.all([
    campaignIds.length
      ? prisma.adCampaign.findMany({
          where: { id: { in: campaignIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    userIds.length
      ? prisma.user.findMany({
          where: { id: { in: userIds } },
          select: { id: true, name: true, email: true },
        })
      : Promise.resolve([]),
  ]);
  const campaignName = new Map(campaigns.map((c) => [c.id, c.name]));
  const userName = new Map(users.map((u) => [u.id, u.name ?? u.email]));
  const shape = (r: (typeof rows)[number]) => ({
    id: r.id,
    scope: r.scope,
    scopeLabel:
      r.scope === "store"
        ? TARGET_SCOPES.store
        : r.scope === "channel"
          ? (PLATFORM_LABEL[r.scopeRef ?? ""] ?? r.scopeRef ?? "Unknown platform")
          : (campaignName.get(r.scopeRef ?? "") ?? "Campaign no longer held"),
    metric: r.metric,
    metricLabel: TARGET_METRIC_LABEL[r.metric] ?? r.metric,
    value: Number(r.value),
    currency: r.currency,
    periodStart: r.periodStart.toISOString().slice(0, 10),
    periodEnd: r.periodEnd.toISOString().slice(0, 10),
    version: r.version,
    comment: r.comment,
    createdBy: r.createdById ? (userName.get(r.createdById) ?? "Former user") : "Unknown",
    createdAt: r.createdAt,
    supersededAt: r.supersededAt,
  });
  return { current: current.map(shape), past: past.map(shape) };
}

/**
 * Sets a target, superseding the same scope and metric's targets whose dates
 * overlap. Returns the new target's id.
 */
export async function setMarketingTarget(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  input: TargetInput;
}): Promise<string> {
  const t = validateTargetInput(args.input);
  const store = await prisma.store.count({ where: { id: t.storeId } });
  if (!store) throw new TargetValidationError("That store no longer exists.");
  if (t.scope === "campaign") {
    const campaign = await prisma.adCampaign.findFirst({
      where: { id: t.scopeRef!, adAccount: { storeId: t.storeId } },
      select: { adAccount: { select: { currency: true } } },
    });
    if (!campaign) throw new TargetValidationError("That campaign is not one of this store's.");
    if (t.currency && t.currency !== campaign.adAccount.currency.toUpperCase()) {
      throw new TargetValidationError(
        `This campaign's account reports in ${campaign.adAccount.currency}; give the cost per acquisition in that currency.`,
      );
    }
  }
  const sameKey = {
    storeId: t.storeId,
    scope: t.scope,
    scopeRef: t.scopeRef,
    metric: t.metric,
  };
  const overlapping = await prisma.marketingTarget.findMany({
    where: {
      ...sameKey,
      supersededAt: null,
      periodStart: { lte: day(t.periodEnd) },
      periodEnd: { gte: day(t.periodStart) },
    },
    select: {
      id: true,
      createdById: true,
      version: true,
      value: true,
      periodStart: true,
      periodEnd: true,
    },
  });
  if (
    !(await mayChangeWorkOf(
      args.actorPermissions,
      overlapping.map((r) => r.createdById),
    ))
  ) {
    throw new TargetValidationError(
      "A Super Admin set a target these dates overlap, so only a Super Admin can replace it.",
    );
  }
  const latest = await prisma.marketingTarget.findFirst({
    where: sameKey,
    orderBy: { version: "desc" },
    select: { version: true },
  });
  const now = new Date();
  const created = await prisma.$transaction(async (tx) => {
    if (overlapping.length) {
      const superseded = await tx.marketingTarget.updateMany({
        where: { id: { in: overlapping.map((r) => r.id) }, supersededAt: null },
        data: { supersededAt: now },
      });
      // Someone else replaced or retired one meanwhile: start again from
      // what is in force rather than stack a second current target.
      if (superseded.count !== overlapping.length) {
        throw new TargetValidationError(
          "These targets changed a moment ago. Look again and retry.",
        );
      }
    }
    return tx.marketingTarget.create({
      data: {
        ...sameKey,
        value: t.value,
        currency: t.currency,
        periodStart: day(t.periodStart),
        periodEnd: day(t.periodEnd),
        version: (latest?.version ?? 0) + 1,
        comment: t.comment,
        createdById: args.actorUserId,
      },
      select: { id: true },
    });
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.target_set",
    entityType: "MarketingTarget",
    entityId: created.id,
    beforeData: overlapping.length
      ? {
          superseded: overlapping.map((r) => ({
            id: r.id,
            value: Number(r.value),
            periodStart: r.periodStart.toISOString().slice(0, 10),
            periodEnd: r.periodEnd.toISOString().slice(0, 10),
          })),
        }
      : undefined,
    afterData: { ...t },
  });
  return created.id;
}

/** Retires a target: it stops applying and keeps its row. */
export async function retireMarketingTarget(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
}): Promise<void> {
  const row = await prisma.marketingTarget.findUnique({
    where: { id: args.id },
    select: {
      id: true,
      createdById: true,
      supersededAt: true,
      metric: true,
      value: true,
      scope: true,
    },
  });
  if (!row) throw new TargetValidationError("That target no longer exists.");
  if (row.supersededAt) throw new TargetValidationError("That target no longer applies.");
  if (!(await mayChangeWorkOf(args.actorPermissions, [row.createdById]))) {
    throw new TargetValidationError(
      "A Super Admin set this target, so only a Super Admin can retire it.",
    );
  }
  const retired = await prisma.marketingTarget.updateMany({
    where: { id: row.id, supersededAt: null },
    data: { supersededAt: new Date() },
  });
  if (retired.count !== 1) throw new TargetValidationError("That target changed a moment ago.");
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.target_retired",
    entityType: "MarketingTarget",
    entityId: row.id,
    beforeData: { metric: row.metric, value: Number(row.value), scope: row.scope },
  });
}
