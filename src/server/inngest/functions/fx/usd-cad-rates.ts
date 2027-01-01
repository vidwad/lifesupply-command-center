/**
 * Reads the Bank of Canada's USD/CAD daily rate each weekday evening (owner
 * decision, 2026-12-31). The rate is published around 16:30 Eastern; this
 * runs at 22:30 UTC, and reads the last ten days so a missed day fills in.
 * One public GET and inserts into exchange_rates only: idempotent, so the
 * default retries are safe.
 */
import { inngest } from "@/server/inngest/client";
import { refreshUsdCadRates } from "@/server/services/fx/rates";

export const USD_CAD_RATES_EVENT = "fx/usd-cad-rates.requested";

export const usdCadRates = inngest.createFunction(
  {
    id: "fx-usd-cad-rates",
    name: "FX — USD/CAD daily rate",
    triggers: [{ cron: "30 22 * * 1-5" }, { event: USD_CAD_RATES_EVENT }],
    concurrency: { limit: 1 },
  },
  async () => refreshUsdCadRates({ recent: 10 }),
);
