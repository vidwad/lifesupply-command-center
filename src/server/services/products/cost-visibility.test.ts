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
});
