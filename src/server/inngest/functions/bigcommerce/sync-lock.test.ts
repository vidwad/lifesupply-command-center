/**
 * DAT-01r: a full and an incremental run of the same entity for the same
 * store never run at once; different entities and stores still can.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ prisma: {} }));

import { syncBcCustomersFull, syncBcCustomersIncremental } from "./sync-customers";
import { syncBcOrdersFull, syncBcOrdersIncremental } from "./sync-orders";
import { syncBcProductsFull, syncBcProductsIncremental } from "./sync-products";
import { syncLock } from "./sync-lock";

type WithOpts = { opts: { concurrency?: unknown } };
const concurrencyOf = (fn: unknown) => (fn as WithOpts).opts.concurrency;

describe("syncLock", () => {
  it("is one environment-wide lock per entity and store", () => {
    expect(syncLock("orders")).toEqual({
      limit: 1,
      scope: "env",
      key: '"bc-sync-orders-" + event.data.storeId',
    });
  });

  it("gives each entity its own key", () => {
    const keys = (["customers", "orders", "products"] as const).map((e) => syncLock(e).key);
    expect(new Set(keys).size).toBe(3);
  });
});

describe("the six BigCommerce sync functions", () => {
  it.each([
    ["customers", syncBcCustomersFull, syncBcCustomersIncremental],
    ["orders", syncBcOrdersFull, syncBcOrdersIncremental],
    ["products", syncBcProductsFull, syncBcProductsIncremental],
  ] as const)("full and incremental %s share one lock", (entity, full, incremental) => {
    expect(concurrencyOf(full)).toEqual(syncLock(entity));
    expect(concurrencyOf(incremental)).toEqual(syncLock(entity));
  });
});
