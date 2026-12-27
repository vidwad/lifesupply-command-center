"use server";

/**
 * Supplier price send actions: the only callers of the service that changes
 * a listing's regular price in a store (docs/46 §5).
 *
 * Each action checks the write-back permission itself, and the service
 * checks it again along with the flags. A batch is one press by one person.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { requestSendApproval } from "@/server/services/pricing/supplier-price-send/approval";
import { parseBatchSize } from "@/server/services/pricing/supplier-price-send/rules";
import {
  rollbackSupplierPriceBatch,
  sendSupplierPriceBatch,
  type BatchResult,
} from "@/server/services/pricing/supplier-price-send/send";
import { PricingValidationError } from "@/server/services/pricing/validation";

export type SupplierSendActionState = { error?: string; ok?: string } | undefined;

const BASE = "/products/pricing/supplier-sends";

const count = (n: number, one: string, many: string): string =>
  `${n.toLocaleString("en-CA")} ${n === 1 ? one : many}`;

function describe(result: BatchResult, verb: { done: string; there: string }): string {
  const parts = [`${count(result.written, "price", "prices")} ${verb.done}`];
  if (result.alreadyThere > 0)
    parts.push(`${result.alreadyThere.toLocaleString("en-CA")} ${verb.there}`);
  if (result.skipped > 0) parts.push(`${result.skipped.toLocaleString("en-CA")} skipped`);
  if (result.refused > 0) parts.push(`${result.refused.toLocaleString("en-CA")} refused`);
  if (result.failed > 0) parts.push(`${result.failed.toLocaleString("en-CA")} failed`);
  return `${parts.join(", ")}.${result.stopped ? ` ${result.stopped}` : ""}`;
}

function actionError(error: unknown): SupplierSendActionState {
  if (error instanceof PricingValidationError) return { error: error.message };
  throw error;
}

export async function sendSupplierPriceBatchAction(
  _previous: SupplierSendActionState,
  formData: FormData,
): Promise<SupplierSendActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  // The operator must tick that this changes live prices: an unticked form
  // is a mis-click, not a decision.
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this changes live prices in the store." };
  }
  try {
    const result = await sendSupplierPriceBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: parseBatchSize(formData.get("batchSize")),
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describe(result, {
      done: "sent to the store",
      there: "already at the new price",
    });
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}

export async function rollbackSupplierPriceBatchAction(
  _previous: SupplierSendActionState,
  formData: FormData,
): Promise<SupplierSendActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this changes live prices in the store." };
  }
  try {
    const result = await rollbackSupplierPriceBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: parseBatchSize(formData.get("batchSize")),
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describe(result, { done: "put back", there: "already at the earlier price" });
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Asks for approval to send an update's prices to its store. It writes an
 * Approval row and nothing else: the decision is made on the Approvals page,
 * and no price moves until a batch is then started here.
 */
export async function requestSupplierPriceSendApprovalAction(
  _previous: SupplierSendActionState,
  formData: FormData,
): Promise<SupplierSendActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  try {
    await requestSendApproval({ updateId, actorUserId: user.id });
    revalidatePath(`${BASE}/${updateId}`);
    revalidatePath("/approvals");
    return { ok: "Approval has been asked for. It is decided on the Approvals page." };
  } catch (error) {
    return actionError(error);
  }
}
