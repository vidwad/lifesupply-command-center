"use server";

/**
 * Marketing costs other than media (MI-04j, docs/49 §22). Record an entry or
 * void one. Each action writes only `marketing_expenses` and the audit log,
 * and needs `marketing.manage_targets`, checked here on the server whatever
 * the page showed.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  ExpenseValidationError,
  recordMarketingExpense,
  voidMarketingExpense,
} from "@/server/services/marketing-intelligence/expenses";

import { EXPENSES_FLASH_COOKIE } from "./flash";

const BASE = "/marketing/intelligence/expenses";

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

async function back(storeId: string, outcome: { ok?: string; error?: string }): Promise<never> {
  const params = new URLSearchParams();
  if (storeId) params.set("store", storeId);
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(EXPENSES_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
    httpOnly: true,
    sameSite: "lax",
    path: BASE,
    maxAge: 60,
  });
  params.set("m", id);
  revalidatePath(BASE);
  revalidatePath("/marketing/intelligence");
  redirect(`${BASE}?${params.toString()}`);
}

export async function recordExpenseAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeId = text(form, "storeId");
  let outcome: { ok?: string; error?: string };
  try {
    await recordMarketingExpense({
      actorUserId: user.id,
      input: {
        storeId,
        category: text(form, "category"),
        amount: text(form, "amount"),
        currency: text(form, "currency") || null,
        includesMedia: text(form, "includesMedia") === "on",
        periodStart: text(form, "periodStart"),
        periodEnd: text(form, "periodEnd"),
        note: text(form, "note") || null,
      },
    });
    outcome = {
      ok:
        text(form, "category") === "complete"
          ? "Recorded: the costs entered for those dates are all there were."
          : "Cost recorded. It counts pro rata by day for the dates it covers.",
    };
  } catch (error) {
    if (!(error instanceof ExpenseValidationError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeId, outcome);
}

export async function voidExpenseAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeId = text(form, "storeId");
  let outcome: { ok?: string; error?: string };
  try {
    await voidMarketingExpense({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      id: text(form, "id"),
    });
    outcome = { ok: "Entry voided. It no longer counts and stays in the list of voided entries." };
  } catch (error) {
    if (!(error instanceof ExpenseValidationError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeId, outcome);
}
