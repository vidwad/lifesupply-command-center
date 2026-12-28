/**
 * Worker function for a background run of the supplier price send.
 *
 * THE ONLY BACKGROUND FUNCTION THAT CAN CHANGE A PRICE IN A STORE.
 *
 * Owner decision, December 27, 2026: the send may run on the worker, as the
 * catalogue sync does, when a person starts it. Everything about what a run
 * may do is in `services/pricing/supplier-price-send/run.ts`; this file only
 * receives the event that `startSupplierPriceRun` sends and hands the run
 * over, with the one thing the service does not keep for itself: a timer.
 *
 * There is no cron trigger here and there must never be one: a run exists
 * because a person pressed a button, and a test fails if this function gains
 * a schedule or a second trigger.
 *
 * No retries. A run that fails is not started again by itself: each line's
 * state is in the database, so a person starts another run and it carries on
 * from where this one stopped.
 */
import { inngest } from "@/server/inngest/client";
import {
  executeSupplierPriceRun,
  SUPPLIER_PRICE_RUN_EVENT,
} from "@/server/services/pricing/supplier-price-send/run";

const sleep = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

export const supplierPriceSendRun = inngest.createFunction(
  {
    id: "pricing-supplier-price-send-run",
    name: "Pricing — Supplier price send (started by a person)",
    triggers: [{ event: SUPPLIER_PRICE_RUN_EVENT }],
    // One run at a time across the whole environment: two stores' runs would
    // share the worker and, for one store, the store's request limit.
    concurrency: { limit: 1, scope: "env", key: '"supplier-price-send-run"' },
    retries: 0,
  },
  async ({ event }) => {
    const { runId } = event.data as { runId: string };
    return executeSupplierPriceRun(runId, { sleep });
  },
);
