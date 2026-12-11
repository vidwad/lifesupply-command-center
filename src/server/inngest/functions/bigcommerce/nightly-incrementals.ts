/**
 * Nightly incremental BigCommerce syncs (DAT-01c, December 10, 2026): three
 * crons, one per entity, staggered half an hour apart at a quiet hour in
 * Toronto and away from the 03:15 UTC audit-retention job and the six-hourly
 * delay sweep. Each only dispatches; the existing sync functions do the work.
 * Read-only toward BigCommerce. To stop them, pause the functions in the
 * Inngest dashboard or revert this file.
 *
 * No retries: a retry after a partial dispatch would find its own running
 * row and skip that store, so the next night is the retry. The orders cron
 * waits, within a bound, for tonight's customers run to finish first.
 */
import { inngest } from "@/server/inngest/client";
import {
  customersRunStillRunning,
  dispatchScheduledIncremental,
  NIGHTLY_CRONS,
  ORDERS_WAIT_FOR_CUSTOMERS,
} from "@/server/services/sync/scheduled-sync";

export const nightlyProductsIncremental = inngest.createFunction(
  {
    id: "bc-nightly-products-incremental",
    name: "BigCommerce — Nightly Products Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.products }],
    concurrency: { limit: 1 },
    retries: 0,
  },
  async ({ step }) => step.run("dispatch", () => dispatchScheduledIncremental("products")),
);

export const nightlyCustomersIncremental = inngest.createFunction(
  {
    id: "bc-nightly-customers-incremental",
    name: "BigCommerce — Nightly Customers Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.customers }],
    concurrency: { limit: 1 },
    retries: 0,
  },
  async ({ step }) => step.run("dispatch", () => dispatchScheduledIncremental("customers")),
);

export const nightlyOrdersIncremental = inngest.createFunction(
  {
    id: "bc-nightly-orders-incremental",
    name: "BigCommerce — Nightly Orders Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.orders }],
    concurrency: { limit: 1 },
    retries: 0,
  },
  async ({ step }) => {
    const { checks, intervalMinutes } = ORDERS_WAIT_FOR_CUSTOMERS;
    let note: string | null = null;
    for (let check = 0; check < checks; check++) {
      const busy = await step.run(`customers-running-${check}`, () => customersRunStillRunning());
      if (!busy) {
        if (check > 0)
          note = `waited ${check * intervalMinutes} minutes for tonight's customers run`;
        break;
      }
      if (check === checks - 1) {
        note = `gave up after ${check * intervalMinutes} minutes; a customers run is still running`;
        break;
      }
      await step.sleep(`wait-customers-${check}`, `${intervalMinutes}m`);
    }
    return step.run("dispatch", () => dispatchScheduledIncremental("orders", new Date(), note));
  },
);
