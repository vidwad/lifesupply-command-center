/**
 * Products created from a supplier's sheet that still need Product Studio
 * (owner decision, 2026-12-28): a new product reaches the store as a hidden
 * draft carrying the supplier's own words and no image, so each one is
 * listed here until a Studio project has been opened for it.
 *
 * Read-only. It reads the record of products this platform created
 * (`supplier_product_create_logs`, docs/46 §5.5) and the synced catalogue;
 * it creates no project, generates nothing, and reaches no store and no
 * model. Opening the ticked products in Product Studio is the existing bulk
 * action, which creates projects and queues no research or generation.
 *
 * A created product is known to the Command Center only once a product sync
 * has read it from the store; until then it is listed as waiting for the
 * sync and cannot be ticked. A product the store no longer lists (retired,
 * docs/27 §5.5.1) is left out.
 */
import { prisma } from "@/server/db/client";

/** Created products read per store; the newest first. */
export const SUPPLIER_NEW_PRODUCT_LIMIT = 500;

export type SupplierNewProductRow = {
  sku: string;
  name: string;
  createdAt: Date | null;
  supplierPriceUpdateId: string;
  /** The Command Center's product, once a sync has read it; null before. */
  productId: string | null;
  /** The product's live Studio project, when it has one. */
  studioProjectId: string | null;
  studioStatus: string | null;
};

export type SupplierNewProducts = {
  rows: SupplierNewProductRow[];
  /** Synced and without a Studio project: what can be opened now. */
  ready: number;
  /** Created in the store and not yet read by a product sync. */
  waitingForSync: number;
  /** Already in Product Studio. */
  inStudio: number;
  /** True when the store has more created products than are read here. */
  truncated: boolean;
};

type CreatedLog = {
  bigcommerceProductId: string | null;
  sku: string;
  name: string;
  completedAt: Date | null;
  supplierPriceUpdateId: string;
};

type SyncedProduct = {
  id: string;
  sourceId: string | null;
  deletedAt: Date | null;
  studioProjects: { id: string; status: string }[];
};

/** Pure: the list, from the created-product record and the synced catalogue. */
export function buildSupplierNewProducts(
  logs: readonly CreatedLog[],
  products: readonly SyncedProduct[],
  truncated = false,
): SupplierNewProducts {
  const bySourceId = new Map<string, SyncedProduct>();
  for (const product of products) {
    if (product.sourceId) bySourceId.set(product.sourceId, product);
  }
  const seen = new Set<string>();
  const rows: SupplierNewProductRow[] = [];
  for (const log of logs) {
    const storeProductId = log.bigcommerceProductId;
    if (!storeProductId || seen.has(storeProductId)) continue;
    seen.add(storeProductId);
    const product = bySourceId.get(storeProductId) ?? null;
    // The store no longer lists it: nothing to enhance.
    if (product?.deletedAt) continue;
    const project = product?.studioProjects[0] ?? null;
    rows.push({
      sku: log.sku,
      name: log.name,
      createdAt: log.completedAt,
      supplierPriceUpdateId: log.supplierPriceUpdateId,
      productId: product?.id ?? null,
      studioProjectId: project?.id ?? null,
      studioStatus: project?.status ?? null,
    });
  }
  return {
    rows,
    ready: rows.filter((row) => row.productId && !row.studioProjectId).length,
    waitingForSync: rows.filter((row) => !row.productId).length,
    inStudio: rows.filter((row) => row.studioProjectId).length,
    truncated,
  };
}

export async function listSupplierNewProducts(storeId: string): Promise<SupplierNewProducts> {
  const logs = await prisma.supplierProductCreateLog.findMany({
    where: { storeId, status: "sent", bigcommerceProductId: { not: null } },
    select: {
      bigcommerceProductId: true,
      sku: true,
      name: true,
      completedAt: true,
      supplierPriceUpdateId: true,
    },
    orderBy: { createdAt: "desc" },
    take: SUPPLIER_NEW_PRODUCT_LIMIT + 1,
  });
  const truncated = logs.length > SUPPLIER_NEW_PRODUCT_LIMIT;
  const kept = logs.slice(0, SUPPLIER_NEW_PRODUCT_LIMIT);
  if (kept.length === 0) return buildSupplierNewProducts([], [], false);
  const sourceIds = [...new Set(kept.map((log) => log.bigcommerceProductId!))];
  // Keyed by store (DAT-01j): a BigCommerce id repeats across stores.
  const products = await prisma.product.findMany({
    where: { storeId, sourceSystem: "bigcommerce", sourceId: { in: sourceIds } },
    select: {
      id: true,
      sourceId: true,
      deletedAt: true,
      studioProjects: {
        where: { status: { notIn: ["failed", "archived"] } },
        select: { id: true, status: true },
        orderBy: { createdAt: "desc" },
        take: 1,
      },
    },
  });
  return buildSupplierNewProducts(kept, products, truncated);
}
