"use server";

/**
 * Product tiers (MI-04h, docs/49 §18): propose a tier, approve or reject a
 * proposal. Each writes only `product_tiers` and the audit log, and needs
 * `marketing.manage_targets`, checked here whatever the page showed.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { decideTier, proposeTier, TierError } from "@/server/services/marketing-intelligence/tiers";

import { TIERS_FLASH_COOKIE } from "./flash";

const BASE = "/marketing/intelligence/tiers";

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

async function back(form: FormData, outcome: { ok?: string; error?: string }): Promise<never> {
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(TIERS_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
    httpOnly: true,
    sameSite: "lax",
    path: BASE,
    maxAge: 60,
  });
  revalidatePath(BASE);
  const params = new URLSearchParams({ store: text(form, "storeId"), m: id });
  const q = text(form, "q");
  if (q) params.set("q", q);
  redirect(`${BASE}?${params}`);
}

export async function proposeTierAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  let outcome: { ok?: string; error?: string };
  try {
    await proposeTier({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      productId: text(form, "productId"),
      tier: text(form, "tier"),
      reason: text(form, "reason") || null,
    });
    outcome = { ok: "Tier proposed. It counts once someone else approves it." };
  } catch (error) {
    if (!(error instanceof TierError)) throw error;
    outcome = { error: error.message };
  }
  return back(form, outcome);
}

export async function decideTierAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const decision = text(form, "decision") === "approve" ? "approve" : "reject";
  let outcome: { ok?: string; error?: string };
  try {
    await decideTier({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      tierId: text(form, "tierId"),
      decision,
      note: text(form, "note") || null,
    });
    outcome = { ok: decision === "approve" ? "Tier approved." : "Proposal rejected." };
  } catch (error) {
    if (!(error instanceof TierError)) throw error;
    outcome = { error: error.message };
  }
  return back(form, outcome);
}
