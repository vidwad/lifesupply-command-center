-- Product tiers (docs/49 §18; owner approval 2027-01-02: "yes, build product tiers with the new table").
-- Purely additive: one new table, its two indexes and a foreign key to products.
-- A tier is proposed by a person and approved or rejected by another; rows are never deleted.

-- CreateTable
CREATE TABLE "product_tiers" (
    "id" TEXT NOT NULL,
    "productId" TEXT NOT NULL,
    "tier" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'proposed',
    "reason" TEXT,
    "proposedById" TEXT,
    "proposedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "decisionNote" TEXT,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "product_tiers_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "product_tiers_productId_status_idx" ON "product_tiers"("productId", "status");

-- CreateIndex
CREATE INDEX "product_tiers_status_proposedAt_idx" ON "product_tiers"("status", "proposedAt");

-- AddForeignKey
ALTER TABLE "product_tiers" ADD CONSTRAINT "product_tiers_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

