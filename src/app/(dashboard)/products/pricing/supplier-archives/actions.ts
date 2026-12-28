"use server";

/**
 * Supplier listing archive actions: the only callers of the service that
 * hides a listing in a store or puts it back (docs/46 §5.4).
 *
 * Each action checks the write-back permission itself, and the service
 * checks it again along with the flags. A batch is one press by one person.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { requestArchiveApproval } from "@/server/services/pricing/supplier-listing-archive/approval";
import {
  archiveSupplierListingsBatch,
  restoreSupplierListingsBatch,
  type ArchiveBatchResult,
} from "@/server/services/pricing/supplier-listing-archive/archive";
import { ARCHIVE_BATCH_SIZES } from "@/server/services/pricing/supplier-listing-archive/rules";
import { PricingValidationError } from "@/server/services/pricing/validation";

export type SupplierArchiveActionState = { error?: string; ok?: string } | undefined;

const BASE = "/products/pricing/supplier-archives";

/** Only the sizes the page offers; anything else is the smallest. */
function batchSize(value: FormDataEntryValue | null): number {
  const parsed = Number(value);
  return (ARCHIVE_BATCH_SIZES as readonly number[]).includes(parsed)
    ? parsed
    : ARCHIVE_BATCH_SIZES[0];
}

function describe(result: ArchiveBatchResult, verb: { done: string; there: string }): string {
  const n = (value: number) => value.toLocaleString("en-CA");
  const parts = [
    `${n(result.written)} ${result.written === 1 ? "listing" : "listings"} ${verb.done}`,
  ];
  if (result.alreadyThere > 0) parts.push(`${n(result.alreadyThere)} ${verb.there}`);
  if (result.skipped > 0) parts.push(`${n(result.skipped)} skipped`);
  if (result.refused > 0) parts.push(`${n(result.refused)} refused`);
  if (result.failed > 0) parts.push(`${n(result.failed)} failed`);
  return `${parts.join(", ")}.${result.stopped ? ` ${result.stopped}` : ""}`;
}

function actionError(error: unknown): SupplierArchiveActionState {
  if (error instanceof PricingValidationError) return { error: error.message };
  throw error;
}

export async function archiveSupplierListingsBatchAction(
  _previous: SupplierArchiveActionState,
  formData: FormData,
): Promise<SupplierArchiveActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  // An unticked form is a mis-click, not a decision.
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this hides live listings in the store." };
  }
  try {
    const result = await archiveSupplierListingsBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: batchSize(formData.get("batchSize")),
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describe(result, {
      done: "hidden",
      there: "found already hidden by an earlier attempt",
    });
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}

export async function restoreSupplierListingsBatchAction(
  _previous: SupplierArchiveActionState,
  formData: FormData,
): Promise<SupplierArchiveActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this changes live listings in the store." };
  }
  try {
    const result = await restoreSupplierListingsBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: batchSize(formData.get("batchSize")),
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describe(result, { done: "put back", there: "already as they were" });
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Asks for approval to hide an update's off-list listings. It writes an
 * Approval row and nothing else: the decision is made on the Approvals page,
 * and no listing changes until a batch is then started here.
 */
export async function requestSupplierListingArchiveApprovalAction(
  _previous: SupplierArchiveActionState,
  formData: FormData,
): Promise<SupplierArchiveActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  try {
    await requestArchiveApproval({ updateId, actorUserId: user.id });
    revalidatePath(`${BASE}/${updateId}`);
    revalidatePath("/approvals");
    return { ok: "Approval has been asked for. It is decided on the Approvals page." };
  } catch (error) {
    return actionError(error);
  }
}
