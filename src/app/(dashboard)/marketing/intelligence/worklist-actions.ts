"use server";

/**
 * Turning a worklist item into a Command Center task (MI-04d, docs/49 §14).
 * Writes one task (through the tasks service, which audits it) and nothing
 * else; changes nothing in an advertising account.
 *
 * Needs `marketing.view` and `tasks.create`, checked here. The item is worked
 * out again on the server from the current figures, so a stale or edited
 * form can never create a task for a campaign that no longer calls for one,
 * and a second task is refused while one is open for the same item.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { classifyStoreCampaigns } from "@/server/services/marketing-intelligence/classify-store";
import { resolvePeriod } from "@/server/services/marketing-intelligence/period";
import { storeAdPerformance } from "@/server/services/marketing-intelligence/reads";
import {
  buildWorklist,
  openWorklistTasks,
  WORKLIST_TASK_SOURCE,
} from "@/server/services/marketing-intelligence/worklist";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import { createTask } from "@/server/services/tasks";

import { WORKLIST_FLASH_COOKIE } from "./worklist-flash";

const BASE = "/marketing/intelligence";

async function back(storeId: string, outcome: { ok?: string; error?: string }): Promise<never> {
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(WORKLIST_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
    httpOnly: true,
    sameSite: "lax",
    path: BASE,
    maxAge: 60,
  });
  revalidatePath(BASE);
  redirect(`${BASE}?${new URLSearchParams({ store: storeId, view: "worklist", m: id })}`);
}

export async function createWorklistTaskAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.TASKS_CREATE);
  const storeIdRaw = String(form.get("storeId") ?? "");
  const key = String(form.get("key") ?? "");
  const stores = await listIntelligenceStores();
  const store = stores.find((s) => s.id === storeIdRaw);
  if (!store || !user.permissions.includes(PERMISSIONS.MARKETING_VIEW)) {
    return back(storeIdRaw, { error: "That store or campaign is not available to you." });
  }
  const now = new Date();
  const window = resolvePeriod({ period: "30d" }, now);
  let found: ReturnType<typeof buildWorklist>[number] | undefined;
  try {
    const accounts = await storeAdPerformance({
      storeId: store.id,
      from: window.from,
      to: window.to,
    });
    const { read, byCampaign } = await classifyStoreCampaigns(store.id, now, window, accounts);
    if (!read) throw new Error("classification read failed");
    found = buildWorklist(accounts, byCampaign).find((i) => i.key === key);
  } catch (error) {
    console.warn("marketing-intelligence: worklist task read failed", error);
    return back(store.id, { error: "The figures could not be read just now. Try again shortly." });
  }
  const item = found;
  if (!item) {
    return back(store.id, {
      error: "That campaign no longer calls for attention on the current figures.",
    });
  }
  if ((await openWorklistTasks([item.key])).size > 0) {
    return back(store.id, { error: "A task is already open for this campaign and finding." });
  }
  const spend = item.spend == null ? "unknown" : formatCurrency(item.spend, item.currency);
  await createTask({
    title: `${item.classification.label}: ${item.campaignName}`.slice(0, 200),
    description: [
      `${store.name}, ${item.accountLabel}, campaign ${item.campaignExternalId}.`,
      `Over ${window.from} to ${window.to}: ${item.classification.reason}. Spend ${spend}.`,
      `Suggested next step: ${item.nextStep}`,
      "Raised from the Marketing Intelligence worklist. It changes nothing in the ad account; any change there is made by a person.",
    ]
      .join("\n")
      .slice(0, 2000),
    priority: item.priority,
    createdById: user.id,
    sourceType: WORKLIST_TASK_SOURCE,
    sourceId: item.key,
    metadata: {
      storeId: store.id,
      adCampaignId: item.adCampaignId,
      classification: item.classification.kind,
      window: { from: window.from, to: window.to },
    },
  });
  return back(store.id, { ok: "Task created and assigned to you. It is in Tasks." });
}
