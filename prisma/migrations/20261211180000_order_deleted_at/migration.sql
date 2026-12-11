-- DAT-01q (December 11, 2026; owner decision DAT-POL-9): orders the store no
-- longer has are retired, never deleted. A nullable "deletedAt" marks an
-- order that was absent from its store's latest successful full walk and that
-- the store answered 404 to when asked for it by id. The row keeps its items,
-- shipments and customer link; every list, count and figure reads only rows
-- where "deletedAt" IS NULL. Only services/orders/order-retirement.ts sets it,
-- through `pnpm orders:retire-unreturned`; the order sync clears it if the
-- store ever returns the order again.
--
-- No index: every existing order query keeps its index and adds a residual
-- "deletedAt" IS NULL filter, which about 700 of roughly 97,000 rows fail.
-- Adding a nullable column without a default changes only the catalogue in
-- PostgreSQL: no table rewrite, a brief ACCESS EXCLUSIVE lock.

-- AlterTable
ALTER TABLE "orders" ADD COLUMN     "deletedAt" TIMESTAMP(3);
