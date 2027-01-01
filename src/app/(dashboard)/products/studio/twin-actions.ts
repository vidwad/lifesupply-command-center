"use server";

/**
 * Linking and unlinking another store's listing of the same product to a
 * Product Studio project (product owner, 2026-12-29). These change only the
 * Command Center's record; sending content to a linked listing is the publish
 * action in publish-actions.ts.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { ProductStudioInputError } from "@/server/services/product-studio";
import { linkTwinListing, unlinkTwinListing } from "@/server/services/product-studio/twin-links";

export type TwinActionState = { error?: string; ok?: string } | undefined;

async function requireStudioUser() {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  return user;
}

export async function linkTwinAction(
  _previous: TwinActionState,
  formData: FormData,
): Promise<TwinActionState> {
  const user = await requireStudioUser();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await linkTwinListing({
      projectId,
      productId: String(formData.get("productId") ?? ""),
      actorUserId: user.id,
    });
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/products/studio/${projectId}`);
  return { ok: "Linked." };
}

export async function unlinkTwinAction(
  _previous: TwinActionState,
  formData: FormData,
): Promise<TwinActionState> {
  const user = await requireStudioUser();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await unlinkTwinListing({
      projectId,
      productId: String(formData.get("productId") ?? ""),
      actorUserId: user.id,
      actorPermissions: user.permissions,
    });
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
  revalidatePath(`/products/studio/${projectId}`);
  return { ok: "Unlinked. Anything already sent to that listing stays on the store." };
}
