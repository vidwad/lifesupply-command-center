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
 * docs/27 §5.5.1) is left out, and so is one that already has a live Studio
 * project: those are counted, not listed, so the list drains as projects
 * are opened however many products have been created.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";

/** Products still needing Studio that are listed per store; the newest first. */
export const SUPPLIER_NEW_PRODUCT_LIMIT = 500;

export type SupplierNewProductRow = {
  sku: string;
  name: string;
  createdAt: Date | null;
  supplierPriceUpdateId: string;
  /** The Command Center's product, once a sync has read it; null before. */
  productId: string | null;
};

export type SupplierNewProducts = {
  rows: SupplierNewProductRow[];
  /** Synced and without a Studio project: what can be opened now. */
  ready: number;
  /** Created in the store and not yet read by a product sync. */
  waitingForSync: number;
  /** Already in Product Studio: counted, not listed. */
  inStudio: number;
  /** True when more products need Studio than are listed here. */
  truncated: boolean;
};

export type PendingRow = {
  bigcommerceProductId: string;
  sku: string;
  name: string;
  completedAt: Date | null;
  supplierPriceUpdateId: string;
  productId: string | null;
};

/** Pure: the list, from the created products that have no live Studio project. */
export function buildSupplierNewProducts(
  pending: readonly PendingRow[],
  inStudio: number,
  limit: number = SUPPLIER_NEW_PRODUCT_LIMIT,
): SupplierNewProducts {
  const seen = new Set<string>();
  const rows: SupplierNewProductRow[] = [];
  for (const row of pending) {
    // The record can name a product twice; it is one product.
    if (seen.has(row.bigcommerceProductId)) continue;
    seen.add(row.bigcommerceProductId);
    rows.push({
      sku: row.sku,
      name: row.name,
      createdAt: row.completedAt,
      supplierPriceUpdateId: row.supplierPriceUpdateId,
      productId: row.productId,
    });
  }
  const kept = rows.slice(0, limit);
  return {
    rows: kept,
    ready: kept.filter((row) => row.productId).length,
    waitingForSync: kept.filter((row) => !row.productId).length,
    inStudio,
    truncated: rows.length > limit,
  };
}

/** A Studio project that counts as the product being in Studio. */
const LIVE_PROJECT = Prisma.sql`s."status" NOT IN ('failed', 'archived')`;

export async function listSupplierNewProducts(storeId: string): Promise<SupplierNewProducts> {
  // Keyed by store (DAT-01j): a BigCommerce id repeats across stores, so the
  // catalogue row is matched on the log's own store. Retired products and
  // products with a live project are left out before the limit applies.
  const pending = await prisma.$queryRaw<PendingRow[]>(Prisma.sql`
    SELECT l."bigcommerceProductId", l."sku", l."name", l."completedAt",
           l."supplierPriceUpdateId", p."id" AS "productId"
    FROM "supplier_product_create_logs" l
    LEFT JOIN "products" p
      ON p."storeId" = l."storeId"
     AND p."sourceSystem" = 'bigcommerce'
     AND p."sourceId" = l."bigcommerceProductId"
    WHERE l."storeId" = ${storeId}
      AND l."status" = 'sent'
      AND l."bigcommerceProductId" IS NOT NULL
      AND (
        p."id" IS NULL
        OR (
          p."deletedAt" IS NULL
          AND NOT EXISTS (
            SELECT 1 FROM "product_studio_projects" s
            WHERE s."productId" = p."id" AND ${LIVE_PROJECT}
          )
        )
      )
    ORDER BY l."createdAt" DESC
    LIMIT ${SUPPLIER_NEW_PRODUCT_LIMIT * 2 + 1}`);
  const counted = await prisma.$queryRaw<{ n: bigint }[]>(Prisma.sql`
    SELECT count(DISTINCT p."id") AS n
    FROM "supplier_product_create_logs" l
    JOIN "products" p
      ON p."storeId" = l."storeId"
     AND p."sourceSystem" = 'bigcommerce'
     AND p."sourceId" = l."bigcommerceProductId"
    WHERE l."storeId" = ${storeId}
      AND l."status" = 'sent'
      AND p."deletedAt" IS NULL
      AND EXISTS (
        SELECT 1 FROM "product_studio_projects" s
        WHERE s."productId" = p."id" AND ${LIVE_PROJECT}
      )`);
  return buildSupplierNewProducts(pending, Number(counted[0]?.n ?? 0));
}
