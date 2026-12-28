-- Supplier listing archive (December 28, 2026 UTC; product owner's decision
-- of December 17 that a listing a supplier no longer lists is hidden and made
-- not purchasable, keeping the record). Additive.
--
-- "supplier_listing_archive_logs" holds one row per attempt to hide such a
-- listing in a store, written before the request, with how the store showed
-- the listing just before, so each can be put back as it was. A new, empty
-- table that reuses an existing enum: nothing existing is rewritten.

-- CreateTable
CREATE TABLE "supplier_listing_archive_logs" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "supplierPriceUpdateItemId" TEXT,
    "storeId" TEXT NOT NULL,
    "bigcommerceProductId" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "oldIsVisible" BOOLEAN NOT NULL,
    "oldAvailability" TEXT NOT NULL,
    "status" "SupplierPriceSendStatus" NOT NULL,
    "reason" TEXT,
    "requestPayload" JSONB,
    "responseStatus" TEXT,
    "responseBody" JSONB,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "restoredAt" TIMESTAMP(3),
    "restoredById" TEXT,
    "restoreNote" TEXT,
    "restoreTriedAt" TIMESTAMP(3),

    CONSTRAINT "supplier_listing_archive_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_listing_archive_logs_supplierPriceUpdateId_status__idx" ON "supplier_listing_archive_logs"("supplierPriceUpdateId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_listing_archive_logs_supplierPriceUpdateItemId_idx" ON "supplier_listing_archive_logs"("supplierPriceUpdateItemId");

-- AddForeignKey
ALTER TABLE "supplier_listing_archive_logs" ADD CONSTRAINT "supplier_listing_archive_logs_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_listing_archive_logs" ADD CONSTRAINT "supplier_listing_archive_logs_supplierPriceUpdateItemId_fkey" FOREIGN KEY ("supplierPriceUpdateItemId") REFERENCES "supplier_price_update_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_listing_archive_logs" ADD CONSTRAINT "supplier_listing_archive_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_listing_archive_logs" ADD CONSTRAINT "supplier_listing_archive_logs_restoredById_fkey" FOREIGN KEY ("restoredById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

