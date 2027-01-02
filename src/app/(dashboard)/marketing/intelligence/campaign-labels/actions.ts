"use server";

/**
 * Labelling campaigns brand or non-brand (MI-04g, docs/49 §17). Writes only
 * the campaigns' brand class and the audit log. Needs
 * `marketing.manage_targets`, checked here whatever the page showed.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  BrandLabelError,
  setCampaignBrandClasses,
} from "@/server/services/marketing-intelligence/brand";

import { LABELS_FLASH_COOKIE } from "./flash";

const BASE = "/marketing/intelligence/campaign-labels";

export async function saveCampaignLabelsAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeId = String(form.get("storeId") ?? "");
  // Each row sends the label chosen and the label the page showed (`was`),
  // so only rows the person changed count, and a stale page is caught.
  const labels: { adCampaignId: string; brandClass: string; was: string }[] = [];
  for (const [key, value] of form.entries()) {
    if (key.startsWith("label:") && typeof value === "string") {
      const id = key.slice("label:".length);
      const was = form.get(`was:${id}`);
      labels.push({ adCampaignId: id, brandClass: value, was: typeof was === "string" ? was : "" });
    }
  }
  let outcome: { ok?: string; error?: string };
  try {
    const changed = await setCampaignBrandClasses({ actorUserId: user.id, storeId, labels });
    outcome = {
      ok: changed
        ? `${changed} campaign label${changed === 1 ? "" : "s"} saved.`
        : "No label changed.",
    };
  } catch (error) {
    if (!(error instanceof BrandLabelError)) throw error;
    outcome = { error: error.message };
  }
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(LABELS_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
    httpOnly: true,
    sameSite: "lax",
    path: BASE,
    maxAge: 60,
  });
  revalidatePath(BASE);
  revalidatePath("/marketing/intelligence");
  redirect(`${BASE}?${new URLSearchParams({ store: storeId, m: id })}`);
}
