-- Supplier price update, full-catalogue stage (December 17, 2026 UTC; product
-- owner). A supplier's sheet can now be treated as its whole catalogue: lines
-- the store does not have become new-product candidates, and the supplier's
-- listings the sheet no longer has are raised for an archive-or-keep decision.
--
-- "products"."supplierTag" holds the store's Bin Picking Number, which this
-- business uses to mark a listing's supplier. The product sync fills it; it is
-- null until a sync has read the listing since this migration, so a full
-- catalogue sync is needed before the "no longer on the list" check can see
-- every listing. Adding a nullable column without a default rewrites nothing.
-- The index on ("storeId", "supplierTag") is built on about 52,000 rows and
-- blocks writes to "products" while it builds, a moment at that size: deploy
-- outside a sync.
--
-- The other columns extend the two supplier-price-update tables, which hold
-- drafts only. Nothing here writes a price to a store.
-- docs/46_SUPPLIER_PRICE_UPDATE.md.

-- CreateEnum
CREATE TYPE "SupplierPriceUpdateItemKind" AS ENUM ('price_update', 'new_product', 'not_on_list');

-- AlterTable
ALTER TABLE "products" ADD COLUMN     "supplierTag" TEXT;

-- AlterTable
ALTER TABLE "supplier_price_updates" ADD COLUMN     "fullCatalogue" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "supplierMarkers" TEXT;

-- AlterTable
ALTER TABLE "supplier_price_update_items" ADD COLUMN     "category" TEXT,
ADD COLUMN     "heavyFee" DECIMAL(12,2),
ADD COLUMN     "kind" "SupplierPriceUpdateItemKind" NOT NULL DEFAULT 'price_update',
ADD COLUMN     "manufacturer" TEXT,
ADD COLUMN     "needsImages" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "previousCost" DECIMAL(12,2),
ADD COLUMN     "stockLevel" INTEGER,
ADD COLUMN     "supplierTag" TEXT,
ADD COLUMN     "unitsSold90d" INTEGER,
ADD COLUMN     "upc" TEXT;

-- CreateIndex
CREATE INDEX "products_storeId_supplierTag_idx" ON "products"("storeId", "supplierTag");

-- CreateIndex
CREATE INDEX "supplier_price_update_items_supplierPriceUpdateId_kind_stat_idx" ON "supplier_price_update_items"("supplierPriceUpdateId", "kind", "status", "uploadRow");

