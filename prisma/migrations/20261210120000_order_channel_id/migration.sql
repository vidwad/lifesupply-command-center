-- Order channel (DAT-01g, 90-day program, 2026-12-10).
--
-- Records the BigCommerce channel_id an order was placed on, so an order
-- from a future Catalyst prelaunch channel can be told apart from the
-- Stencil storefront (channel 1) before any test order is placed. Nullable
-- and additive: the sync fills it for every order it touches, and
-- `pnpm orders:backfill-channel` fills the rest from the payload already
-- stored in metadata.bcRaw. The sale rule does not read it until DAT-POL-8
-- is decided. The index serves per-store channel counts and a later
-- exclusion of test channels.
--
-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "channelId" INTEGER;

-- CreateIndex
CREATE INDEX "orders_storeId_channelId_idx" ON "orders"("storeId", "channelId");
