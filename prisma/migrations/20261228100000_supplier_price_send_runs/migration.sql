-- Supplier price send: background runs (December 28, 2026 UTC; product
-- owner's decision of December 27 that the send may run on the worker, as
-- the catalogue sync does, when a person starts it). Additive.
--
-- "supplier_price_send_runs" holds one row per run: who started it, how far
-- it has got, why it stopped, and when it was last alive. The page reads it;
-- the worker writes it after every batch. Rows are never deleted with their
-- update. A new, empty table and an enum: nothing existing is rewritten.

-- CreateEnum
CREATE TYPE "SupplierPriceSendRunStatus" AS ENUM ('queued', 'running', 'completed', 'stopped');

-- CreateTable
CREATE TABLE "supplier_price_send_runs" (
    "id" TEXT NOT NULL,
    "supplierPriceUpdateId" TEXT NOT NULL,
    "kind" TEXT NOT NULL,
    "status" "SupplierPriceSendRunStatus" NOT NULL DEFAULT 'queued',
    "startedById" TEXT,
    "startedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "heartbeatAt" TIMESTAMP(3),
    "finishedAt" TIMESTAMP(3),
    "stopRequestedAt" TIMESTAMP(3),
    "stopRequestedById" TEXT,
    "batches" INTEGER NOT NULL DEFAULT 0,
    "attempted" INTEGER NOT NULL DEFAULT 0,
    "written" INTEGER NOT NULL DEFAULT 0,
    "alreadyThere" INTEGER NOT NULL DEFAULT 0,
    "skipped" INTEGER NOT NULL DEFAULT 0,
    "refused" INTEGER NOT NULL DEFAULT 0,
    "failed" INTEGER NOT NULL DEFAULT 0,
    "message" TEXT,

    CONSTRAINT "supplier_price_send_runs_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "supplier_price_send_runs_supplierPriceUpdateId_status_idx" ON "supplier_price_send_runs"("supplierPriceUpdateId", "status");

-- AddForeignKey
ALTER TABLE "supplier_price_send_runs" ADD CONSTRAINT "supplier_price_send_runs_supplierPriceUpdateId_fkey" FOREIGN KEY ("supplierPriceUpdateId") REFERENCES "supplier_price_updates"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_send_runs" ADD CONSTRAINT "supplier_price_send_runs_startedById_fkey" FOREIGN KEY ("startedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supplier_price_send_runs" ADD CONSTRAINT "supplier_price_send_runs_stopRequestedById_fkey" FOREIGN KEY ("stopRequestedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

