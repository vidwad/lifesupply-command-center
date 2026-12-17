-- Supplier price update, stage 2: sending approved prices to a store
-- (December 17, 2026 UTC; product owner). Additive only.
--
-- "supplier_price_send_logs" holds one row per attempt to set a listing's
-- regular price, written before the request goes out and carrying the price
-- the store had, so each sent line can be rolled back. The three columns on
-- the draft lines say where a line stands with the store, and the lease on
-- the update stops two batches of the same update running at once.
--
-- Nullable columns without defaults rewrite nothing and hold their locks for
-- an instant; the new table and its indexes are empty at creation.

-- CreateEnum
CREATE TYPE "SupplierPriceSendStatus" AS ENUM ('queued', 'sent', 'skipped', 'refused', 'failed', 'rolled_back');

-- AlterTable
ALTER TABLE "supplier_price_update_items" ADD COLUMN     "sendNote" TEXT,
ADD COLUMN     "sendStatus" "SupplierPriceSendStatus",
ADD COLUMN     "sentAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "supplier_price_updates" ADD COLUMN     "sendLeaseUntil" TIMESTAMP(3);

-- CreateTable
CREATE TABLE "supplier_price_send_logs" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "supplierPriceUpdateItemId" TEXT,
    "storeId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "bigcommerceProductId" TEXT NOT NULL,
    "bigcommerceVariantId" TEXT,
    "sku" TEXT NOT NULL,
    "oldPrice" DECIMAL(12,2),
    "oldSalePrice" DECIMAL(12,2),
    "newPrice" DECIMAL(12,2) NOT NULL,
    "status" "SupplierPriceSendStatus" NOT NULL,
    "reason" TEXT,
    "requestPayload" JSONB,
    "responseStatus" TEXT,
    "responseBody" JSONB,
    "actorUserId" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "completedAt" TIMESTAMP(3),
    "rolledBackAt" TIMESTAMP(3),
    "rolledBackById" TEXT,
    "rollbackNote" TEXT,

    CONSTRAINT "supplier_price_send_logs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_price_send_logs_supplierPriceUpdateId_status_creat_idx" ON "supplier_price_send_logs"("supplierPriceUpdateId", "status", "createdAt");

-- CreateIndex
CREATE INDEX "supplier_price_send_logs_supplierPriceUpdateItemId_idx" ON "supplier_price_send_logs"("supplierPriceUpdateItemId");

-- AddForeignKey
ALTER TABLE "supplier_price_send_logs" ADD CONSTRAINT "supplier_price_send_logs_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_send_logs" ADD CONSTRAINT "supplier_price_send_logs_supplierPriceUpdateItemId_fkey" FOREIGN KEY ("supplierPriceUpdateItemId") REFERENCES "supplier_price_update_items"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_send_logs" ADD CONSTRAINT "supplier_price_send_logs_actorUserId_fkey" FOREIGN KEY ("actorUserId") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_send_logs" ADD CONSTRAINT "supplier_price_send_logs_rolledBackById_fkey" FOREIGN KEY ("rolledBackById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

