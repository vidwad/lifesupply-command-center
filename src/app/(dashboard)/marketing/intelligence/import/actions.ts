"use server";

/**
 * Marketing Intelligence imports (MI-01b, docs/49 §8). Record an advertising
 * account, upload a platform's campaign export, confirm or discard the
 * preview, reverse a confirmed import. Every action writes only the Marketing
 * Intelligence tables and the audit log; none calls a platform.
 *
 * Needs marketing.view and admin.manage_integrations, checked here on the
 * server for every action, whatever the page showed.
 */
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { PermissionDeniedError, requirePermission } from "@/server/permissions";
import {
  confirmAdImport,
  createAdAccount,
  discardAdImport,
  reverseAdImport,
  stageAdImport,
} from "@/server/services/marketing-intelligence/import";

const BASE = "/marketing/intelligence/import";

async function requireImporter() {
  const user = await requirePermission(PERMISSIONS.MARKETING_VIEW);
  if (!user.permissions.includes(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS)) {
    throw new PermissionDeniedError(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  }
  return user;
}

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

function back(params: Record<string, string>): never {
  const query = new URLSearchParams(params).toString();
  revalidatePath(BASE);
  revalidatePath("/marketing/intelligence");
  redirect(query ? `${BASE}?${query}` : BASE);
}

export async function createAdAccountAction(form: FormData): Promise<void> {
  const user = await requireImporter();
  const result = await createAdAccount({
    actorUserId: user.id,
    storeId: text(form, "storeId"),
    platform: text(form, "platform"),
    externalId: text(form, "externalId"),
    name: text(form, "name") || null,
    currency: text(form, "currency"),
    timeZone: text(form, "timeZone") || null,
  });
  back(result.ok ? { ok: "Account recorded." } : { error: result.error });
}

export async function stageAdImportAction(form: FormData): Promise<void> {
  const user = await requireImporter();
  const file = form.get("file");
  if (!(file instanceof File) || file.size === 0)
    back({ error: "Choose the export file to upload." });
  const order = text(form, "slashDateOrder");
  const result = await stageAdImport({
    actorUserId: user.id,
    adAccountId: text(form, "adAccountId"),
    fileName: (file as File).name,
    bytes: Buffer.from(await (file as File).arrayBuffer()),
    slashDateOrder: order === "MDY" || order === "DMY" ? order : undefined,
  });
  back(result.ok ? { run: result.runId } : { error: result.error });
}

export async function confirmAdImportAction(form: FormData): Promise<void> {
  const user = await requireImporter();
  const runId = text(form, "runId");
  const result = await confirmAdImport({ actorUserId: user.id, runId });
  back(
    result.ok
      ? { ok: "Import confirmed: its figures now count." }
      : { error: result.error, run: runId },
  );
}

export async function discardAdImportAction(form: FormData): Promise<void> {
  const user = await requireImporter();
  const result = await discardAdImport({ actorUserId: user.id, runId: text(form, "runId") });
  back(result.ok ? { ok: "Import discarded; nothing was counted." } : { error: result.error });
}

export async function reverseAdImportAction(form: FormData): Promise<void> {
  const user = await requireImporter();
  const result = await reverseAdImport({
    actorUserId: user.id,
    runId: text(form, "runId"),
    reason: text(form, "reason"),
  });
  back(
    result.ok
      ? {
          ok: "Import reversed: its figures no longer count; earlier imports of those days count again.",
        }
      : { error: result.error },
  );
}
