-- Clinic supply lists and reorder drafts (December 30, 2026 UTC; CLN-02,
-- docs/90-day-program/work-packages/CLN-01.md). Additive.
--
-- Seven new, empty tables and three new enums for a clinic account's sites,
-- members, standing supply lists and reorder drafts. Nothing existing is
-- rewritten: the only links to existing tables are foreign keys from the new
-- ones. A draft is a request inside the Command Center; no table here is
-- read by an order sync, a sales figure or a store write.

-- CreateEnum
CREATE TYPE "ClinicMemberRole" AS ENUM ('buyer', 'admin');

-- CreateEnum
CREATE TYPE "ReorderDraftKind" AS ENUM ('order', 'quote');

-- CreateEnum
CREATE TYPE "ReorderDraftStatus" AS ENUM ('draft', 'submitted', 'approved', 'returned', 'placed', 'acknowledged', 'cancelled');

-- CreateTable
CREATE TABLE "clinic_accounts" (
    "id" TEXT NOT NULL,
    "customerId" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'active',
    "termsReference" TEXT,
    "approvedById" TEXT,
    "approvedAt" TIMESTAMP(3),
    "isSynthetic" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinic_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_sites" (
    "id" TEXT NOT NULL,
    "clinicAccountId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "address" JSONB,
    "active" BOOLEAN NOT NULL DEFAULT true,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "clinic_sites_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "clinic_account_members" (
    "id" TEXT NOT NULL,
    "clinicAccountId" TEXT NOT NULL,
    "userId" TEXT NOT NULL,
    "role" "ClinicMemberRole" NOT NULL,
    "siteIds" TEXT[],
    "addedById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "clinic_account_members_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_lists" (
    "id" TEXT NOT NULL,
    "clinicAccountId" TEXT NOT NULL,
    "siteId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_lists_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "supply_list_lines" (
    "id" TEXT NOT NULL,
    "supplyListId" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "productName" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "packDescription" TEXT,
    "defaultQty" INTEGER NOT NULL,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "supply_list_lines_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reorder_drafts" (
    "id" TEXT NOT NULL,
    "clinicAccountId" TEXT NOT NULL,
    "supplyListId" TEXT,
    "siteId" TEXT NOT NULL,
    "kind" "ReorderDraftKind" NOT NULL DEFAULT 'order',
    "status" "ReorderDraftStatus" NOT NULL DEFAULT 'draft',
    "notes" TEXT,
    "createdById" TEXT,
    "submittedById" TEXT,
    "submittedAt" TIMESTAMP(3),
    "approvalId" TEXT,
    "returnReason" TEXT,
    "decidedById" TEXT,
    "decidedAt" TIMESTAMP(3),
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reorder_drafts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "reorder_draft_lines" (
    "id" TEXT NOT NULL,
    "reorderDraftId" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "productName" TEXT NOT NULL,
    "sku" TEXT NOT NULL,
    "packDescription" TEXT,
    "requestedQty" INTEGER NOT NULL,
    "cabinetCountEntered" INTEGER,
    "unitPriceAtDraft" DECIMAL(12,2) NOT NULL,
    "priceSource" TEXT NOT NULL DEFAULT 'list_unverified',
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "reorder_draft_lines_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "clinic_accounts_customerId_key" ON "clinic_accounts"("customerId");

-- CreateIndex
CREATE INDEX "clinic_accounts_storeId_idx" ON "clinic_accounts"("storeId");

-- CreateIndex
CREATE INDEX "clinic_sites_clinicAccountId_idx" ON "clinic_sites"("clinicAccountId");

-- CreateIndex
CREATE INDEX "clinic_account_members_userId_idx" ON "clinic_account_members"("userId");

-- CreateIndex
CREATE UNIQUE INDEX "clinic_account_members_clinicAccountId_userId_key" ON "clinic_account_members"("clinicAccountId", "userId");

-- CreateIndex
CREATE INDEX "supply_lists_clinicAccountId_idx" ON "supply_lists"("clinicAccountId");

-- CreateIndex
CREATE INDEX "supply_lists_siteId_idx" ON "supply_lists"("siteId");

-- CreateIndex
CREATE INDEX "supply_list_lines_productId_idx" ON "supply_list_lines"("productId");

-- CreateIndex
CREATE INDEX "supply_list_lines_variantId_idx" ON "supply_list_lines"("variantId");

-- CreateIndex
CREATE UNIQUE INDEX "supply_list_lines_supplyListId_variantId_key" ON "supply_list_lines"("supplyListId", "variantId");

-- CreateIndex
CREATE INDEX "reorder_drafts_clinicAccountId_status_idx" ON "reorder_drafts"("clinicAccountId", "status");

-- CreateIndex
CREATE INDEX "reorder_drafts_siteId_idx" ON "reorder_drafts"("siteId");

-- CreateIndex
CREATE INDEX "reorder_drafts_approvalId_idx" ON "reorder_drafts"("approvalId");

-- CreateIndex
CREATE INDEX "reorder_draft_lines_reorderDraftId_idx" ON "reorder_draft_lines"("reorderDraftId");

-- CreateIndex
CREATE INDEX "reorder_draft_lines_productId_idx" ON "reorder_draft_lines"("productId");

-- CreateIndex
CREATE INDEX "reorder_draft_lines_variantId_idx" ON "reorder_draft_lines"("variantId");

-- AddForeignKey
ALTER TABLE "clinic_accounts" ADD CONSTRAINT "clinic_accounts_customerId_fkey" FOREIGN KEY ("customerId") REFERENCES "customers"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_accounts" ADD CONSTRAINT "clinic_accounts_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_sites" ADD CONSTRAINT "clinic_sites_clinicAccountId_fkey" FOREIGN KEY ("clinicAccountId") REFERENCES "clinic_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_account_members" ADD CONSTRAINT "clinic_account_members_clinicAccountId_fkey" FOREIGN KEY ("clinicAccountId") REFERENCES "clinic_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "clinic_account_members" ADD CONSTRAINT "clinic_account_members_userId_fkey" FOREIGN KEY ("userId") REFERENCES "users"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_lists" ADD CONSTRAINT "supply_lists_clinicAccountId_fkey" FOREIGN KEY ("clinicAccountId") REFERENCES "clinic_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_lists" ADD CONSTRAINT "supply_lists_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "clinic_sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_list_lines" ADD CONSTRAINT "supply_list_lines_supplyListId_fkey" FOREIGN KEY ("supplyListId") REFERENCES "supply_lists"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_list_lines" ADD CONSTRAINT "supply_list_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "supply_list_lines" ADD CONSTRAINT "supply_list_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_drafts" ADD CONSTRAINT "reorder_drafts_clinicAccountId_fkey" FOREIGN KEY ("clinicAccountId") REFERENCES "clinic_accounts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_drafts" ADD CONSTRAINT "reorder_drafts_supplyListId_fkey" FOREIGN KEY ("supplyListId") REFERENCES "supply_lists"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_drafts" ADD CONSTRAINT "reorder_drafts_siteId_fkey" FOREIGN KEY ("siteId") REFERENCES "clinic_sites"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_drafts" ADD CONSTRAINT "reorder_drafts_createdById_fkey" FOREIGN KEY ("createdById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_drafts" ADD CONSTRAINT "reorder_drafts_submittedById_fkey" FOREIGN KEY ("submittedById") REFERENCES "users"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_draft_lines" ADD CONSTRAINT "reorder_draft_lines_reorderDraftId_fkey" FOREIGN KEY ("reorderDraftId") REFERENCES "reorder_drafts"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_draft_lines" ADD CONSTRAINT "reorder_draft_lines_productId_fkey" FOREIGN KEY ("productId") REFERENCES "products"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "reorder_draft_lines" ADD CONSTRAINT "reorder_draft_lines_variantId_fkey" FOREIGN KEY ("variantId") REFERENCES "product_variants"("id") ON DELETE SET NULL ON UPDATE CASCADE;

