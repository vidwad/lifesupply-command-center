-- Marketing Intelligence data foundation (January 8, 2027 UTC in the
-- migration order; owner's brief of December 31, 2026; docs/49 §4, MI-01).
-- Additive: nine new tables and their keys; no existing table or column is
-- changed.
--
-- Paid-media figures as the platforms report them, imported from their own
-- exports with a preview and a person's confirmation. Every fact row belongs
-- to the import run that brought it: a later run for the same campaign and
-- day supersedes it without overwriting it, and a reversed run stops counting
-- without any row being deleted. Advertised-item facts are a separate grain
-- from campaign facts and are never summed with them. Targets and budgets are
-- effective-dated and versioned; other marketing expenses are kept apart from
-- media spend and are voided, never deleted.

-- CreateTable
CREATE TABLE "ad_accounts" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "externalKey" TEXT NOT NULL,
    "name" TEXT,
    "currency" TEXT NOT NULL,
    "timeZone" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "ad_accounts_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_campaigns" (
    "id" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "externalId" TEXT NOT NULL,
    "name" TEXT NOT NULL,
    "campaignType" TEXT,
    "status" TEXT,
    "brandClass" TEXT NOT NULL DEFAULT 'unknown',
    "tier" TEXT,
    "firstSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "lastSeenAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_campaigns_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_import_runs" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "source" TEXT NOT NULL,
    "fileName" TEXT NOT NULL,
    "checksum" TEXT NOT NULL,
    "grain" TEXT NOT NULL,
    "dateFrom" DATE,
    "dateTo" DATE,
    "currency" TEXT NOT NULL,
    "rowsRead" INTEGER NOT NULL DEFAULT 0,
    "rowsStored" INTEGER NOT NULL DEFAULT 0,
    "rowsRejected" INTEGER NOT NULL DEFAULT 0,
    "status" TEXT NOT NULL DEFAULT 'pending',
    "preview" JSONB,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "confirmedById" TEXT,
    "confirmedAt" TIMESTAMP(3),
    "reversedById" TEXT,
    "reversedAt" TIMESTAMP(3),
    "reverseReason" TEXT,

    CONSTRAINT "marketing_import_runs_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_campaign_daily" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "adCampaignId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "spend" DECIMAL(14,4) NOT NULL,
    "impressions" INTEGER,
    "clicks" INTEGER,

    CONSTRAINT "ad_campaign_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_conversion_daily" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "adCampaignId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "conversionAction" TEXT NOT NULL,
    "attribution" TEXT,
    "conversions" DECIMAL(14,4),
    "conversionValue" DECIMAL(14,4),

    CONSTRAINT "ad_conversion_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_item_daily" (
    "id" TEXT NOT NULL,
    "importRunId" TEXT NOT NULL,
    "adAccountId" TEXT NOT NULL,
    "adCampaignId" TEXT NOT NULL,
    "date" DATE NOT NULL,
    "itemId" TEXT NOT NULL,
    "offerId" TEXT,
    "spend" DECIMAL(14,4),
    "impressions" INTEGER,
    "clicks" INTEGER,
    "conversions" DECIMAL(14,4),
    "conversionValue" DECIMAL(14,4),

    CONSTRAINT "ad_item_daily_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "ad_item_mappings" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "platform" TEXT NOT NULL,
    "itemId" TEXT NOT NULL,
    "productId" TEXT,
    "variantId" TEXT,
    "status" TEXT NOT NULL DEFAULT 'unmapped',
    "method" TEXT,
    "reviewedById" TEXT,
    "reviewedAt" TIMESTAMP(3),
    "effectiveFrom" DATE NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "effectiveTo" DATE,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "ad_item_mappings_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_targets" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "scope" TEXT NOT NULL,
    "scopeRef" TEXT,
    "metric" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "value" DECIMAL(14,4) NOT NULL,
    "currency" TEXT,
    "version" INTEGER NOT NULL DEFAULT 1,
    "comment" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "supersededAt" TIMESTAMP(3),

    CONSTRAINT "marketing_targets_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "marketing_expenses" (
    "id" TEXT NOT NULL,
    "storeId" TEXT NOT NULL,
    "periodStart" DATE NOT NULL,
    "periodEnd" DATE NOT NULL,
    "category" TEXT NOT NULL,
    "amount" DECIMAL(14,4) NOT NULL,
    "currency" TEXT NOT NULL,
    "includesMedia" BOOLEAN NOT NULL DEFAULT false,
    "allocationStatus" TEXT NOT NULL DEFAULT 'unallocated',
    "note" TEXT,
    "createdById" TEXT,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "voidedAt" TIMESTAMP(3),
    "voidedById" TEXT,

    CONSTRAINT "marketing_expenses_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE INDEX "ad_accounts_storeId_idx" ON "ad_accounts"("storeId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_accounts_platform_externalKey_key" ON "ad_accounts"("platform", "externalKey");

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaigns_adAccountId_externalId_key" ON "ad_campaigns"("adAccountId", "externalId");

-- CreateIndex
CREATE INDEX "marketing_import_runs_adAccountId_status_confirmedAt_idx" ON "marketing_import_runs"("adAccountId", "status", "confirmedAt");

-- CreateIndex
CREATE INDEX "marketing_import_runs_storeId_status_idx" ON "marketing_import_runs"("storeId", "status");

-- CreateIndex
CREATE INDEX "marketing_import_runs_checksum_idx" ON "marketing_import_runs"("checksum");

-- CreateIndex
CREATE INDEX "ad_campaign_daily_adCampaignId_date_idx" ON "ad_campaign_daily"("adCampaignId", "date");

-- CreateIndex
CREATE INDEX "ad_campaign_daily_adAccountId_date_idx" ON "ad_campaign_daily"("adAccountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ad_campaign_daily_importRunId_adCampaignId_date_key" ON "ad_campaign_daily"("importRunId", "adCampaignId", "date");

-- CreateIndex
CREATE INDEX "ad_conversion_daily_adCampaignId_date_idx" ON "ad_conversion_daily"("adCampaignId", "date");

-- CreateIndex
CREATE INDEX "ad_conversion_daily_adAccountId_date_idx" ON "ad_conversion_daily"("adAccountId", "date");

-- CreateIndex
CREATE UNIQUE INDEX "ad_conversion_daily_importRunId_adCampaignId_date_conversio_key" ON "ad_conversion_daily"("importRunId", "adCampaignId", "date", "conversionAction");

-- CreateIndex
CREATE INDEX "ad_item_daily_adAccountId_date_idx" ON "ad_item_daily"("adAccountId", "date");

-- CreateIndex
CREATE INDEX "ad_item_daily_itemId_idx" ON "ad_item_daily"("itemId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_item_daily_importRunId_adCampaignId_date_itemId_key" ON "ad_item_daily"("importRunId", "adCampaignId", "date", "itemId");

-- CreateIndex
CREATE INDEX "ad_item_mappings_productId_idx" ON "ad_item_mappings"("productId");

-- CreateIndex
CREATE UNIQUE INDEX "ad_item_mappings_storeId_platform_itemId_effectiveFrom_key" ON "ad_item_mappings"("storeId", "platform", "itemId", "effectiveFrom");

-- CreateIndex
CREATE INDEX "marketing_targets_storeId_metric_periodStart_idx" ON "marketing_targets"("storeId", "metric", "periodStart");

-- CreateIndex
CREATE INDEX "marketing_expenses_storeId_periodStart_idx" ON "marketing_expenses"("storeId", "periodStart");

-- AddForeignKey
ALTER TABLE "ad_accounts" ADD CONSTRAINT "ad_accounts_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaigns" ADD CONSTRAINT "ad_campaigns_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "ad_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_import_runs" ADD CONSTRAINT "marketing_import_runs_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_import_runs" ADD CONSTRAINT "marketing_import_runs_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "ad_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaign_daily" ADD CONSTRAINT "ad_campaign_daily_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "ad_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaign_daily" ADD CONSTRAINT "ad_campaign_daily_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "marketing_import_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_campaign_daily" ADD CONSTRAINT "ad_campaign_daily_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_conversion_daily" ADD CONSTRAINT "ad_conversion_daily_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "ad_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_conversion_daily" ADD CONSTRAINT "ad_conversion_daily_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "marketing_import_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_conversion_daily" ADD CONSTRAINT "ad_conversion_daily_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_item_daily" ADD CONSTRAINT "ad_item_daily_adAccountId_fkey" FOREIGN KEY ("adAccountId") REFERENCES "ad_accounts"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_item_daily" ADD CONSTRAINT "ad_item_daily_importRunId_fkey" FOREIGN KEY ("importRunId") REFERENCES "marketing_import_runs"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_item_daily" ADD CONSTRAINT "ad_item_daily_adCampaignId_fkey" FOREIGN KEY ("adCampaignId") REFERENCES "ad_campaigns"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "ad_item_mappings" ADD CONSTRAINT "ad_item_mappings_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_targets" ADD CONSTRAINT "marketing_targets_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "marketing_expenses" ADD CONSTRAINT "marketing_expenses_storeId_fkey" FOREIGN KEY ("storeId") REFERENCES "stores"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

