"use server";

/**
 * Supplier product create actions: the only callers of the service that
 * creates a supplier's new product in a store (docs/46 §5.5).
 *
 * Each action checks the write-back permission itself, and the service
 * checks it again along with the flags. A batch is one press by one person.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { requestCreateApproval } from "@/server/services/pricing/supplier-product-create/approval";
import {
  createSupplierProductsBatch,
  type CreateBatchResult,
} from "@/server/services/pricing/supplier-product-create/create";
import { CREATE_BATCH_SIZES } from "@/server/services/pricing/supplier-product-create/rules";
import {
  fileSupplierProductsBatch,
  type FilingBatchResult,
} from "@/server/services/pricing/supplier-product-filing/file";
import { FILING_BATCH_SIZES } from "@/server/services/pricing/supplier-product-filing/file-read";
import { PricingValidationError } from "@/server/services/pricing/validation";

export type SupplierCreateActionState = { error?: string; ok?: string } | undefined;

const BASE = "/products/pricing/supplier-new-products";

/** Only the sizes the page offers; anything else is the smallest. */
function batchSize(value: FormDataEntryValue | null): number {
  const parsed = Number(value);
  return (CREATE_BATCH_SIZES as readonly number[]).includes(parsed)
    ? parsed
    : CREATE_BATCH_SIZES[0];
}

function describe(result: CreateBatchResult): string {
  const n = (value: number) => value.toLocaleString("en-CA");
  const parts = [`${n(result.created)} ${result.created === 1 ? "product" : "products"} created`];
  if (result.alreadyThere > 0) {
    parts.push(`${n(result.alreadyThere)} found already created by an earlier attempt`);
  }
  if (result.refused > 0) parts.push(`${n(result.refused)} refused`);
  if (result.failed > 0) parts.push(`${n(result.failed)} failed`);
  return `${parts.join(", ")}.${result.stopped ? ` ${result.stopped}` : ""}`;
}

function actionError(error: unknown): SupplierCreateActionState {
  if (error instanceof PricingValidationError) return { error: error.message };
  throw error;
}

export async function createSupplierProductsBatchAction(
  _previous: SupplierCreateActionState,
  formData: FormData,
): Promise<SupplierCreateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  // An unticked form is a mis-click, not a decision.
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this creates products in the store." };
  }
  try {
    const result = await createSupplierProductsBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: batchSize(formData.get("batchSize")),
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describe(result);
    return result.failed > 0 || result.stopKind === "unclear"
      ? { error: message }
      : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Asks for approval to create an update's new products. It writes an
 * Approval row and nothing else: the decision is made on the Approvals page,
 * and nothing is created until a batch is then started here.
 */
export async function requestSupplierProductCreateApprovalAction(
  _previous: SupplierCreateActionState,
  formData: FormData,
): Promise<SupplierCreateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  try {
    await requestCreateApproval({ updateId, actorUserId: user.id });
    revalidatePath(`${BASE}/${updateId}`);
    revalidatePath("/approvals");
    return { ok: "Approval has been asked for. It is decided on the Approvals page." };
  } catch (error) {
    return actionError(error);
  }
}

function describeFiling(result: FilingBatchResult): string {
  const n = (value: number) => value.toLocaleString("en-CA");
  const parts = [`${n(result.filed)} ${result.filed === 1 ? "product" : "products"} filed`];
  if (result.alreadyFiled > 0) parts.push(`${n(result.alreadyFiled)} already in a category`);
  if (result.skipped > 0) parts.push(`${n(result.skipped)} left alone`);
  if (result.failed > 0) parts.push(`${n(result.failed)} failed`);
  return `${parts.join(", ")}.${result.stopped ? ` ${result.stopped}` : ""}`;
}

/**
 * Files the next products this update created under a store category. It
 * changes the category of products in the store and nothing else of them.
 */
export async function fileSupplierProductsBatchAction(
  _previous: SupplierCreateActionState,
  formData: FormData,
): Promise<SupplierCreateActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const updateId = String(formData.get("updateId") ?? "");
  // An unticked form is a mis-click, not a decision.
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this changes products in the store." };
  }
  const size = Number(formData.get("batchSize"));
  try {
    const result = await fileSupplierProductsBatch({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      batchSize: (FILING_BATCH_SIZES as readonly number[]).includes(size)
        ? size
        : FILING_BATCH_SIZES[0],
    });
    revalidatePath(`${BASE}/${updateId}`);
    const message = describeFiling(result);
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    return actionError(error);
  }
}
