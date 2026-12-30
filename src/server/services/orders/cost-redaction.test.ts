import { describe, expect, it } from "vitest";

import { withoutOrderCost, withoutOrderListCost } from "./cost-redaction";

/** Every non-null value anywhere under a key that names a cost or a margin. */
function costLeaks(value: unknown, path = ""): string[] {
  if (value == null || typeof value !== "object") return [];
  const found: string[] = [];
  for (const [key, child] of Object.entries(value)) {
    const here = path ? `${path}.${key}` : key;
    if (/cost|margin|grossprofit/i.test(key) && child != null && typeof child !== "object") {
      found.push(here);
    }
    found.push(...costLeaks(child, here));
  }
  return found;
}

describe("order cost redaction (2026-12-29)", () => {
  it("clears the order's and every line's cost, margin and gross profit", () => {
    const order = {
      id: "o1",
      grandTotal: 120,
      metadata: { bcRaw: { id: 1001, handling_cost_inc_tax: "0.0000" } },
      estimatedGrossProfit: 30,
      estimatedGrossMargin: 0.25,
      items: [
        {
          id: "i1",
          unitPrice: 60,
          unitCost: 40,
          estimatedGrossProfit: 20,
          estimatedGrossMargin: 0.33,
          supplierCost: 38,
          metadata: { bcRaw: { cost_price_inc_tax: "40.0000", cost_price_ex_tax: "40.0000" } },
          supplierProduct: { id: "sp1", supplierSku: "S-1", cost: 38 },
        },
        {
          id: "i2",
          unitPrice: 60,
          unitCost: null,
          estimatedGrossProfit: null,
          estimatedGrossMargin: null,
          supplierCost: null,
          metadata: null,
          supplierProduct: null,
        },
      ],
    };
    const out = withoutOrderCost(order);
    expect(out).toMatchObject({ id: "o1", grandTotal: 120 });
    expect(out.estimatedGrossProfit).toBeNull();
    expect(out.estimatedGrossMargin).toBeNull();
    expect(out.items[0]).toMatchObject({
      id: "i1",
      unitPrice: 60,
      unitCost: null,
      estimatedGrossProfit: null,
      estimatedGrossMargin: null,
      supplierCost: null,
      supplierProduct: { id: "sp1", supplierSku: "S-1" },
    });
    expect(out.items[0]!.supplierProduct).not.toHaveProperty("cost");
    expect(out.items[1]!.supplierProduct).toBeNull();
    // The store's raw payloads (a line's carries its cost) are dropped.
    expect(out.metadata).toBeNull();
    expect(out.items[0]!.metadata).toBeNull();
    // Nothing of the cost survives anywhere in the result, quoted or not.
    expect(costLeaks(out)).toEqual([]);
    expect(costLeaks(order).length).toBeGreaterThan(0);
    // The input is untouched.
    expect(order.items[0]!.unitCost).toBe(40);
    expect(order.items[0]!.supplierProduct!.cost).toBe(38);
  });

  it("clears the margin on list rows", () => {
    const rows = [
      { id: "a", grandTotal: 10, estimatedGrossMargin: 0.4 },
      { id: "b", grandTotal: 20, estimatedGrossMargin: null },
    ];
    expect(withoutOrderListCost(rows)).toEqual([
      { id: "a", grandTotal: 10, estimatedGrossMargin: null },
      { id: "b", grandTotal: 20, estimatedGrossMargin: null },
    ]);
  });
});
