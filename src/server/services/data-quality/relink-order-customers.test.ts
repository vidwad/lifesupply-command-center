/**
 * The relink's plan is pure and its write surface is one statement; both are
 * asserted here, with a fixture that mirrors the production shape found on
 * December 9, 2026: registered orders whose account now exists, registered
 * orders whose account still does not, guest orders and a payload-less row.
 */
import { describe, expect, it, vi } from "vitest";

import {
  applyRelink,
  planRelink,
  unlinkedOrdersSql,
  type UnlinkedOrderRow,
} from "./relink-order-customers";

const rows: UnlinkedOrderRow[] = [
  { orderId: "o1", storeId: "ls", bcCustomerId: "1001", customerId: "c1" },
  { orderId: "o2", storeId: "ls", bcCustomerId: "1001", customerId: "c1" },
  { orderId: "o3", storeId: "wm", bcCustomerId: "77", customerId: "c7" },
  { orderId: "o4", storeId: "ls", bcCustomerId: "2002", customerId: null },
  { orderId: "o5", storeId: "ls", bcCustomerId: "0", customerId: null },
  { orderId: "o6", storeId: "wm", bcCustomerId: null, customerId: null },
  { orderId: "o7", storeId: "wm", bcCustomerId: "not-a-number", customerId: null },
];

describe("planRelink", () => {
  it("links only registered orders whose customer exists, and counts the rest by reason", () => {
    const plan = planRelink(rows);
    expect(plan.linkable).toEqual([
      { orderId: "o1", customerId: "c1", storeId: "ls" },
      { orderId: "o2", customerId: "c1", storeId: "ls" },
      { orderId: "o3", customerId: "c7", storeId: "wm" },
    ]);
    expect(plan.linkableByStore).toEqual({ ls: 2, wm: 1 });
    expect(plan.registeredStillMissing).toBe(1);
    expect(plan.guest).toBe(1);
    expect(plan.noPayload).toBe(2);
  });

  it("never links a guest order even when the query happened to find a customer", () => {
    const plan = planRelink([{ orderId: "g", storeId: "ls", bcCustomerId: "0", customerId: "cx" }]);
    expect(plan.linkable).toEqual([]);
    expect(plan.guest).toBe(1);
  });

  it("plans nothing before the full sync has created the accounts", () => {
    const plan = planRelink(rows.filter((r) => r.customerId === null));
    expect(plan.linkable).toEqual([]);
    expect(plan.registeredStillMissing).toBe(1);
  });
});

describe("unlinkedOrdersSql", () => {
  it("reads only unlinked synced orders and joins the customer by store and BigCommerce id", () => {
    const sql = unlinkedOrdersSql().text.replace(/\s+/g, " ");
    expect(sql).toContain(`WHERE o."customerId" IS NULL`);
    expect(sql).toContain(`o."sourceSystem" = $`);
    expect(sql).toContain(`c."sourceId" = o.metadata -> 'bcRaw' ->> 'customer_id'`);
    expect(sql).toContain(`c."storeId" = o."storeId"`);
    expect(sql).toContain(`c."deletedAt" IS NULL`);
    expect(sql).not.toContain(`AND o."storeId" = $`);
    expect(unlinkedOrdersSql("store-1").values).toContain("store-1");
  });
});

describe("applyRelink", () => {
  it("updates only still-unlinked orders, in batches, and returns the changed count", async () => {
    const executeRaw = vi.fn().mockResolvedValue(2);
    const linkable = Array.from({ length: 1001 }, (_, i) => ({
      orderId: `o${i}`,
      customerId: "c",
    }));
    const changed = await applyRelink(linkable, { $executeRaw: executeRaw } as never);
    expect(executeRaw).toHaveBeenCalledTimes(3);
    expect(changed).toBe(6);
    const sql = (executeRaw.mock.calls[0]?.[0] as { text: string }).text.replace(/\s+/g, " ");
    expect(sql).toContain(`UPDATE orders o SET "customerId" = v.customer_id`);
    expect(sql).toContain(`AND o."customerId" IS NULL`);
    // A retired order (DAT-01q) is never relinked.
    expect(sql).toContain(`AND o."deletedAt" IS NULL`);
    expect(sql).not.toMatch(/\bDELETE\b|customers c SET/i);
  });

  it("writes nothing when there is nothing to link", async () => {
    const executeRaw = vi.fn();
    expect(await applyRelink([], { $executeRaw: executeRaw } as never)).toBe(0);
    expect(executeRaw).not.toHaveBeenCalled();
  });
});

describe("relinkOrderCustomers", () => {
  it("plans without writing on a dry run, and recomputes once per affected store on apply", async () => {
    vi.resetModules();
    const queryRaw = vi.fn().mockResolvedValue(rows);
    const executeRaw = vi.fn().mockResolvedValue(3);
    const recompute = vi.fn().mockResolvedValue(5);
    vi.doMock("@/server/db/client", () => ({
      prisma: { $queryRaw: queryRaw, $executeRaw: executeRaw },
    }));
    vi.doMock("@/server/services/customers/lifetime-metrics", () => ({
      recomputeCustomerLifetimeMetrics: recompute,
    }));
    const { relinkOrderCustomers } = await import("./relink-order-customers");

    const dry = await relinkOrderCustomers({ apply: false });
    expect(dry.applied).toBe(false);
    expect(dry.plan.linkable).toHaveLength(3);
    expect(executeRaw).not.toHaveBeenCalled();
    expect(recompute).not.toHaveBeenCalled();

    const applied = await relinkOrderCustomers({ apply: true });
    expect(applied).toMatchObject({ applied: true, ordersRelinked: 3, customersRecomputed: 10 });
    expect(executeRaw).toHaveBeenCalledTimes(1);
    expect(recompute.mock.calls.map((c) => c[0])).toEqual([{ storeId: "ls" }, { storeId: "wm" }]);
    vi.doUnmock("@/server/db/client");
    vi.doUnmock("@/server/services/customers/lifetime-metrics");
  });
});
