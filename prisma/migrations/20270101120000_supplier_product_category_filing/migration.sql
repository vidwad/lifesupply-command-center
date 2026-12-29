-- Filing created products under a store category (January 1, 2027 UTC;
-- product owner's instruction of December 28, 2026). Additive.
--
-- The first products created from a supplier's sheet went to
-- WellmartMedical.com with no category. Five nullable columns on
-- "supplier_product_create_logs" record, for each created product, whether
-- it has been given a category since, which one, and when.
--
-- A product whose own creation request carried a category (every one since
-- that was added, 2,606 on LifeSupply.ca where this runs) was filed when it
-- was created: its row is marked so here, from the request the row itself
-- recorded, so the filing step is not offered work that is already done.
-- Every other row keeps all five columns null until a person runs the step.

-- AlterTable
ALTER TABLE "supplier_product_create_logs" ADD COLUMN     "categoryFiledAt" TIMESTAMP(3),
ADD COLUMN     "categoryId" TEXT,
ADD COLUMN     "categoryNote" TEXT,
ADD COLUMN     "categoryState" TEXT,
ADD COLUMN     "categoryTriedAt" TIMESTAMP(3);

-- Created with a category: filed already.
UPDATE "supplier_product_create_logs"
SET "categoryState" = 'filed',
    "categoryId" = "requestPayload" #>> '{body,categories,0}',
    "categoryFiledAt" = "completedAt"
WHERE "status" = 'sent'
  AND "bigcommerceProductId" IS NOT NULL
  AND jsonb_typeof("requestPayload" #> '{body,categories}') = 'array'
  AND ("requestPayload" #>> '{body,categories,0}') ~ '^[1-9][0-9]*$';
