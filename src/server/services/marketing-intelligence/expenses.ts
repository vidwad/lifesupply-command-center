/**
 * Marketing costs other than media (MI-04j, docs/49 §22): agency fees,
 * creative, tools and other marketing, entered by hand per store over dates,
 * and a person's explicit "confirmed complete" for dates: the costs entered
 * for those dates, possibly none, are all there were. Writes only
 * `marketing_expenses` and the audit log; calls no platform, store or model.
 * An entry is voided, never deleted.
 *
 * For a period, entries count pro rata by day (a month's agency fee of 3,100
 * over 31 days is 100 a day). The total is withheld, never shown as a number,
 * unless "confirmed complete" covers every day of the period: an entered cost
 * alone does not say that nothing else was spent, and no entry is unknown,
 * not zero (docs/49 §4). Amounts are added only in one currency, and an entry
 * that includes media passed through by an agency withholds the total, since
 * adding it to imported spend would count that media twice.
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
  complete: "Confirmed complete for these dates (no other costs)",
} as const;
export type ExpenseCategory = keyof typeof EXPENSE_CATEGORIES;

/** The ISO 4217 code for "no currency", kept on a "confirmed complete" entry. */
export const NO_CURRENCY = "XXX";

const MAX_AMOUNT = 100_000_000;
const MAX_PERIOD_ROWS = 1000;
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
      "Choose agency fees, creative, tools, other marketing, or confirmed complete.",
    );
  }
  const category = input.category as ExpenseCategory;
  const none = category === "complete";
  const typed = input.amount.trim();
  // A comma only as a thousands separator ("2,500.00"); "2,50" is refused,
  // never read as 250.
  const raw = /^\d{1,3}(,\d{3})+(\.\d{1,4})?$/.test(typed) ? typed.replace(/,/g, "") : typed;
  let amount: number;
  if (none) {
    if (raw && !/^0+(\.0+)?$/.test(raw)) {
      throw new ExpenseValidationError(
        "A confirmation carries no amount; enter each cost on its own and leave this empty.",
      );
    }
    if (input.includesMedia) {
      throw new ExpenseValidationError("A confirmation includes no media.");
    }
    amount = 0;
  } else {
    amount = /^\d+(\.\d{1,4})?$/.test(raw) ? Number(raw) : NaN;
    if (!Number.isFinite(amount) || amount <= 0 || amount > MAX_AMOUNT) {
      throw new ExpenseValidationError(
        "The amount must be positive, with a point for decimals (up to four) and commas only between thousands. To record that there were no costs, choose confirmed complete.",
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
 * Records an entry. The same entry twice (kind, amount, currency and dates)
 * is refused, so one invoice is not counted twice; the check and the write
 * share one serializable transaction, so two saves at once cannot both pass.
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

  const id = await prisma
    .$transaction(
      async (tx) => {
        const same = await tx.marketingExpense.findFirst({
          where: {
            storeId: e.storeId,
            voidedAt: null,
            category: e.category,
            amount: e.amount,
            currency: e.currency,
            periodStart: start,
            periodEnd: end,
          },
          select: { id: true },
        });
        if (same) {
          throw new ExpenseValidationError(
            e.category === "complete"
              ? "These dates are already confirmed complete."
              : "The same cost is already entered for these dates. If there really were two, enter them as one total with a note.",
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
      includesMedia: true,
      note: true,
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
      includesMedia: row.includesMedia,
      note: row.note,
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
    take: MAX_PERIOD_ROWS + 1,
  });
  // A total over a cut-off list would be short, so more than this is a failed read.
  if (rows.length > MAX_PERIOD_ROWS) {
    throw new Error(`More than ${MAX_PERIOD_ROWS} marketing cost entries overlap the period`);
  }
  return rows.map((r) => ({ ...r, amount: Number(r.amount) }));
}

export const OTHER_MARKETING_NOTE = "Entered by hand on the marketing costs page";

/**
 * Pure: other marketing costs for the period in one currency, pro rata by
 * day. Unavailable, with the reason, unless "confirmed complete" covers every
 * day of the period and the entries are all in that currency, none including
 * media.
 */
export function otherMarketingFigure(
  rows: readonly ExpenseRow[],
  period: { from: string; to: string; currency: string },
): Figure {
  const start = day(period.from).getTime();
  const end = day(period.to).getTime();
  const periodDays = Math.round((end - start) / DAY_MS) + 1;
  const covered = new Set<number>();
  let costs = 0;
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
    if (row.category === "complete") {
      for (let t = a; t <= b; t += DAY_MS) covered.add(t);
      continue;
    }
    costs += 1;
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
    return costs === 0
      ? notConnected("No other marketing costs are entered for these dates")
      : missing(
          "Costs are entered, but no one has confirmed they are all the costs for these dates",
        );
  }
  if (covered.size < periodDays) {
    return missing(
      `Costs are confirmed complete for ${covered.size} of the period's ${periodDays} days`,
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
 * sales. The total needs spend for every day of the period, since other
 * costs cover every day; the ratio follows the same rules as TACoS: when
 * TACoS is withheld (spend or sales not whole for the period), so is this,
 * for the same reason. `excludedCurrencies` names ad accounts left out of
 * the spend because they report in another currency.
 */
export function allInMarketing(input: {
  mediaSpend: Figure;
  otherMarketing: Figure;
  netSales: Figure;
  tacos: Figure;
  excludedCurrencies?: readonly string[];
}): { total: Figure; ratio: Figure } {
  const summed =
    input.mediaSpend.kind === "value" && input.mediaSpend.coverage < 1
      ? missing(
          "Advertising spend covers only part of the period; choose a period its imports cover",
        )
      : sumOf([input.mediaSpend, input.otherMarketing]);
  const excluded = input.excludedCurrencies ?? [];
  const total: Figure =
    summed.kind === "value" && excluded.length
      ? {
          ...summed,
          notes: [...summed.notes, `Spend from accounts in ${excluded.join(", ")} is not included`],
        }
      : summed;
  const ratio =
    input.tacos.kind === "unavailable"
      ? input.tacos
      : total.kind === "unavailable"
        ? total
        : marketingCostRatio(total, input.netSales);
  return { total, ratio };
}
