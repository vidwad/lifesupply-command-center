-- Supplier price update: keep the whole sheet line for a new product
-- (December 17, 2026 UTC; product owner). For a product on the supplier's
-- sheet that the store does not have, every headed cell of its line is kept
-- by heading, so that nothing the supplier sent is lost when the product is
-- later added. A line for a listing the store already has leaves this null:
-- only its price is proposed.
--
-- A nullable column without a default rewrites nothing and holds its lock for
-- an instant. No index: nothing filters on it.

-- AlterTable
ALTER TABLE "supplier_price_update_items" ADD COLUMN "sheetDetails" JSONB;
