/**
 * Whether a store already lists a product under another way of writing a
 * SKU (`src/lib/sku-match.ts`). Reads the synced catalogue only: no route to
 * a store, and nothing is written.
 *
 * Used so that a product the store has as "A3M 1527-0" is not created again
 * as "3M 1527-0", and so that a duplicate created before this existed is
 * recognised for what it is.
 */
import { looseSkuKey, storeSkuForms } from "@/lib/sku-match";
import { prisma } from "@/server/db/client";

export type TwinListing = {
  /** The store's own id for the listing's product. */
  productId: string;
  sku: string;
  name: string;
};

export type TwinIndex = ReadonlyMap<string, readonly TwinListing[]>;

/** Every live BigCommerce listing of a store, by the loose form of its SKU. */
export async function loadTwinIndex(storeId: string): Promise<TwinIndex> {
  const variants = await prisma.productVariant.findMany({
    where: { product: { storeId, deletedAt: null, sourceSystem: "bigcommerce" } },
    select: { sku: true, product: { select: { sourceId: true, name: true } } },
  });
  const index = new Map<string, TwinListing[]>();
  for (const variant of variants) {
    const key = looseSkuKey(variant.sku);
    const productId = (variant.product.sourceId ?? "").trim();
    if (!key || !/^\d+$/.test(productId)) continue;
    const row = { productId, sku: variant.sku ?? "", name: variant.product.name };
    const existing = index.get(key);
    if (existing) existing.push(row);
    else index.set(key, [row]);
  }
  return index;
}

/**
 * The store's listings that a sheet SKU would be the same product as, other
 * than the product given (a draft created under the sheet's SKU is not its
 * own twin).
 */
export function twinsOf(
  index: TwinIndex,
  sheetSku: string | null | undefined,
  ownProductId: string | null = null,
): TwinListing[] {
  const found = new Map<string, TwinListing>();
  for (const form of storeSkuForms(sheetSku)) {
    for (const row of index.get(form) ?? []) {
      if (row.productId !== ownProductId) found.set(row.productId, row);
    }
  }
  return [...found.values()];
}
