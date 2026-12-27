-- Supplier price send: retries in rotation (December 27, 2026 UTC). Additive.
--
-- Two nullable timestamps: when a send last tried a draft line, and when a
-- rollback last tried a log row and could not put it back. Lines and rows
-- being tried again are taken least recently tried first, so a few that the
-- store keeps rejecting cannot lead every press and hold up the others.
-- Nullable columns without defaults rewrite nothing and hold their locks for
-- an instant. No index: the queries that order by them are already narrowed
-- to one update's retry lines by existing indexes.

-- AlterTable
ALTER TABLE "supplier_price_send_logs" ADD COLUMN     "rollbackTriedAt" TIMESTAMP(3);

-- AlterTable
ALTER TABLE "supplier_price_update_items" ADD COLUMN     "sendTriedAt" TIMESTAMP(3);

