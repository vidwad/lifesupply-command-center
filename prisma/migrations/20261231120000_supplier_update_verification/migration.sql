-- Supplier update verification (December 31, 2026 UTC; product owner's
-- request of December 28 for a random check, after an update, that the
-- right things happened in the store). Additive.
--
-- "supplier_update_verifications" holds one row per check: how many sampled
-- lines passed, failed or could not be read, and each line's checks. A new,
-- empty table: nothing existing is rewritten.
--
-- Three indexes on the logs of prices sent, listings hidden and products
-- created, on (update, time), serve the progress page's "latest activity"
-- read without sorting an update's whole log. The price log is small and the
-- other two are empty where this runs: no store write switch has been on.

-- CreateTable
CREATE TABLE "supplier_update_verifications" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'running',
    "sampleSize" INTEGER NOT NULL DEFAULT 0,
    "checked" INTEGER NOT NULL DEFAULT 0,
    "passed" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "unreadable" INTEGER NOT NULL DEFAULT 0,
    "results" JSONB,
    "message" TEXT,
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "finishedAt" TIMESTAMP(3),

    CONSTRAINT "supplier_update_verifications_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_update_verifications_supplierPriceUpdateId_started_idx" ON "supplier_update_verifications"("supplierPriceUpdateId", "startedAt");

-- AddForeignKey
ALTER TABLE "supplier_update_verifications" ADD CONSTRAINT "supplier_update_verifications_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_update_verifications" ADD CONSTRAINT "supplier_update_verifications_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;


-- CreateIndex
CREATE INDEX "supplier_price_send_logs_supplierPriceUpdateId_createdAt_idx" ON "supplier_price_send_logs"("supplierPriceUpdateId", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_listing_archive_logs_supplierPriceUpdateId_created_idx" ON "supplier_listing_archive_logs"("supplierPriceUpdateId", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_product_create_logs_supplierPriceUpdateId_createdA_idx" ON "supplier_product_create_logs"("supplierPriceUpdateId", "createdAt");
