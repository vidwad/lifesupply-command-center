/**
 * Whether a project's listing is shown in its store, as of the last product
 * sync. Reads this database only: no route to a store, and nothing written.
 * The project page uses it to offer "make visible"; the store itself is
 * asked when that is pressed.
 */
import { prisma } from "@/server/db/client";

export type ListingVisibility = {
  /** The last sync found the listing hidden, or not purchasable. */
  hidden: boolean;
  /** Which of the two, in words for the page. */
  state: "hidden" | "not purchasable" | "visible";
};

/**
 * Whether this platform created the listing from a supplier's sheet: there
 * is a record of its creation for that store and store product id.
 */
export async function createdFromSupplierSheet(
  storeId: string,
  sourceProductId: string,
): Promise<boolean> {
  const created = await prisma.supplierProductCreateLog.findFirst({
    where: { storeId, bigcommerceProductId: sourceProductId, status: "sent" },
    select: { id: true },
  });
  return created != null;
}

/**
 * Null unless the listing was created here from a supplier's sheet: only
 * those are offered to be made visible.
 *
 * The product sync folds the store's two fields into the product's status:
 * not purchasable is `inactive`, hidden is `draft`, and anything else
 * `active` (`integrations/bigcommerce/sync/product-mapper.ts`).
 */
export async function getListingVisibility(productId: string): Promise<ListingVisibility | null> {
  const product = await prisma.product.findUnique({
    where: { id: productId },
    select: { status: true, deletedAt: true, storeId: true, sourceSystem: true, sourceId: true },
  });
  if (!product || product.deletedAt) return null;
  if (product.sourceSystem !== "bigcommerce" || !product.storeId || !product.sourceId) return null;
  if (!(await createdFromSupplierSheet(product.storeId, product.sourceId))) return null;
  if (product.status === "inactive") return { hidden: true, state: "not purchasable" };
  if (product.status === "draft") return { hidden: true, state: "hidden" };
  return { hidden: false, state: "visible" };
}
