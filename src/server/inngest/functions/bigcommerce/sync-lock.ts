/**
 * One lock per store and entity for every BigCommerce sync run (DAT-01r,
 * December 11, 2026; review finding S4 of DAT-01c).
 *
 * Each sync function used to hold `limit: 1` keyed by store, which Inngest
 * scopes to the function: a full and an incremental run of the same entity
 * for the same store could run at once, upserting the same rows (and, for
 * products, deleting variants) side by side. The nightly guard skips a store
 * whose run is still marked running, but only within six hours, and the
 * LifeSupply.ca orders full walk took eight and a half; the Admin buttons
 * and the dispatch script have their own guards or none.
 *
 * The lock is environment-scoped with an explicit key, so both functions of
 * an entity share it: a second run waits for the first to finish and then
 * starts, reading its own watermark at that moment. Different entities, and
 * different stores, still run side by side as before.
 */
export type SyncEntity = "customers" | "orders" | "products";

export function syncLock(entity: SyncEntity) {
  return {
    limit: 1,
    scope: "env" as const,
    key: `"bc-sync-${entity}-" + event.data.storeId`,
  };
}
