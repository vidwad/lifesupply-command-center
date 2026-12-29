-- An index for what Product Studio has published to a listing (January 2,
-- 2027 UTC; for the Store listings card of December 29, 2026). Additive.
--
-- The card reads a listing's succeeded publish rows on every project page
-- view. Without this index that read scanned the whole table: 43 ms cold on
-- production for 3,985 rows on December 29, 2026, growing with every publish.

-- CreateIndex
CREATE INDEX "product_studio_publish_logs_productId_status_idx" ON "product_studio_publish_logs"("productId", "status");
