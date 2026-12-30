-- Linking a Product Studio project to the same product on other stores
-- (January 3, 2027 UTC; product owner's instruction of December 29, 2026).
-- Additive: one new table, nothing existing changes.
--
-- A project keeps its own product as its main listing. Each row here links
-- another store's listing of the same product, and records when a Super
-- Admin approved using the project's published images, kept store photos
-- and description there. What was actually sent to each listing is in
-- product_studio_publish_logs, keyed by its productId, as for the main one.


-- CreateTable
CREATE TABLE "product_studio_listings" (
    "id" TEXT NOT NULL,
    "projectId" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "linkedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "approvedById" TEXT,
    "approvedFingerprint" TEXT,
    "publishingUntil" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "product_studio_listings_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_studio_listings_productId_idx" ON "product_studio_listings"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "product_studio_listings_projectId_productId_key" ON "product_studio_listings"("projectId", "productId");

-- AddForeignKey
ALTER TABLE "product_studio_listings" ADD CONSTRAINT "product_studio_listings_projectId_fkey" FOREIGN KEY ("projectId") REFERENCES "product_studio_projects"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_studio_listings" ADD CONSTRAINT "product_studio_listings_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_studio_listings" ADD CONSTRAINT "product_studio_listings_linkedById_fkey" FOREIGN KEY ("linkedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "product_studio_listings" ADD CONSTRAINT "product_studio_listings_approvedById_fkey" FOREIGN KEY ("approvedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

