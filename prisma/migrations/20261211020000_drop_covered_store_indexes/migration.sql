-- DAT-01s (December 11, 2026): drop five single-column indexes that the
-- store-scoped unique keys of DAT-01j cover as their leading column:
-- order_shipments(orderId), product_variants(productId), products(storeId),
-- customers(storeId) and categories(storeId). Each lookup they served is
-- served by the unique key on (<column>, sourceSystem, sourceId), which on
-- production is smaller (order_shipments) or close in size, and the three
-- storeId indexes were read 0 to 29 times. Together they held about 11 MB
-- on a database with 64 MB of cache, and every sync write maintained them.
--
-- order_items(orderId) stays: it drives the nested loops of the heaviest
-- measured queries (docs/44 §5) and its covering key is 40% larger.
--
-- The five drops run in one transaction and each takes an ACCESS EXCLUSIVE
-- lock, held to the commit: reads as well as writes on these tables wait
-- for a few seconds, and the drop waits for any long query already reading
-- them. Merge with no sync running and no heavy report loading. If the web
-- start fails, read _prisma_migrations before redeploying (P3009 needs
-- `prisma migrate resolve`).

-- DropIndex
DROP INDEX "order_shipments_orderId_idx";

-- DropIndex
DROP INDEX "product_variants_productId_idx";

-- DropIndex
DROP INDEX "products_storeId_idx";

-- DropIndex
DROP INDEX "customers_storeId_idx";

-- DropIndex
DROP INDEX "categories_storeId_idx";
