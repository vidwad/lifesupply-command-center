-- One competitor list for price checks, product comparisons and photo
-- searches (January 6, 2027 UTC in the migration order; owner decisions of
-- December 31, 2026). Additive: one enum, five columns on
-- pricing_competitors and one on pricing_rules, all with defaults or nullable.
--
-- Each site gets a type (manufacturer, distributor, competitor retailer,
-- marketplace) and what it may be used for. A manufacturer is never used for
-- price checks; the application refuses that combination. The creator of a
-- competitor or a pricing rule is recorded so that a Super Admin's entry can be
-- changed only by a Super Admin. Rows from before have no creator.

-- CreateEnum
CREATE TYPE "CompetitorSiteType" AS ENUM ('manufacturer', 'distributor', 'competitor_retailer', 'marketplace');

-- AlterTable
ALTER TABLE "pricing_competitors" ADD COLUMN "siteType" "CompetitorSiteType" NOT NULL DEFAULT 'competitor_retailer',
ADD COLUMN "useForPriceChecks" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "useForComparisons" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "useForPhotos" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN "createdById" TEXT;

-- AlterTable
ALTER TABLE "pricing_rules" ADD COLUMN "createdById" TEXT;
