-- Supplier price update (December 17, 2026 UTC; product owner). A supplier's sheet
-- of cost prices is applied to one store as cost times a multiplier: one
-- "supplier_price_updates" row per sheet and store, one
-- "supplier_price_update_items" row per sheet line with the matched listing,
-- the cost, the current and the proposed regular price, and why a line is
-- blocked or waits for review. These rows are a proposal for review; nothing
-- in this migration or this stage writes a price to a store.
--
-- Two new tables and two new enum types only. No existing table is rewritten.
-- Each foreign key the new tables hold takes a brief SHARE ROW EXCLUSIVE lock
-- on the table it points at (stores, suppliers, users, products,
-- product_variants) while the constraint is added; the new tables are empty,
-- so there is nothing to validate and the lock is held for an instant, but it
-- does queue behind a long-running statement on those tables. Deploy outside
-- a sync. docs/46_SUPPLIER_PRICE_UPDATE.md.

-- CreateEnum
CREATE TYPE "SupplierPriceUpdateStatus" AS ENUM ('draft', 'approved', 'cancelled');

-- CreateEnum
CREATE TYPE "SupplierPriceUpdateItemStatus" AS ENUM ('ready', 'needs_review', 'unchanged', 'blocked', 'excluded');

-- CreateTable
CREATE TABLE "supplier_price_updates" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "supplierId" TEXT,
    "fileName" TEXT NOT NULL,
    "multiplier" DECIMAL(6,3) NOT NULL,
    "rounding" TEXT NOT NULL DEFAULT 'cent',
    "reviewThresholdPct" DECIMAL(6,2) NOT NULL DEFAULT 25.00,
    "status" "SupplierPriceUpdateStatus" NOT NULL DEFAULT 'draft',
    "createdById" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "cancelledAt" TIMESTAMP(3),
    "metadata" JSONB,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supplier_price_updates_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supplier_price_update_items" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "uploadRow" INTEGER NOT NULL,
    "sku" TEXT NOT NULL,
    "matchedSku" TEXT,
    "productId" TEXT,
    "productVariantId" TEXT,
    "productName" TEXT,
    "costPrice" DECIMAL(12,2),
    "currentRegularPrice" DECIMAL(12,2),
    "currentSalePrice" DECIMAL(12,2),
    "proposedPrice" DECIMAL(12,2),
    "changePct" DECIMAL(9,2),
    "status" "SupplierPriceUpdateItemStatus" NOT NULL,
    "reason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "supplier_price_update_items_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_price_updates_storeId_idx" ON "supplier_price_updates"("storeId");

-- CreateIndex
CREATE INDEX "supplier_price_updates_status_idx" ON "supplier_price_updates"("status");

-- CreateIndex
CREATE INDEX "supplier_price_update_items_supplierPriceUpdateId_status_up_idx" ON "supplier_price_update_items"("supplierPriceUpdateId", "status", "uploadRow");

-- CreateIndex
CREATE INDEX "supplier_price_update_items_supplierPriceUpdateId_uploadRow_idx" ON "supplier_price_update_items"("supplierPriceUpdateId", "uploadRow");

-- CreateIndex
CREATE INDEX "supplier_price_update_items_productVariantId_idx" ON "supplier_price_update_items"("productVariantId");

-- AddForeignKey
ALTER TABLE "supplier_price_updates" ADD CONSTRAINT "supplier_price_updates_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_updates" ADD CONSTRAINT "supplier_price_updates_supplierId_fkey" FOREIGN KEY ("supplierId") REFERENCES "suppliers"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_updates" ADD CONSTRAINT "supplier_price_updates_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_updates" ADD CONSTRAINT "supplier_price_updates_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_update_items" ADD CONSTRAINT "supplier_price_update_items_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_update_items" ADD CONSTRAINT "supplier_price_update_items_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_update_items" ADD CONSTRAINT "supplier_price_update_items_productVariantId_fkey" FOREIGN KEY ("productVariantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_update_items" ADD CONSTRAINT "supplier_price_update_items_decidedById_fkey" FOREIGN KEY ("decidedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

