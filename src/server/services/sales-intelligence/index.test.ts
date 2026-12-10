/**
 * The overview's figures, named by what they are (DAT-01f, December 10,
 * 2026): the header subtotal is tax-inclusive, the line subtotal is ex tax,
 * and the only like-for-like comparison is header subtotal against the
 * inc-tax line total over the orders that carry lines.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const orderAggregate = vi.fn();
const orderItemAggregate = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: {
    order: { aggregate: (...args: unknown[]) => orderAggregate(...args) },
    orderItem: { aggregate: (...args: unknown[]) => orderItemAggregate(...args) },
  },
}));

import { getSalesOverview } from "./index";

const range = { from: new Date("2026-09-01T00:00:00Z"), to: new Date("2026-10-01T00:00:00Z") };

describe("getSalesOverview", () => {
  beforeEach(() => {
    orderAggregate.mockReset();
    orderItemAggregate.mockReset();
  });

  it("reports the header subtotal as tax-inclusive and compares it with the inc-tax line total", async () => {
    orderAggregate
      // Every sale order in range.
      .mockResolvedValueOnce({ _count: { _all: 10 }, _sum: { grandTotal: 1300, subtotal: 1130 } })
      // The eight that carry lines.
      .mockResolvedValueOnce({ _count: { _all: 8 }, _sum: { subtotal: 904 } });
    orderItemAggregate
      // All lines: ex-tax subtotal and inc-tax total.
      .mockResolvedValueOnce({ _sum: { quantity: 40, lineSubtotal: 800, lineTotal: 904 } })
      // Costed lines.
      .mockResolvedValueOnce({ _sum: { lineSubtotal: 200, estimatedGrossProfit: 50 } });

    const overview = await getSalesOverview(range);

    expect(overview.revenue).toBe(1300);
    expect(overview.productRevenueIncTax).toBe(1130);
    expect(overview.productRevenueIncTaxOrdersWithLines).toBe(904);
    expect(overview.lineRevenue).toBe(800);
    expect(overview.lineRevenueIncTax).toBe(904);
    expect(overview.headerLineGapIncTax).toBe(0);
    expect(overview.lineItemCoverage).toBe(0.8);
    expect(overview.costCoverage).toBe(0.25);
    expect(overview.grossProfit).toBe(50);
    expect("productRevenue" in overview).toBe(false);

    // The ex-tax line figure is never compared with the inc-tax header.
    expect(overview.productRevenueIncTax - overview.lineRevenue).not.toBe(
      overview.headerLineGapIncTax,
    );
  });

  it("shows a positive gap when lines are short of their headers", async () => {
    orderAggregate
      .mockResolvedValueOnce({ _count: { _all: 2 }, _sum: { grandTotal: 250, subtotal: 200 } })
      .mockResolvedValueOnce({ _count: { _all: 2 }, _sum: { subtotal: 200 } });
    orderItemAggregate
      .mockResolvedValueOnce({ _sum: { quantity: 3, lineSubtotal: 150.5, lineTotal: 170.07 } })
      .mockResolvedValueOnce({ _sum: { lineSubtotal: null, estimatedGrossProfit: null } });

    const overview = await getSalesOverview(range);
    expect(overview.headerLineGapIncTax).toBe(29.93);
    expect(overview.grossProfit).toBeNull();
  });

  it("asks for the inc-tax line total and the header subtotal of orders with lines", async () => {
    orderAggregate.mockResolvedValue({
      _count: { _all: 0 },
      _sum: { grandTotal: null, subtotal: null },
    });
    orderItemAggregate.mockResolvedValue({ _sum: {} });
    await getSalesOverview(range);
    expect(orderAggregate.mock.calls[1]?.[0]).toMatchObject({
      where: { items: { some: {} } },
      _sum: { subtotal: true },
    });
    expect(orderItemAggregate.mock.calls[0]?.[0]).toMatchObject({
      _sum: { quantity: true, lineSubtotal: true, lineTotal: true },
    });
  });
});
