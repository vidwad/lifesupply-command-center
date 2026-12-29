"use server";

/**
 * Bringing store photos into a Product Studio project, and stopping keeping
 * one (product owner, 2026-12-29). The same permissions as the other Studio
 * actions. Nothing here writes to a store: photos are read from the store's
 * image host and held as copies in the project.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { ProductStudioInputError } from "@/server/services/product-studio";
import {
  importStorePhotos,
  parseStorePhotoPicks,
  stopKeepingStorePhoto,
} from "@/server/services/product-studio/store-photos";

export type StorePhotoActionState = { error?: string; ok?: string } | undefined;

async function requireStudioUser() {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  return user;
}

const strings = (formData: FormData, name: string) =>
  formData.getAll(name).filter((value): value is string => typeof value === "string");

export async function importStorePhotosAction(
  _previous: StorePhotoActionState,
  formData: FormData,
): Promise<StorePhotoActionState> {
  const user = await requireStudioUser();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    const result = await importStorePhotos({
      projectId,
      actorUserId: user.id,
      picks: parseStorePhotoPicks(strings(formData, "source"), strings(formData, "keep")),
    });
    revalidatePath(`/products/studio/${projectId}`);
    const parts = [
      result.added > 0 ? `${result.added} brought in` : null,
      result.updated > 0 ? `${result.updated} updated` : null,
      ...result.failed.map((f) => `photo ${f.imageId} not brought in: ${f.reason}`),
    ].filter(Boolean);
    return result.failed.length > 0 && result.added + result.updated === 0
      ? { error: parts.join(". ") + "." }
      : { ok: parts.join(". ") + "." };
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
}

export async function stopKeepingStorePhotoAction(
  _previous: StorePhotoActionState,
  formData: FormData,
): Promise<StorePhotoActionState> {
  const user = await requireStudioUser();
  const projectId = String(formData.get("projectId") ?? "");
  try {
    await stopKeepingStorePhoto({
      projectId,
      assetId: String(formData.get("assetId") ?? ""),
      actorUserId: user.id,
    });
    revalidatePath(`/products/studio/${projectId}`);
    return undefined;
  } catch (error) {
    if (error instanceof ProductStudioInputError) return { error: error.message };
    throw error;
  }
}
