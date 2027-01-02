"use server";

/**
 * Marketing Intelligence targets (MI-04b, docs/49 §12). Set a target or
 * retire one. Each action writes only `marketing_targets` and the audit log,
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
  retireMarketingTarget,
  setMarketingTarget,
  TargetValidationError,
} from "@/server/services/marketing-intelligence/targets-admin";

import { TARGETS_FLASH_COOKIE } from "./flash";

const BASE = "/marketing/intelligence/targets";

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

async function back(storeId: string, outcome: { ok?: string; error?: string }): Promise<never> {
  const params = new URLSearchParams();
  if (storeId) params.set("store", storeId);
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(TARGETS_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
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

export async function setTargetAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeId = text(form, "storeId");
  const scope = text(form, "scope");
  let outcome: { ok?: string; error?: string };
  try {
    await setMarketingTarget({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      input: {
        storeId,
        scope,
        scopeRef:
          scope === "channel"
            ? text(form, "platform")
            : scope === "campaign"
              ? text(form, "campaign")
              : scope === "tier"
                ? text(form, "tier")
                : null,
        metric: text(form, "metric"),
        value: text(form, "value"),
        currency: text(form, "currency") || null,
        periodStart: text(form, "periodStart"),
        periodEnd: text(form, "periodEnd"),
        comment: text(form, "comment") || null,
      },
    });
    outcome = {
      ok: "Target saved. It applies for its dates; the days before and after keep any target it overlapped, and the replaced row is in the history.",
    };
  } catch (error) {
    if (!(error instanceof TargetValidationError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeId, outcome);
}

export async function retireTargetAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeId = text(form, "storeId");
  let outcome: { ok?: string; error?: string };
  try {
    await retireMarketingTarget({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      id: text(form, "id"),
    });
    outcome = { ok: "Target retired. It no longer applies and stays in the history." };
  } catch (error) {
    if (!(error instanceof TargetValidationError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeId, outcome);
}
