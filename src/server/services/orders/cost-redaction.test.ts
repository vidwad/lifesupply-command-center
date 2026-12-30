import { describe, expect, it } from "vitest";

import { withoutOrderCost, withoutOrderListCost } from "./cost-redaction";

describe("order cost redaction (2026-12-29)", () => {
  it("clears the order's and every line's cost, margin and gross profit", () => {
    const order = {
      id: "o1",
      grandTotal: 120,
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
          supplierProduct: { id: "sp1", supplierSku: "S-1", cost: 38 },
        },
        {
          id: "i2",
          unitPrice: 60,
          unitCost: null,
          estimatedGrossProfit: null,
          estimatedGrossMargin: null,
          supplierCost: null,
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
    // Nothing of the cost survives anywhere in the result.
    expect(JSON.stringify(out)).not.toMatch(/"(cost|unitCost|supplierCost)":\s*\d/);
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
