-- Filing created products under a store category (January 1, 2027 UTC;
-- product owner's instruction of December 28, 2026). Additive.
--
-- The first products created from a supplier's sheet went to
-- WellmartMedical.com with no category. Five nullable columns on
-- "supplier_product_create_logs" record, for each created product, whether
-- it has been given a category since, which one, and when. No existing row
-- is rewritten: every column is null until a person runs the filing step.

-- AlterTable
ALTER TABLE "supplier_product_create_logs" ADD COLUMN     "categoryFiledAt" TIMESTAMP(3),
ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "categoryNote" TEXT,
ADD COLUMN     "categoryState" TEXT,
ADD COLUMN     "categoryTriedAt" TIMESTAMP(3);
