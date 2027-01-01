import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { escapeCsvCell, neutraliseFormula } from "./csv-cell";

describe("escapeCsvCell", () => {
  it("neutralises text a spreadsheet would run as a formula", () => {
    expect(escapeCsvCell('=HYPERLINK("http://x","y")')).toBe('"\'=HYPERLINK(""http://x"",""y"")"');
    expect(escapeCsvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(escapeCsvCell("+1 604 555 1234")).toBe("'+1 604 555 1234");
  });

  it("guards a value that is not text, a number, a boolean or a date", () => {
    expect(escapeCsvCell(["=1+1"])).toBe("'=1+1");
  });

  it("leaves numbers, numeric text, booleans and dates alone", () => {
    expect(escapeCsvCell(-3)).toBe("-3");
    expect(escapeCsvCell("-12.50")).toBe("-12.50");
    expect(escapeCsvCell("+16045551234")).toBe("+16045551234");
    expect(escapeCsvCell(true)).toBe("true");
    expect(escapeCsvCell(new Date("2026-11-01T00:00:00Z"))).toBe("2026-11-01T00:00:00.000Z");
    expect(escapeCsvCell(null)).toBe("");
  });

  it("quotes a semicolon so a French-locale spreadsheet cannot split it into a formula cell", () => {
    expect(escapeCsvCell("a;=cmd")).toBe('"a;=cmd"');
    expect(escapeCsvCell("x,=1")).toBe('"x,=1"');
    expect(escapeCsvCell("line\n=1")).toBe('"line\n=1"');
  });

  it("neutraliseFormula exempts only plain numbers", () => {
    expect(neutraliseFormula("-2+3")).toBe("'-2+3");
    expect(neutraliseFormula("1e-3")).toBe("1e-3");
  });
});

describe("every CSV writer uses the shared cell", () => {
  const root = join(__dirname, "..", "..");
  it.each([
    "src/server/services/exports/csv.ts",
    "src/server/integrations/bigcommerce/customer-stream.ts",
    "src/server/services/financials/forecast-scenarios.ts",
  ])("%s", (file) => {
    expect(readFileSync(join(root, file), "utf8")).toContain("escapeCsvCell");
  });
});
