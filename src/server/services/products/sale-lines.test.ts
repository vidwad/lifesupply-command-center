import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { knownCost, lineGrossProfit, summarizeSaleLines, variantMargin } from "./sale-lines";

const line = (over: Partial<Parameters<typeof lineGrossProfit>[0]> = {}) => ({
  lineSubtotal: 100,
  quantity: 2,
  unitCost: null,
  estimatedGrossProfit: null,
  ...over,
});

describe("product page sales figures", () => {
  it("treats a cost of zero or less as unknown, not free", () => {
    expect(knownCost(0)).toBeNull();
    expect(knownCost(-1)).toBeNull();
    expect(knownCost(null)).toBeNull();
    expect(knownCost(Number.NaN)).toBeNull();
    expect(knownCost(12.5)).toBe(12.5);
  });

  it("prefers the estimated gross profit, else a positive unit cost", () => {
    expect(lineGrossProfit(line({ estimatedGrossProfit: 30, unitCost: 10 }))).toBe(30);
    expect(lineGrossProfit(line({ unitCost: 20 }))).toBe(60);
    expect(lineGrossProfit(line({ unitCost: 0 }))).toBeNull();
    expect(lineGrossProfit(line())).toBeNull();
  });

  it("gives no gross profit or margin when no line is costed", () => {
    const summary = summarizeSaleLines([line({ unitCost: 0 }), line()]);
    expect(summary.revenue).toBe(200);
    expect(summary.quantity).toBe(4);
    expect(summary.orderLines).toBe(2);
    expect(summary.costedLines).toBe(0);
    expect(summary.grossProfit).toBeNull();
    expect(summary.margin).toBeNull();
  });

  it("takes margin over the costed lines only", () => {
    const summary = summarizeSaleLines([
      line({ lineSubtotal: 100, quantity: 1, unitCost: 60 }),
      line({ lineSubtotal: 300, quantity: 3, unitCost: 0 }),
    ]);
    expect(summary.revenue).toBe(400);
    expect(summary.costedRevenue).toBe(100);
    expect(summary.costedLines).toBe(1);
    expect(summary.grossProfit).toBe(40);
    expect(summary.margin).toBeCloseTo(0.4);
  });

  it("is empty for no lines", () => {
    expect(summarizeSaleLines([])).toMatchObject({
      revenue: 0,
      quantity: 0,
      orderLines: 0,
      grossProfit: null,
      margin: null,
    });
  });

  it("gives a variant no margin when its cost is unknown", () => {
    expect(variantMargin(50, 0)).toBeNull();
    expect(variantMargin(50, null)).toBeNull();
    expect(variantMargin(0, 10)).toBeNull();
    expect(variantMargin(50, 30)).toBeCloseTo(0.4);
  });
});

describe("product page guards", () => {
  const root = process.cwd();
  const service = readFileSync(path.join(root, "src/server/services/products/index.ts"), "utf8");
  const page = readFileSync(path.join(root, "src/app/(dashboard)/products/[id]/page.tsx"), "utf8");
  const detail = service.slice(service.indexOf("export const getProductById"));
  const detailBody = detail.slice(0, detail.indexOf("export type ProductDetail"));

  it("counts the product's sales through the shared sale rule", () => {
    expect(detailBody).toContain("...SALE_ORDER_WHERE");
    expect(detailBody).not.toContain('status: { not: "cancelled" }');
    expect(detailBody).toContain("summarizeSaleLines(");
  });

  it("shows cost, margin and gross profit only to pricing.view", () => {
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    // The Supplier mappings card is the one known exception, left to the
    // owner (PR #395); every other occurrence must sit under maySeeCost.
    const supplierStart = page.indexOf("Supplier mappings");
    const supplierEnd = page.indexOf("</Card>", supplierStart);
    expect(supplierStart).toBeGreaterThan(-1);
    const labels = [
      '<TH align="right">Cost</TH>',
      '<TH align="right">Margin</TH>',
      'label="Gross profit"',
      'label="Margin (order cost)"',
      '"Margin, 90 days"',
    ];
    let checked = 0;
    for (const label of labels) {
      let at = page.indexOf(label);
      expect(at, label).toBeGreaterThan(-1);
      while (at !== -1) {
        if (!(at > supplierStart && at < supplierEnd)) {
          const before = page.slice(Math.max(0, at - 400), at);
          expect(before, `${label} at ${at}`).toContain("maySeeCost");
          checked += 1;
        }
        at = page.indexOf(label, at + 1);
      }
    }
    expect(checked).toBeGreaterThanOrEqual(labels.length);
  });

  it("excludes seed orders, as Product Intelligence does", () => {
    expect(detailBody).toContain('{ sourceSystem: { not: "seed" } }');
    expect(detailBody).toContain("{ sourceSystem: null }");
  });
});
