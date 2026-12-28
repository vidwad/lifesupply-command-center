-- Supplier product create (December 29, 2026 UTC; product owner's decision
-- of December 17 that a product on the supplier's sheet which the store does
-- not have is added as a hidden draft). Additive.
--
-- "supplier_product_create_logs" holds one row per attempt to create such a
-- product in a store, written before the request, with what was asked for;
-- the store's id for the new product is added when the store answers. A new,
-- empty table that reuses an existing enum: nothing existing is rewritten.

-- CreateTable
CREATE TABLE "supplier_product_create_logs" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "supplierPriceUpdateItemId" TEXT,
    "storeId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "binPickingNumber" TEXT NOT NULL,
    "price" DECIMAL(12,2) NOT NULL,
    "bigcommerceProductId" TEXT,
    "status" "SupplierPriceSendStatus" NOT NULL,
    "reason" TEXT,
    "requestPayload" JSONB,
    "responseStatus" TEXT,
    "responseBody" JSONB,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),

    CONSTRAINT "supplier_product_create_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_product_create_logs_supplierPriceUpdateId_status_c_idx" ON "supplier_product_create_logs"("supplierPriceUpdateId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_product_create_logs_supplierPriceUpdateItemId_idx" ON "supplier_product_create_logs"("supplierPriceUpdateItemId");

-- AddForeignKey
ALTER TABLE "supplier_product_create_logs" ADD CONSTRAINT "supplier_product_create_logs_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_product_create_logs" ADD CONSTRAINT "supplier_product_create_logs_supplierPriceUpdateItemId_fkey" FOREIGN KEY ("supplierPriceUpdateItemId") REFERENCES "supplier_price_update_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_product_create_logs" ADD CONSTRAINT "supplier_product_create_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;
