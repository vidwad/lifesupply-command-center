-- Who chose a Product Studio project's main image, and when (January 5, 2027
-- UTC in the migration order; owner decision of December 31, 2026: a Super
-- Admin's work can only be changed by a Super Admin). Additive: two nullable
-- columns, filled for existing choices from the audit trail.
--
-- The chooser was read from the audit log, which is written after the update,
-- swallows its own errors and is pruned after a year; a choice needs a record
-- that lives with it. Cleared whenever the choice is cleared.

-- AlterTable
ALTER TABLE "product_studio_projects" ADD COLUMN "mainImageChosenById" TEXT,
ADD COLUMN "mainImageChosenAt" TIMESTAMP(3);

-- Backfill: the latest main-image audit row of each project that has a choice.
UPDATE "product_studio_projects" p
SET "mainImageChosenById" = a."actorUserId",
    "mainImageChosenAt" = a."createdAt"
FROM (
  SELECT DISTINCT ON ("entityId") "entityId", "actorUserId", "createdAt"
  FROM "audit_logs"
  WHERE "entityType" = 'ProductStudioProject'
    AND "action" = 'product_studio.main_image_set'
  ORDER BY "entityId", "createdAt" DESC
) a
WHERE p."id" = a."entityId" AND p."mainImageAssetId" IS NOT NULL;
