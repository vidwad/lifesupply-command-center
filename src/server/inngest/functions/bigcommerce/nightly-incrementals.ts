/**
 * Nightly incremental BigCommerce syncs (DAT-01c, December 10, 2026): three
 * crons, one per entity, staggered half an hour apart at a quiet hour in
 * Toronto and away from the 03:15 UTC audit-retention job and the six-hourly
 * delay sweep. Each only dispatches; the existing sync functions do the work.
 * Read-only toward BigCommerce. To stop them, pause the functions in the
 * Inngest dashboard or revert this file.
 */
import { inngest } from "@/server/inngest/client";
import { dispatchScheduledIncremental, NIGHTLY_CRONS } from "@/server/services/sync/scheduled-sync";

export const nightlyProductsIncremental = inngest.createFunction(
  {
    id: "bc-nightly-products-incremental",
    name: "BigCommerce — Nightly Products Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.products }],
    concurrency: { limit: 1 },
  },
  async () => dispatchScheduledIncremental("products"),
);

export const nightlyCustomersIncremental = inngest.createFunction(
  {
    id: "bc-nightly-customers-incremental",
    name: "BigCommerce — Nightly Customers Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.customers }],
    concurrency: { limit: 1 },
  },
  async () => dispatchScheduledIncremental("customers"),
);

export const nightlyOrdersIncremental = inngest.createFunction(
  {
    id: "bc-nightly-orders-incremental",
    name: "BigCommerce — Nightly Orders Incremental",
    triggers: [{ cron: NIGHTLY_CRONS.orders }],
    concurrency: { limit: 1 },
  },
  async () => dispatchScheduledIncremental("orders"),
);
