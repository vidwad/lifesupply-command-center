"use server";

/**
 * Item mapping decisions (MI-03b, docs/49 §20): map an advertised item to a
 * store product (a candidate, or one found by SKU), record that it is not a
 * store product, or clear a decision. Each writes only `ad_item_mappings` and
 * the audit log, and needs `marketing.manage_targets`, checked here.
 */
import { randomUUID } from "node:crypto";

import { revalidatePath } from "next/cache";
import { cookies } from "next/headers";
import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  clearItemMapping,
  decideItemMapping,
  findProductBySku,
  ItemMappingError,
} from "@/server/services/marketing-intelligence/item-mappings";
import { listIntelligenceStores } from "@/server/services/product-intelligence";

import { MAPPINGS_FLASH_COOKIE } from "./flash";

const BASE = "/marketing/intelligence/item-mappings";

const text = (form: FormData, key: string): string => {
  const value = form.get(key);
  return typeof value === "string" ? value.trim() : "";
};

async function back(storeId: string, outcome: { ok?: string; error?: string }): Promise<never> {
  const id = randomUUID().slice(0, 8);
  (await cookies()).set(MAPPINGS_FLASH_COOKIE, JSON.stringify({ id, ...outcome }).slice(0, 1500), {
    httpOnly: true,
    sameSite: "lax",
    path: BASE,
    maxAge: 60,
  });
  revalidatePath(BASE);
  revalidatePath("/marketing/intelligence");
  redirect(`${BASE}?${new URLSearchParams({ store: storeId, m: id })}`);
}

async function storeOf(form: FormData): Promise<string> {
  const storeId = text(form, "storeId");
  const stores = await listIntelligenceStores();
  if (!stores.some((s) => s.id === storeId)) throw new ItemMappingError("Unknown store.");
  return storeId;
}

export async function decideItemAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeIdRaw = text(form, "storeId");
  let outcome: { ok?: string; error?: string };
  try {
    const storeId = await storeOf(form);
    const choice = text(form, "choice");
    const productId =
      choice === "not_a_product"
        ? null
        : choice === "sku"
          ? await findProductBySku(storeId, text(form, "sku"))
          : text(form, "productId");
    if (choice !== "not_a_product" && !productId) {
      throw new ItemMappingError("Choose a product, or give its SKU.");
    }
    await decideItemMapping({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      storeId,
      platform: text(form, "platform"),
      itemId: text(form, "itemId"),
      productId,
    });
    outcome = {
      ok: productId ? "Item mapped to the product." : "Recorded as not a store product.",
    };
  } catch (error) {
    if (!(error instanceof ItemMappingError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeIdRaw, outcome);
}

export async function clearItemAction(form: FormData): Promise<void> {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const storeIdRaw = text(form, "storeId");
  let outcome: { ok?: string; error?: string };
  try {
    const storeId = await storeOf(form);
    await clearItemMapping({
      actorUserId: user.id,
      actorPermissions: user.permissions,
      storeId,
      mappingId: text(form, "mappingId"),
    });
    outcome = { ok: "Decision cleared; the automatic rules apply again." };
  } catch (error) {
    if (!(error instanceof ItemMappingError)) throw error;
    outcome = { error: error.message };
  }
  return back(storeIdRaw, outcome);
}
