"use server";

/**
 * Server actions for publishing Product Studio content to BigCommerce.
 *
 * Separate from actions.ts on purpose: these are the only actions that import
 * the publish service, which two imports down holds the BigCommerce write
 * client. The Studio's review actions and the project page never load it.
 *
 * Every action requires products.approve_bigcommerce_update at this boundary,
 * and the service re-asserts it from the permissions passed in.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { ProductStudioInputError } from "@/server/services/product-studio";
import {
  copyTwinBacklog,
  publishProductStudioProject,
  publishToTwinListing,
  type TwinBacklogResult,
  setAssetUploadMark,
  setDescriptionUploadMark,
  setMainImage,
  type PublishItemResult,
} from "@/server/services/product-studio/publish";

export type PublishActionState =
  | { error?: string; ok?: string; items?: PublishItemResult[] }
  | undefined;

function actionError(error: unknown): PublishActionState {
  if (error instanceof ProductStudioInputError) return { error: error.message };
  throw error;
}

async function requirePublisher() {
  return requirePermission(PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE);
}

export async function setAssetUploadMarkAction(
  _previous: PublishActionState,
  formData: FormData,
): Promise<PublishActionState> {
  const user = await requirePublisher();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await setAssetUploadMark({
      assetId: String(formData.get("assetId") ?? ""),
      actorUserId: user.id,
      actorPermissions: user.permissions,
      marked: formData.get("marked") === "1",
    });
  } catch (error) {
    return actionError(error);
  }
  revalidatePath(`/products/studio/${projectId}`);
  return undefined;
}

export async function setMainImageAction(
  _previous: PublishActionState,
  formData: FormData,
): Promise<PublishActionState> {
  const user = await requirePublisher();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await setMainImage({
      projectId,
      assetId: String(formData.get("mainImageAssetId") ?? "").trim() || null,
      actorUserId: user.id,
      actorPermissions: user.permissions,
    });
  } catch (error) {
    return actionError(error);
  }
  revalidatePath(`/products/studio/${projectId}`);
  return { ok: "Main image choice saved. It is applied on the next publish." };
}

export async function setDescriptionUploadMarkAction(
  _previous: PublishActionState,
  formData: FormData,
): Promise<PublishActionState> {
  const user = await requirePublisher();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await setDescriptionUploadMark({
      projectId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
      marked: formData.get("marked") === "1",
    });
  } catch (error) {
    return actionError(error);
  }
  revalidatePath(`/products/studio/${projectId}`);
  return undefined;
}

export async function publishProjectAction(
  _previous: PublishActionState,
  formData: FormData,
): Promise<PublishActionState> {
  const user = await requirePublisher();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    const result = await publishProductStudioProject({
      projectId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
    });
    revalidatePath(`/products/studio/${projectId}`);
    return result.status === "succeeded"
      ? { ok: result.message, items: result.items }
      : { error: result.message, items: result.items };
  } catch (error) {
    return actionError(error);
  }
}

/**
 * Sends the project's approved content to a linked listing of the same
 * product on another store (2026-12-29). The ticked box records the Super
 * Admin's approval of the same content there, once.
 */
export async function publishToTwinAction(
  _previous: PublishActionState,
  formData: FormData,
): Promise<PublishActionState> {
  const user = await requirePublisher();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    const result = await publishToTwinListing({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      projectId,
      productId: String(formData.get("productId") ?? ""),
      approve: formData.get("approve") === "on",
    });
    revalidatePath(`/products/studio/${projectId}`);
    return result.status === "failed"
      ? { error: result.message, items: result.items }
      : { ok: result.message, items: result.items };
  } catch (error) {
    return actionError(error);
  }
}

export type TwinBacklogActionState =
  | { error?: string; ok?: string; result?: TwinBacklogResult }
  | undefined;

/**
 * Copies the next batch of the backlog to the target store (2026-12-30): each
 * project published to one store and never copied to its listing there. A
 * Super Admin presses each batch and ticks the approval.
 */
export async function copyTwinBacklogAction(
  _previous: TwinBacklogActionState,
  formData: FormData,
): Promise<TwinBacklogActionState> {
  const user = await requirePublisher();
  try {
    const result = await copyTwinBacklog({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      targetStoreId: String(formData.get("storeId") ?? ""),
      limit: Number(formData.get("limit")),
      approve: formData.get("approve") === "on",
    });
    revalidatePath("/products/studio/copy-to-store");
    const sent = result.items.filter((i) => i.status === "sent").length;
    const summary =
      `${sent} sent, ${result.items.length - sent} not sent.` +
      ({
        done: "",
        write_failed: " Stopped at a write that failed; nothing after it was tried.",
        time: " Stopped at the time limit; press again for the rest.",
        switched_off: " Stopped: a publish switch was turned off.",
        error: " Stopped on an unexpected error; nothing after it was tried.",
      }[result.stoppedBecause] ?? "");
    return result.stoppedBecause === "done" || result.stoppedBecause === "time"
      ? { ok: summary, result }
      : { error: summary, result };
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
}
