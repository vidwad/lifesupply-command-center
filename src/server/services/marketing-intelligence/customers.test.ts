import { describe, expect, it } from "vitest";

import type {
  CohortRow,
  GroupFigures,
  PeriodCustomers,
} from "@/server/services/sales-intelligence/customer-retention";

import { cohortDisplay, customerFigures, customersStaleReason } from "./customers";

const group = (over: Partial<GroupFigures> = {}): GroupFigures => ({
  customers: 0,
  guests: 0,
  orders: 0,
  ordersMeasured: 0,
  netSales: 0,
  ...over,
});

const period = (
  over: Partial<PeriodCustomers["groups"]> = {},
  seedOrders = 0,
): PeriodCustomers => ({
  orderCount: 0,
  seedOrders,
  groups: {
    new: group(),
    returning: group(),
    unknown_first_order: group(),
    unlinked: group(),
    ...over,
  },
});

describe("customerFigures", () => {
  it("gives counts, the returning share and net sales per customer", () => {
    const f = customerFigures(
      period({
        new: group({ customers: 20, guests: 5, orders: 22, ordersMeasured: 22, netSales: 2000 }),
        returning: group({ customers: 30, orders: 45, ordersMeasured: 45, netSales: 6000 }),
      }),
      null,
    );
    expect(f.buyers).toMatchObject({ kind: "value", value: 50 });
    expect(f.newCustomers).toMatchObject({ value: 20, coverage: 1 });
    expect(f.returningShare).toMatchObject({ value: 0.6 });
    expect(f.newNetPerCustomer).toMatchObject({ kind: "value", value: 100 });
    expect(f.returningNetPerCustomer).toMatchObject({ kind: "value", value: 200 });
    expect(f.notes).toContain("Includes 5 guest-checkout buyers, identified by email");
  });

  it("marks counts with the share of buyers placed, and names what was left out", () => {
    const f = customerFigures(
      period(
        {
          new: group({ customers: 6, orders: 6, ordersMeasured: 6 }),
          returning: group({ customers: 2, orders: 2, ordersMeasured: 2 }),
          unknown_first_order: group({ customers: 2, orders: 2 }),
          unlinked: group({ orders: 3 }),
        },
        4,
      ),
      null,
    );
    expect(f.buyers).toMatchObject({ value: 10 });
    expect(f.newCustomers).toMatchObject({ value: 6, coverage: 0.8 });
    expect(f.notes.join(" ")).toMatch(/2 buyers not yet placed/);
    expect(f.notes.join(" ")).toMatch(/3 sale orders with no linked customer/);
    expect(f.notes.join(" ")).toMatch(/4 orders of seed customers/);
  });

  it("withholds net sales under 95% measured, and everything when orders are behind the period", () => {
    const thin = customerFigures(
      period({ new: group({ customers: 10, orders: 10, ordersMeasured: 9, netSales: 900 }) }),
      null,
    );
    expect(thin.newNetSales).toMatchObject({ kind: "unavailable", reason: "missing" });
    expect(thin.newNetPerCustomer).toMatchObject({ kind: "unavailable" });

    const stale = customerFigures(
      period({ new: group({ customers: 10, orders: 10, ordersMeasured: 10 }) }),
      "Orders are synced only to 2026-12-30 08:00 UTC, before the period ends",
    );
    for (const figure of [
      stale.buyers,
      stale.newCustomers,
      stale.returningShare,
      stale.newNetSales,
    ]) {
      expect(figure).toMatchObject({
        kind: "unavailable",
        note: expect.stringMatching(/synced only/),
      });
    }
  });

  it("a period with no buyers is zero buyers, not a share", () => {
    const f = customerFigures(period(), null);
    expect(f.buyers).toMatchObject({ kind: "value", value: 0 });
    expect(f.returningShare).toMatchObject({ kind: "unavailable" });
  });
});

describe("cohortDisplay", () => {
  const row = (over: Partial<CohortRow> = {}): CohortRow => ({
    month: "2026-03",
    customers: 10,
    repeat: { 90: 3, 180: 4, 365: null },
    orders: 20,
    ordersMeasured: 20,
    netSales: 1500,
    ...over,
  });

  it("gives shares for elapsed windows and net sales per customer", () => {
    const [c] = cohortDisplay([row()]);
    expect(c!.repeat[90]).toEqual({ count: 3, share: 0.3 });
    expect(c!.repeat[365]).toBeNull();
    expect(c!.netPerCustomer).toEqual({ value: 150, coverage: 1 });
  });

  it("withholds net sales per customer under 95% measured, and for an empty month", () => {
    expect(cohortDisplay([row({ ordersMeasured: 18 })])[0]!.netPerCustomer).toMatchObject({
      withheld: expect.stringMatching(/90%/),
    });
    const empty = cohortDisplay([
      row({ customers: 0, orders: 0, ordersMeasured: 0, netSales: 0 }),
    ])[0]!;
    expect(empty.netPerCustomer).toEqual({ withheld: "No new customers" });
    expect(empty.repeat[90]).toBeNull();
  });
});

describe("customersStaleReason", () => {
  const end = new Date("2027-01-01T00:00:00Z");
  it("says when there is no sync, or it started before the period ends", () => {
    expect(customersStaleReason(null, end)).toMatchObject({ kind: "not_synced" });
    expect(customersStaleReason(new Date("2026-12-31T08:00:00Z"), end)).toMatchObject({
      kind: "stale",
      reason: expect.stringMatching(/2026-12-31 08:00 UTC/),
    });
    expect(customersStaleReason(new Date("2027-01-01T06:00:00Z"), end)).toBeNull();
  });
});
