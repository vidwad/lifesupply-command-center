-- Store photos in Product Studio (January 2, 2027 UTC; product owner's
-- instruction of December 29, 2026). Additive.
--
-- A photo from a store listing (the project's own, or the same SKU on
-- another store) can be brought into a project as an authoritative source
-- photograph, kept as one of the product's images, or both. A kept photo that
-- is not a source is stored under the new asset kind "kept", which research
-- and generation never read. Four new columns record where a store photo came
-- from and whether it is kept; every existing row keeps origin null and
-- keepForListing false.

-- AlterEnum
ALTER TYPE "ProductStudioAssetKind" ADD VALUE 'kept';

-- AlterTable
ALTER TABLE "product_studio_assets" ADD COLUMN     "keepForListing" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "origin" TEXT,
ADD COLUMN     "storeImageId" INTEGER,
ADD COLUMN     "storeProductId" TEXT;
