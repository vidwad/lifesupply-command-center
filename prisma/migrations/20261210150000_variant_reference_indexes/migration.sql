-- DAT-01l (December 10, 2026): index every column that references
-- product_variants. A product sync deletes variants the store no longer
-- lists, and each delete sets these columns to NULL (ON DELETE SET NULL).
-- Without an index Postgres scans the referencing table for every deleted
-- variant; on order_items (about 149,000 rows) that took about two seconds
-- per variant on production during the DAT-01j repair. The order_items
-- index builds in seconds; the other four tables are small. Writes to these
-- tables wait for the build, so merge with no sync running.

-- CreateIndex
CREATE INDEX "order_items_productVariantId_idx" ON "order_items"("productVariantId");

-- CreateIndex
CREATE INDEX "supplier_products_productVariantId_idx" ON "supplier_products"("productVariantId");

-- CreateIndex
CREATE INDEX "pricing_rules_productVariantId_idx" ON "pricing_rules"("productVariantId");

-- CreateIndex
CREATE INDEX "pricing_run_items_productVariantId_idx" ON "pricing_run_items"("productVariantId");

-- CreateIndex
CREATE INDEX "price_writeback_logs_productVariantId_idx" ON "price_writeback_logs"("productVariantId");
