"use server";

/**
 * The server action that makes a Product Studio project's listing visible
 * and purchasable in its store.
 *
 * In a file of its own: it is the only action that imports the module that
 * holds the store's visibility writer. It requires
 * products.approve_bigcommerce_update at this boundary and a ticked box, and
 * the service checks the permission again.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { ProductStudioInputError } from "@/server/services/product-studio";
import { makeStudioListingVisible } from "@/server/services/product-studio/make-visible";

export type VisibilityActionState = { error?: string; ok?: string } | undefined;

export async function makeListingVisibleAction(
  _previous: VisibilityActionState,
  formData: FormData,
): Promise<VisibilityActionState> {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE);
  const projectId = String(formData.get("projectId") ?? "");
  // An unticked form is a mis-click, not a decision.
  if (formData.get("confirm") !== "on") {
    return { error: "Tick the box to confirm that this shows the product to shoppers." };
  }
  try {
    const result = await makeStudioListingVisible({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      projectId,
    });
    revalidatePath(`/products/studio/${projectId}`);
    return { ok: result.message };
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
}
