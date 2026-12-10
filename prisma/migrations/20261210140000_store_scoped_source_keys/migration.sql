-- Store-scoped source keys (DAT-01j, 90-day program, 2026-12-10).
--
-- BigCommerce ids are unique only within a store, but customers, categories,
-- products and orders were keyed by (sourceSystem, sourceId) alone, and their
-- children (variants, items, shipments) the same way. LifeSupply.ca and
-- WellmartMedical.com reuse the same ids, so each store's sync overwrote the
-- other's rows: the update payload carries the record's data but not its
-- storeId, so a row kept one store's label and the other store's content.
-- The September and October 2026 reconciliations and a production read on
-- December 10 measured it (docs/42 §8, DATA_KPI_GAP_REGISTER §2.12).
--
-- The new keys add the scope: storeId for the store-level records, and the
-- parent row for variants (productId), items and shipments (orderId). The
-- old keys are stricter, so every existing row already satisfies the new
-- ones; nothing is rewritten here. The repair is a full sync per store
-- after this deploys (docs/OPS_RUNBOOK.md, "Store-scoped keys").
--
-- Builds read about 700 MB of heap on the production database: expect a
-- minute or two at container start, with writes to these tables blocked
-- meanwhile. Do not deploy while a sync is running.

-- CreateIndex
CREATE UNIQUE INDEX "customers_storeId_sourceSystem_sourceId_key" ON "customers"("storeId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "categories_storeId_sourceSystem_sourceId_key" ON "categories"("storeId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "products_storeId_sourceSystem_sourceId_key" ON "products"("storeId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "product_variants_productId_sourceSystem_sourceId_key" ON "product_variants"("productId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "orders_storeId_sourceSystem_sourceId_key" ON "orders"("storeId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "order_shipments_orderId_sourceSystem_sourceId_key" ON "order_shipments"("orderId", "sourceSystem", "sourceId");

-- CreateIndex
CREATE UNIQUE INDEX "order_items_orderId_sourceSystem_sourceId_key" ON "order_items"("orderId", "sourceSystem", "sourceId");

-- DropIndex
DROP INDEX "customers_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "categories_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "products_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "product_variants_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "orders_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "order_shipments_sourceSystem_sourceId_key";

-- DropIndex
DROP INDEX "order_items_sourceSystem_sourceId_key";
