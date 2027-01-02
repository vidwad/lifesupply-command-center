/**
 * Marketing costs other than media (MI-04j, docs/49 §22): agency fees,
 * creative, tools and other marketing, entered by hand per store over dates,
 * and a person's explicit "confirmed none" for dates with no such cost.
 * Writes only `marketing_expenses` and the audit log; calls no platform,
 * store or model. An entry is voided, never deleted.
 *
 * For a period, entries count pro rata by day (a month's agency fee of 3,100
 * over 31 days is 100 a day). The total is withheld, never shown as zero,
 * unless entries (or a "confirmed none") cover every day of the period: "none
 * entered" is unknown, "confirmed none" is a zero (docs/49 §4). Amounts are
 * added only in one currency, and an entry that includes media passed through
 * by an agency withholds the total, since adding it to imported spend would
 * count that media twice.
 *
 * Permission (`marketing.manage_targets`) is checked by the caller. An entry
 * a Super Admin made is voided only by a Super Admin.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import {
  actual,
  estimate,
  marketingCostRatio,
  missing,
  notConnected,
  sumOf,
  type Figure,
} from "@/server/services/product-intelligence/metrics";
import { mayChangeWorkOf } from "@/server/services/super-admin";

import { isIsoDay } from "./period";

export const EXPENSE_CATEGORIES = {
  agency: "Agency and management fees",
  creative: "Creative and production",
  tools: "Tools and software",
  other: "Other marketing",
  none: "Confirmed none for these dates",
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;

/** The ISO 4217 code for "no currency", kept on a "confirmed none" entry. */
export const NO_CURRENCY = "XXX";

const MAX_AMOUNT = 100_000_000;
const MAX_PERIOD_DAYS = 366;
const DAY_MS = 86_400_000;
const day = (iso: string) => new Date(iso + "T00:00:00Z");

export class ExpenseValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ExpenseValidationError";
  }
}

export type ExpenseInput = {
  storeId: string;
  category: string;
  amount: string;
  currency: string | null;
  includesMedia: boolean;
  periodStart: string;
  periodEnd: string;
  note: string | null;
};

export type ValidExpense = {
  storeId: string;
  category: ExpenseCategory;
  amount: number;
  currency: string;
  includesMedia: boolean;
  periodStart: string;
  periodEnd: string;
  note: string | null;
};

/** Pure: the input checked and normalised, or a reason in plain words. */
export function validateExpenseInput(input: ExpenseInput): ValidExpense {
  if (!Object.hasOwn(EXPENSE_CATEGORIES, input.category)) {
    throw new ExpenseValidationError(
      "Choose agency fees, creative, tools, other marketing, or confirmed none.",
    );
  }
  const category = input.category as ExpenseCategory;
  const none = category === "none";
  const raw = input.amount.trim().replace(/,/g, "");
  let amount: number;
  if (none) {
    if (raw && !/^0+(\.0+)?$/.test(raw)) {
      throw new ExpenseValidationError(
        "A confirmation of no costs carries no amount; leave it empty or 0.",
      );
    }
    if (input.includesMedia) {
      throw new ExpenseValidationError("A confirmation of no costs includes no media.");
    }
    amount = 0;
  } else {
    amount = /^\d+(\.\d{1,4})?$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      throw new ExpenseValidationError(
        "The amount must be positive, with up to four decimals. To record that there were no costs, choose confirmed none.",
      );
    }
  }
  const currency = none ? NO_CURRENCY : input.currency?.trim().toUpperCase() || "";
  if (!none && !/^[A-Z]{3}$/.test(currency)) {
    throw new ExpenseValidationError("Give the amount's currency (for example CAD).");
  }
  if (!isIsoDay(input.periodStart) || !isIsoDay(input.periodEnd)) {
    throw new ExpenseValidationError("Give the first and last day the cost covers, as dates.");
  }
  const span = (Date.parse(input.periodEnd) - Date.parse(input.periodStart)) / DAY_MS + 1;
  if (span < 1) throw new ExpenseValidationError("The last day must be on or after the first.");
  if (span > MAX_PERIOD_DAYS) {
    throw new ExpenseValidationError(
      "An entry covers at most a year; enter each year (or month) on its own.",
    );
  }
  return {
    storeId: input.storeId,
    category,
    amount,
    currency,
    includesMedia: !none && input.includesMedia,
    periodStart: input.periodStart,
    periodEnd: input.periodEnd,
    note: input.note?.trim().slice(0, 500) || null,
  };
}

/**
 * Records an entry. A "confirmed none" cannot overlap a cost for the same
 * store, nor a cost a "confirmed none": one of them would be wrong, so the
 * person voids it first. The check and the write share one serializable
 * transaction, so two entries saved at once cannot both slip past it.
 */
export async function recordMarketingExpense(args: {
  actorUserId: string;
  input: ExpenseInput;
}): Promise<string> {
  const e = validateExpenseInput(args.input);
  const store = await prisma.store.count({ where: { id: e.storeId } });
  if (!store) throw new ExpenseValidationError("That store no longer exists.");
  const start = day(e.periodStart);
  const end = day(e.periodEnd);
  const none = e.category === "none";

  const id = await prisma
    .$transaction(
      async (tx) => {
        const clash = await tx.marketingExpense.findFirst({
          where: {
            storeId: e.storeId,
            voidedAt: null,
            periodStart: { lte: end },
            periodEnd: { gte: start },
            category: none ? { not: "none" } : "none",
          },
          select: { periodStart: true, periodEnd: true },
        });
        if (clash) {
          const dates = `${clash.periodStart.toISOString().slice(0, 10)} to ${clash.periodEnd.toISOString().slice(0, 10)}`;
          throw new ExpenseValidationError(
            none
              ? `A cost is entered for ${dates}, which these dates overlap. Void it first if it was a mistake.`
              : `No costs were confirmed for ${dates}, which these dates overlap. Void that confirmation first.`,
          );
        }
        const created = await tx.marketingExpense.create({
          data: {
            storeId: e.storeId,
            category: e.category,
            amount: e.amount,
            currency: e.currency,
            includesMedia: e.includesMedia,
            periodStart: start,
            periodEnd: end,
            note: e.note,
            createdById: args.actorUserId,
          },
          select: { id: true },
        });
        return created.id;
      },
      { isolationLevel: "Serializable" },
    )
    .catch((error: unknown) => {
      if (error instanceof ExpenseValidationError) throw error;
      if ((error as { code?: string })?.code === "P2034") {
        throw new ExpenseValidationError(
          "Someone entered a cost here at the same moment. Look again and retry.",
        );
      }
      throw error;
    });

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.expense_recorded",
    entityType: "MarketingExpense",
    entityId: id,
    afterData: e,
  });
  return id;
}

/** Voids an entry: it stops counting and keeps its row. */
export async function voidMarketingExpense(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  id: string;
}): Promise<void> {
  const row = await prisma.marketingExpense.findUnique({
    where: { id: args.id },
    select: {
      id: true,
      storeId: true,
      category: true,
      amount: true,
      currency: true,
      periodStart: true,
      periodEnd: true,
      createdById: true,
      voidedAt: true,
    },
  });
  if (!row) throw new ExpenseValidationError("That entry no longer exists.");
  if (row.voidedAt) throw new ExpenseValidationError("That entry is already void.");
  if (!(await mayChangeWorkOf(args.actorPermissions, [row.createdById]))) {
    throw new ExpenseValidationError(
      "A Super Admin made this entry, so only a Super Admin can void it.",
    );
  }
  const voided = await prisma.marketingExpense.updateMany({
    where: { id: row.id, voidedAt: null },
    data: { voidedAt: new Date(), voidedById: args.actorUserId },
  });
  if (voided.count !== 1) throw new ExpenseValidationError("That entry changed a moment ago.");
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.expense_voided",
    entityType: "MarketingExpense",
    entityId: row.id,
    beforeData: {
      storeId: row.storeId,
      category: row.category,
      amount: Number(row.amount),
      currency: row.currency,
      periodStart: row.periodStart.toISOString().slice(0, 10),
      periodEnd: row.periodEnd.toISOString().slice(0, 10),
    },
  });
}

/** The store's entries, current and voided, newest dates first. */
export async function listStoreExpenses(storeId: string) {
  const [current, voided] = await Promise.all([
    prisma.marketingExpense.findMany({
      where: { storeId, voidedAt: null },
      orderBy: [{ periodStart: "desc" }, { createdAt: "desc" }],
      take: 200,
    }),
    prisma.marketingExpense.findMany({
      where: { storeId, voidedAt: { not: null } },
      orderBy: [{ voidedAt: "desc" }],
      take: 50,
    }),
  ]);
  const rows = [...current, ...voided];
  const userIds = [
    ...new Set(
      rows.flatMap((r) => [r.createdById, r.voidedById]).filter((id): id is string => !!id),
    ),
  ];
  const users = userIds.length
    ? await prisma.user.findMany({
        where: { id: { in: userIds } },
        select: { id: true, name: true },
      })
    : [];
  const userName = new Map(users.map((u) => [u.id, u.name ?? "A user with no name"]));
  const who = (id: string | null) => (id ? (userName.get(id) ?? "Former user") : "Unknown");
  const shape = (r: (typeof rows)[number]) => ({
    id: r.id,
    category: r.category,
    categoryLabel: EXPENSE_CATEGORIES[r.category as ExpenseCategory] ?? r.category,
    amount: Number(r.amount),
    currency: r.currency,
    includesMedia: r.includesMedia,
    periodStart: r.periodStart.toISOString().slice(0, 10),
    periodEnd: r.periodEnd.toISOString().slice(0, 10),
    note: r.note,
    createdBy: who(r.createdById),
    createdAt: r.createdAt,
    voidedAt: r.voidedAt,
    voidedBy: r.voidedAt ? who(r.voidedById) : null,
  });
  return { current: current.map(shape), voided: voided.map(shape) };
}

export type ExpenseRow = {
  category: string;
  amount: number;
  currency: string;
  includesMedia: boolean;
  periodStart: Date;
  periodEnd: Date;
};

/** The store's entries overlapping the period that count (not void). */
export async function expensesInPeriod(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<ExpenseRow[]> {
  const rows = await prisma.marketingExpense.findMany({
    where: {
      storeId: input.storeId,
      voidedAt: null,
      periodStart: { lte: day(input.to) },
      periodEnd: { gte: day(input.from) },
    },
    select: {
      category: true,
      amount: true,
      currency: true,
      includesMedia: true,
      periodStart: true,
      periodEnd: true,
    },
    orderBy: { periodStart: "asc" },
    take: 1000,
  });
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

export const OTHER_MARKETING_NOTE = "Entered by hand on the marketing costs page";

/**
 * Pure: other marketing costs for the period in one currency, pro rata by
 * day. Unavailable, with the reason, unless entries cover every day of the
 * period, all in that currency, none including media.
 */
export function otherMarketingFigure(
  rows: readonly ExpenseRow[],
  period: { from: string; to: string; currency: string },
): Figure {
  const start = day(period.from).getTime();
  const end = day(period.to).getTime();
  const periodDays = Math.round((end - start) / DAY_MS) + 1;
  const covered = new Set<number>();
  let amount = 0;
  let prorated = false;
  const otherCurrencies = new Set<string>();
  let withMedia = false;
  for (const row of rows) {
    const rowStart = row.periodStart.getTime();
    const rowEnd = row.periodEnd.getTime();
    const a = Math.max(start, rowStart);
    const b = Math.min(end, rowEnd);
    if (b < a) continue;
    for (let t = a; t <= b; t += DAY_MS) covered.add(t);
    if (row.category === "none") continue;
    if (row.currency.toUpperCase() !== period.currency.toUpperCase()) {
      otherCurrencies.add(row.currency.toUpperCase());
      continue;
    }
    if (row.includesMedia) withMedia = true;
    const rowDays = Math.round((rowEnd - rowStart) / DAY_MS) + 1;
    const overlap = Math.round((b - a) / DAY_MS) + 1;
    if (overlap < rowDays) prorated = true;
    amount += (row.amount * overlap) / rowDays;
  }
  if (covered.size === 0) {
    return notConnected("No other marketing costs are entered for these dates");
  }
  if (covered.size < periodDays) {
    return missing(
      `Other marketing costs are entered for ${covered.size} of the period's ${periodDays} days; confirm none for days with no cost`,
    );
  }
  if (otherCurrencies.size) {
    return missing(
      `An entry is in ${[...otherCurrencies].join(", ")}; amounts in another currency than ${period.currency} are not added`,
    );
  }
  if (withMedia) {
    return missing(
      "An entry includes media passed through by an agency; adding it to imported spend would count that media twice. Enter the fee on its own",
    );
  }
  const value = Math.round(amount * 100) / 100;
  return prorated
    ? estimate(value, [OTHER_MARKETING_NOTE, "Pro rata by day over each entry's dates"])
    : actual(value, [OTHER_MARKETING_NOTE]);
}

/**
 * Pure: all-in marketing (media spend plus other costs) and its ratio to net
 * sales. The ratio follows the same rules as TACoS: when TACoS is withheld
 * (spend or sales not whole for the period), so is this, for the same reason.
 */
export function allInMarketing(input: {
  mediaSpend: Figure;
  otherMarketing: Figure;
  netSales: Figure;
  tacos: Figure;
}): { total: Figure; ratio: Figure } {
  const total = sumOf([input.mediaSpend, input.otherMarketing]);
  const ratio =
    input.tacos.kind === "unavailable"
      ? input.tacos
      : total.kind === "unavailable"
        ? total
        : marketingCostRatio(total, input.netSales);
  return { total, ratio };
}
