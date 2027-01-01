-- Daily exchange rates (January 7, 2027 UTC in the migration order; owner
-- decision of December 31, 2026: every US-dollar price is converted to
-- Canadian dollars for comparison and reporting, with the rate shown).
-- Additive: one new table.
--
-- One row per currency pair and day, from the Bank of Canada's published
-- daily average (series FXUSDCAD: Canadian dollars per US dollar). The worker
-- reads the last few days each weekday; a conversion uses the latest rate on
-- record and shows its date.

-- CreateTable
CREATE TABLE "exchange_rates" (
    "id" TEXT NOT NULL,
    "base" TEXT NOT NULL,
    "quote" TEXT NOT NULL,
    "rateDate" DATE NOT NULL,
    "rate" DECIMAL(12,6) NOT NULL,
    "source" TEXT NOT NULL,
    "fetchedAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "exchange_rates_pkey" PRIMARY KEY ("id")
);

-- CreateIndex
CREATE UNIQUE INDEX "exchange_rates_base_quote_rateDate_key" ON "exchange_rates"("base", "quote", "rateDate");
