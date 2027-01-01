import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

/**
 * Cost and margin are pricing figures, shown only to pricing.view (owner
 * decision, 2026-12-29): on the product page, the products list and the
 * products CSV export. Every place a cost, margin or gross profit is labelled
 * must sit under the permission check.
 */
const root = process.cwd();
const read = (file: string) => readFileSync(path.join(root, file), "utf8");

/**
 * True when the label sits inside an open `guard ? ... : null` / `: []`
 * branch: the nearest `guard ?` before it has not been closed yet.
 */
function everyOccurrenceGated(source: string, label: string, guard: string) {
  let at = source.indexOf(label);
  let count = 0;
  expect(at, label).toBeGreaterThan(-1);
  while (at !== -1) {
    const opens = [...source.slice(0, at).matchAll(new RegExp(`${guard}\\s*\\?`, "g"))];
    const open = opens.length > 0 ? (opens[opens.length - 1]?.index ?? -1) : -1;
    expect(open, `${label} at ${at}: no ${guard} before it`).toBeGreaterThan(-1);
    const between = source.slice(open, at);
    expect(between, `${label} at ${at}: ${guard} branch closed before it`).not.toMatch(
      /:\s*(null|\[\])\s*\}?\)?/,
    );
    // And the branch it sits in closes as `: null` / `: []` before any later
    // guard opens, so a cost in the else branch (`guard ? x : cost`) fails.
    const after = source.slice(at);
    const close = after.search(/:\s*(null|\[\])/);
    const nextOpen = after.search(new RegExp(`${guard}\\s*\\?`));
    expect(close, `${label} at ${at}: ${guard} branch never closes with null`).toBeGreaterThan(-1);
    if (nextOpen !== -1) {
      expect(close, `${label} at ${at}: not inside the ${guard} branch`).toBeLessThan(nextOpen);
    }
    count += 1;
    at = source.indexOf(label, at + 1);
  }
  return count;
}

describe("cost visibility", () => {
  it("product page: every cost, margin and gross-profit figure needs pricing.view", () => {
    const page = read("src/app/(dashboard)/products/[id]/page.tsx");
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    // Two Cost headers: variants and supplier mappings.
    expect(everyOccurrenceGated(page, '<TH align="right">Cost</TH>', "maySeeCost")).toBe(2);
    everyOccurrenceGated(page, '<TH align="right">Margin</TH>', "maySeeCost");
    everyOccurrenceGated(page, "formatCurrency(sp.cost", "maySeeCost");
    everyOccurrenceGated(page, "formatCurrency(cost)", "maySeeCost");
    everyOccurrenceGated(page, 'label="Gross profit"', "maySeeCost");
    everyOccurrenceGated(page, 'label="Margin (order cost)"', "maySeeCost");
    everyOccurrenceGated(page, '"Margin, 90 days"', "maySeeCost");
  });

  it("products list: Cost and Margin columns need pricing.view", () => {
    const page = read("src/app/(dashboard)/products/page.tsx");
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    everyOccurrenceGated(page, '<TH align="right">Cost</TH>', "maySeeCost");
    everyOccurrenceGated(page, '<TH align="right">Margin</TH>', "maySeeCost");
    everyOccurrenceGated(page, "formatCurrency(p.cost)", "maySeeCost");
    everyOccurrenceGated(page, "formatPercent(p.margin", "maySeeCost");
  });

  it("supplier page: the mapping Cost column needs pricing.view", () => {
    const page = read("src/app/(dashboard)/suppliers/[id]/page.tsx");
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    everyOccurrenceGated(page, '<TH align="right">Cost</TH>', "maySeeCost");
    everyOccurrenceGated(page, "formatCurrency(sp.cost", "maySeeCost");
    // The 90-day spend is a sum of line costs (2026-12-29).
    everyOccurrenceGated(page, 'label="90-day spend"', "maySeeCost");
    everyOccurrenceGated(page, "supplier.metrics.ninetyDaySpend", "maySeeCost");
  });

  it("the guard fails a cost in the else branch or outside any branch", () => {
    expect(() =>
      everyOccurrenceGated(
        '{maySeeCost ? "hidden" : formatCurrency(sp.cost)}',
        "formatCurrency(sp.cost",
        "maySeeCost",
      ),
    ).toThrow();
    expect(() =>
      everyOccurrenceGated(
        "{maySeeCost ? <TH>Cost</TH> : null}<TD>{formatCurrency(sp.cost)}</TD>",
        "formatCurrency(sp.cost",
        "maySeeCost",
      ),
    ).toThrow();
    expect(
      everyOccurrenceGated(
        "{maySeeCost ? (<TD>{formatCurrency(sp.cost)}</TD>) : null}",
        "formatCurrency(sp.cost",
        "maySeeCost",
      ),
    ).toBe(1);
  });

  it("products CSV export: the cost column needs pricing.view", () => {
    const route = read("src/app/api/exports/products/route.ts");
    expect(route).toContain(
      "const maySeeCost = userHasPermission(actor, PERMISSIONS.PRICING_VIEW)",
    );
    everyOccurrenceGated(route, 'label: "Min Cost"', "maySeeCost");
    expect(route).toContain("c > 0");
  });

  it("dashboard: the low-margin board needs pricing.view, and the shared briefing has none", () => {
    const page = read("src/app/(dashboard)/dashboard/page.tsx");
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    everyOccurrenceGated(page, 'title="Low-margin products"', "maySeeCost");
    everyOccurrenceGated(page, "data.lowMarginProducts", "maySeeCost");
    const ai = read("src/server/services/ai/index.ts");
    const briefing = ai.slice(ai.indexOf("export async function generateDashboardBriefing"));
    expect(briefing.slice(0, briefing.indexOf("aiCall("))).toContain("withoutProductMargins(data)");
    expect(ai).toContain('const canPricing = perms.has("pricing.view")');
  });

  it("orders: unit cost, margin and gross profit need pricing.view", () => {
    const detail = read("src/app/(dashboard)/orders/[id]/page.tsx");
    expect(detail).toContain(
      "const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)",
    );
    everyOccurrenceGated(detail, '<TH align="right">Unit cost</TH>', "maySeeCost");
    everyOccurrenceGated(detail, '<TH align="right">Margin</TH>', "maySeeCost");
    everyOccurrenceGated(detail, "formatCurrency(it.unitCost", "maySeeCost");
    everyOccurrenceGated(detail, "formatPercent(it.estimatedGrossMargin", "maySeeCost");
    everyOccurrenceGated(detail, 'label="Estimated GP"', "maySeeCost");
    everyOccurrenceGated(detail, 'label="Estimated GM"', "maySeeCost");

    const list = read("src/app/(dashboard)/orders/page.tsx");
    expect(list).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    everyOccurrenceGated(list, '<TH align="right">Margin</TH>', "maySeeCost");
    everyOccurrenceGated(list, "formatPercent(o.estimatedGrossMargin", "maySeeCost");

    const exportRoute = read("src/app/api/exports/orders/route.ts");
    expect(exportRoute).toContain(
      "const maySeeCost = userHasPermission(actor, PERMISSIONS.PRICING_VIEW)",
    );
    everyOccurrenceGated(exportRoute, 'label: "Est Margin"', "maySeeCost");

    const tools = read("src/server/services/ai/assistant/tools.ts");
    expect(tools).toContain("orders: withoutOrderListCost(orders)");
    expect(tools).toContain("...withoutOrderCost(order)");
  });

  it("Product Studio: the store's cost and margin need pricing.view, on the page and in the PDF", () => {
    const page = read("src/app/(dashboard)/products/studio/[id]/page.tsx");
    expect(page).toContain("const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW)");
    everyOccurrenceGated(page, "storePrice.cost", "maySeeCost");
    everyOccurrenceGated(page, "storePrice.margin", "maySeeCost");

    const pdf = read("src/server/services/product-studio/report-document.tsx");
    everyOccurrenceGated(pdf, "market.store.cost", "showCost");
    everyOccurrenceGated(pdf, "market.store.margin", "showCost");
    expect(pdf).toContain("showCost = false");

    const route = read("src/app/api/product-studio/report/route.ts");
    expect(route).toContain("const showCost = userHasPermission(actor, PERMISSIONS.PRICING_VIEW)");
    expect(route).toContain("ProductStudioReportDocument({ report: readable, showCost })");
  });

  it("Product Studio: market asking prices need pricing.view, on the page and in the PDF", () => {
    const page = read("src/app/(dashboard)/products/studio/[id]/page.tsx");
    // Since 2026-12-31 the page reads market figures only from the CAD market,
    // which is built for pricing readers alone; no project.market* read remains.
    expect(page).toContain("const market = maySeeCost ? cadMarketFor(project, usdCadRate) : null;");
    expect(page).not.toMatch(/project\.market(Low|High|Median)/);
    everyOccurrenceGated(page, "describeStorePrice(storePrice)", "maySeeCost");
    expect(page).toContain("(maySeeCost ? project.priceObservations : []).map(");
    // The observations are read nowhere else on the page.
    expect(page.split("project.priceObservations").length - 1).toBe(1);
    expect(page).toContain("warningsForReader(project.warnings, maySeeCost)");
    expect(page).not.toContain("project.warnings.map(");
    expect(page).toContain("noteForReader(source.notes, maySeeCost)");
    // Model-written notes about the benchmark listing can name its price.
    expect(page).not.toContain("String(benchmark.whyStrong");
    expect(page.match(/noteForReader\(\s*typeof benchmark\.whyStrong/g)).toHaveLength(2);

    const pdf = read("src/server/services/product-studio/report-document.tsx");
    everyOccurrenceGated(pdf, "money(market.low", "showCost");
    everyOccurrenceGated(pdf, "money(market.median", "showCost");
    everyOccurrenceGated(pdf, "describeStorePrice(market.store)", "showCost");
    expect(pdf).toContain("showCost && market.observations.length > 0");

    // The route strips the figures from the data, not only from the layout.
    const route = read("src/app/api/product-studio/report/route.ts");
    expect(route).toContain("const readable = showCost ? report : reportWithoutPricing(report)");
    expect(route).toContain("includesMarketPrices: showCost");
  });
});
