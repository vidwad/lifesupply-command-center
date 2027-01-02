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
import { BUDGET_METRIC } from "./budget";
import { TARGET_METRICS } from "./targets";
import { TIERS } from "./tiers";

/**
 * Everything the targets page sets: the classification targets, and the
 * media budget (docs/49 §15), which is compared with spend, not judged.
 */
export const SETTABLE_METRICS = { ...TARGET_METRICS, mediaBudget: BUDGET_METRIC } as const;
const MONEY_METRICS: ReadonlySet<string> = new Set([TARGET_METRICS.cpa, BUDGET_METRIC]);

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
  tier: "Product tier",
} as const;
export type TargetScope = keyof typeof TARGET_SCOPES;

export const TARGET_METRIC_LABEL: Record<string, string> = {
  [TARGET_METRICS.roas]: "Target ROAS",
  [TARGET_METRICS.breakEvenRoas]: "Break-even ROAS",
  [TARGET_METRICS.cpa]: "Target cost per acquisition",
  [BUDGET_METRIC]: "Media budget",
};

const MAX_RATIO = 100;
const MAX_CPA = 1_000_000;
const MAX_BUDGET = 100_000_000;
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
      "Choose whether the target is for the store, a platform, a campaign or a product tier.",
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
  if (scope === "tier" && (!scopeRef || !Object.hasOwn(TIERS, scopeRef))) {
    throw new TargetValidationError("Choose the tier, A to E, the target is for.");
  }
  if (!Object.values(SETTABLE_METRICS).includes(input.metric as never)) {
    throw new TargetValidationError(
      "Choose a target ROAS, a break-even ROAS, a target cost per acquisition or a media budget.",
    );
  }
  // A tier groups products across campaigns and currencies, so it takes a
  // ratio (ROAS), never an amount.
  if (
    scope === "tier" &&
    input.metric !== TARGET_METRICS.roas &&
    input.metric !== TARGET_METRICS.breakEvenRoas
  ) {
    throw new TargetValidationError("A tier takes a target ROAS or a break-even ROAS.");
  }
  const budget = input.metric === BUDGET_METRIC;
  if (budget && scope === "campaign") {
    throw new TargetValidationError("A media budget is for the whole store or one platform.");
  }
  const raw = input.value.trim().replace(/,/g, "");
  const value = /^\d+(\.\d{1,4})?$/.test(raw) ? Number(raw) : NaN;
  const money = MONEY_METRICS.has(input.metric);
  const max = budget ? MAX_BUDGET : money ? MAX_CPA : MAX_RATIO;
  if (!Number.isFinite(value) || value <= 0 || value > max) {
    throw new TargetValidationError(
      budget
        ? "The media budget must be a positive amount for the dates given, with up to four decimals."
        : money
          ? "The cost per acquisition must be a positive amount, with up to four decimals."
          : `The ROAS must be a positive multiple up to ${MAX_RATIO}, with up to four decimals (3 means 3x).`,
    );
  }
  const currency = input.currency?.trim().toUpperCase() || null;
  if (money && (!currency || !/^[A-Z]{3}$/.test(currency))) {
    throw new TargetValidationError(
      `${budget ? "A media budget" : "A cost per acquisition"} needs its currency (for example CAD).`,
    );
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
export async function listStoreTargets(storeId: string, today: Date = new Date()) {
  const todayDay = day(today.toISOString().slice(0, 10));
  const measures = { in: Object.values(SETTABLE_METRICS) };
  const [current, past] = await Promise.all([
    // In force now or planned: not replaced and not yet ended.
    prisma.marketingTarget.findMany({
      where: { storeId, supersededAt: null, periodEnd: { gte: todayDay }, metric: measures },
      orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    // History: replaced or retired, or simply ended.
    prisma.marketingTarget.findMany({
      where: {
        storeId,
        metric: measures,
        OR: [{ supersededAt: { not: null } }, { periodEnd: { lt: todayDay } }],
      },
      orderBy: [{ periodEnd: "desc" }, { createdAt: "desc" }],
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
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
  ]);
  const campaignName = new Map(campaigns.map((c) => [c.id, c.name]));
  const userName = new Map(users.map((u) => [u.id, u.name ?? "A user with no name"]));
  const shape = (r: (typeof rows)[number]) => ({
    id: r.id,
    scope: r.scope,
    scopeLabel:
      r.scope === "store"
        ? TARGET_SCOPES.store
        : r.scope === "channel"
          ? (PLATFORM_LABEL[r.scopeRef ?? ""] ?? r.scopeRef ?? "Unknown platform")
          : r.scope === "tier"
            ? Object.hasOwn(TIERS, r.scopeRef ?? "")
              ? `Tier ${TIERS[r.scopeRef as keyof typeof TIERS].label}`
              : "Unknown tier"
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
 * Sets a target. The same scope and measure's targets whose dates overlap are
 * superseded, and the days of theirs the new target does not cover are kept
 * as trimmed copies (same value, same author, a new version), so planning a
 * change from a later date leaves the current target in force until then.
 * Returns the new target's id.
 *
 * Every read the decision rests on happens inside one serializable
 * transaction, so two saves at the same moment cannot both stand: one fails
 * and is asked to retry.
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
  } else if (t.currency) {
    // A cost per acquisition or budget applies only to accounts in its
    // currency, so one in a currency none of them reports in would never apply.
    const accounts = await prisma.adAccount.findMany({
      where: { storeId: t.storeId, ...(t.scope === "channel" ? { platform: t.scopeRef! } : {}) },
      select: { currency: true },
    });
    const currencies = [...new Set(accounts.map((a) => a.currency.toUpperCase()))];
    const what = t.metric === BUDGET_METRIC ? "media budget" : "cost per acquisition";
    if (!currencies.includes(t.currency)) {
      throw new TargetValidationError(
        currencies.length
          ? `The accounts this covers report in ${currencies.join(", ")}; give the ${what} in one of those.`
          : `No advertising account is recorded for this yet, so a ${what} would never apply.`,
      );
    }
  }
  // A cost per acquisition is kept per currency: a store with CAD and USD
  // accounts holds one of each.
  const sameKey = {
    storeId: t.storeId,
    scope: t.scope,
    scopeRef: t.scopeRef,
    metric: t.metric,
    ...(t.currency ? { currency: t.currency } : {}),
  };
  const start = day(t.periodStart);
  const end = day(t.periodEnd);
  const now = new Date();

  const result = await prisma
    .$transaction(
      async (tx) => {
        const overlapping = await tx.marketingTarget.findMany({
          where: {
            ...sameKey,
            supersededAt: null,
            periodStart: { lte: end },
            periodEnd: { gte: start },
          },
          select: {
            id: true,
            createdById: true,
            value: true,
            currency: true,
            comment: true,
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
        const latest = await tx.marketingTarget.findFirst({
          where: sameKey,
          orderBy: { version: "desc" },
          select: { version: true },
        });
        let version = latest?.version ?? 0;
        if (overlapping.length) {
          const superseded = await tx.marketingTarget.updateMany({
            where: { id: { in: overlapping.map((r) => r.id) }, supersededAt: null },
            data: { supersededAt: now },
          });
          if (superseded.count !== overlapping.length) {
            throw new TargetValidationError(
              "These targets changed a moment ago. Look again and retry.",
            );
          }
        }
        const kept: { from: string; to: string; value: number }[] = [];
        for (const old of overlapping) {
          const pieces = [
            old.periodStart < start
              ? { periodStart: old.periodStart, periodEnd: new Date(start.getTime() - DAY_MS) }
              : null,
            old.periodEnd > end
              ? { periodStart: new Date(end.getTime() + DAY_MS), periodEnd: old.periodEnd }
              : null,
          ].filter((piece): piece is { periodStart: Date; periodEnd: Date } => piece != null);
          const oldDays =
            Math.round((old.periodEnd.getTime() - old.periodStart.getTime()) / DAY_MS) + 1;
          for (const piece of pieces) {
            version += 1;
            // A rate (ROAS, cost per acquisition) holds on every kept day; a
            // budget is a total over its dates, so a kept piece keeps only
            // its days' share of it.
            const pieceDays =
              Math.round((piece.periodEnd.getTime() - piece.periodStart.getTime()) / DAY_MS) + 1;
            const value =
              t.metric === BUDGET_METRIC
                ? Math.round(((Number(old.value) * pieceDays) / oldDays) * 10_000) / 10_000
                : Number(old.value);
            await tx.marketingTarget.create({
              data: {
                ...sameKey,
                value,
                currency: old.currency,
                comment: old.comment,
                createdById: old.createdById,
                version,
                ...piece,
              },
              select: { id: true },
            });
            kept.push({
              from: piece.periodStart.toISOString().slice(0, 10),
              to: piece.periodEnd.toISOString().slice(0, 10),
              value,
            });
          }
        }
        version += 1;
        const created = await tx.marketingTarget.create({
          data: {
            ...sameKey,
            value: t.value,
            currency: t.currency,
            periodStart: start,
            periodEnd: end,
            version,
            comment: t.comment,
            createdById: args.actorUserId,
          },
          select: { id: true },
        });
        return { id: created.id, overlapping, kept };
      },
      { isolationLevel: "Serializable" },
    )
    .catch((error: unknown) => {
      if (error instanceof TargetValidationError) throw error;
      // P2034: a concurrent save won the serializable race.
      if ((error as { code?: string })?.code === "P2034") {
        throw new TargetValidationError(
          "Someone saved a target here at the same moment. Look again and retry.",
        );
      }
      throw error;
    });

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.target_set",
    entityType: "MarketingTarget",
    entityId: result.id,
    beforeData: result.overlapping.length
      ? {
          superseded: result.overlapping.map((r) => ({
            id: r.id,
            value: Number(r.value),
            periodStart: r.periodStart.toISOString().slice(0, 10),
            periodEnd: r.periodEnd.toISOString().slice(0, 10),
          })),
        }
      : undefined,
    afterData: { ...t, keptFromSuperseded: result.kept },
  });
  return result.id;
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
      currency: true,
      scope: true,
      scopeRef: true,
      periodStart: true,
      periodEnd: true,
    },
  });
  if (!row || !Object.values(SETTABLE_METRICS).includes(row.metric as never)) {
    throw new TargetValidationError("That target no longer exists.");
  }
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
    beforeData: {
      metric: row.metric,
      value: Number(row.value),
      currency: row.currency,
      scope: row.scope,
      scopeRef: row.scopeRef,
      periodStart: row.periodStart.toISOString().slice(0, 10),
      periodEnd: row.periodEnd.toISOString().slice(0, 10),
    },
  });
}
