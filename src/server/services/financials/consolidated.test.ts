/**
 * The consolidated FinancialSummary rule (DAT-01m): the QuickBooks API row
 * (divisionId null) wins over the CONS row, and both are read.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { consolidatedSummaryWhere, pickConsolidated } from "./consolidated";

describe("consolidatedSummaryWhere", () => {
  it("reads both conventions when a CONS division exists", () => {
    expect(consolidatedSummaryWhere("cons-1")).toEqual({
      OR: [{ divisionId: null }, { divisionId: "cons-1" }],
    });
  });

  it("reads only the API row when there is no CONS division", () => {
    expect(consolidatedSummaryWhere(null)).toEqual({ divisionId: null });
  });
});

describe("pickConsolidated", () => {
  const api = { id: "qbo", divisionId: null };
  const cons = { id: "csv", divisionId: "cons-1" };

  it("prefers the QuickBooks API row in either order", () => {
    expect(pickConsolidated([cons, api])).toBe(api);
    expect(pickConsolidated([api, cons])).toBe(api);
  });

  it("falls back to the CONS row, and to null when there is none", () => {
    expect(pickConsolidated([cons])).toBe(cons);
    expect(pickConsolidated([])).toBeNull();
  });
});

describe("consolidated readers", () => {
  it("the dashboard, financial dashboard and report headline never look a summary up by CONS alone", () => {
    for (const rel of ["../dashboard/index.ts", "./index.ts", "../reports/index.ts"]) {
      const source = readFileSync(join(__dirname, rel), "utf8");
      expect(source, rel).not.toMatch(/financialSummary\.(findUnique|findFirst)\(/);
      expect(source, rel).toContain("pickConsolidated");
    }
  });
});
