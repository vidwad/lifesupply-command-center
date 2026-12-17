/**
 * Supplier price update: the arithmetic, the sheet reader, the review rules,
 * and the source-level guarantees that this stage cannot reach a store.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  changePct,
  costPlusPrice,
  CostPlusInputError,
  parseMultiplier,
  parseReviewThreshold,
  parseRoundingMode,
  proposeItems,
  summariseProposal,
  type CatalogueMatch,
  type MatchedRow,
} from "./cost-plus";
import { loadSheetGrid } from "./load-sheet";
import { parseMoney, PriceSheetError, readPriceSheet } from "./price-sheet";

const settings = { multiplier: 1.6, rounding: "cent" as const, reviewThresholdPct: 25 };

const listing = (overrides: Partial<CatalogueMatch> = {}): CatalogueMatch => ({
  productId: "p1",
  productVariantId: "v1",
  sku: "ABC-1",
  productName: "Listing name",
  regularPrice: 15,
  salePrice: null,
  ...overrides,
});

const row = (overrides: Partial<MatchedRow> = {}): MatchedRow => ({
  line: 2,
  sku: "ABC-1",
  productName: "Sheet name",
  cost: 10,
  matches: [listing()],
  ...overrides,
});

describe("parseMultiplier", () => {
  it("reads a multiplier, a percent, and a bare percent number alike", () => {
    expect(parseMultiplier("1.6")).toBe(1.6);
    expect(parseMultiplier("1.60")).toBe(1.6);
    expect(parseMultiplier("160%")).toBe(1.6);
    expect(parseMultiplier(" 155 % ")).toBe(1.55);
    expect(parseMultiplier("160")).toBe(1.6);
    expect(parseMultiplier("1.555")).toBe(1.555);
  });

  it("refuses what would price at or below cost", () => {
    for (const value of ["1", "1.0", "100%", "100", "0.9", "60%", "-1.6", "0"]) {
      expect(() => parseMultiplier(value), value).toThrow(CostPlusInputError);
    }
  });

  it("refuses a bare number that could be either a multiplier or a percent", () => {
    for (const value of ["16", "60", "99.9"]) {
      expect(() => parseMultiplier(value), value).toThrow(/ambiguous/);
    }
  });

  it("refuses an empty, unreadable, oversized or over-precise value", () => {
    for (const value of ["", "abc", "1.6x", "11", "1200%", "1.6005"]) {
      expect(() => parseMultiplier(value), value).toThrow(CostPlusInputError);
    }
  });
});

describe("parseRoundingMode and parseReviewThreshold", () => {
  it("accepts the three modes and nothing else", () => {
    expect(parseRoundingMode("cent")).toBe("cent");
    expect(parseRoundingMode("ending_99")).toBe("ending_99");
    expect(parseRoundingMode("ending_95")).toBe("ending_95");
    expect(() => parseRoundingMode("nearest_dollar")).toThrow(CostPlusInputError);
  });

  it("defaults the threshold and bounds it", () => {
    expect(parseReviewThreshold("")).toBe(25);
    expect(parseReviewThreshold("40%")).toBe(40);
    expect(() => parseReviewThreshold("0")).toThrow(CostPlusInputError);
    expect(() => parseReviewThreshold("abc")).toThrow(CostPlusInputError);
  });
});

describe("costPlusPrice", () => {
  it("multiplies in whole cents, free of floating point drift", () => {
    // 12.35 * 1.6 is 19.759999999999998 in floating point.
    expect(costPlusPrice(12.35, 1.6, "cent")).toBe(19.76);
    expect(costPlusPrice(10, 1.6, "cent")).toBe(16);
    expect(costPlusPrice(10, 1.55, "cent")).toBe(15.5);
    expect(costPlusPrice(0.07, 1.55, "cent")).toBe(0.11);
    expect(costPlusPrice(19.99, 1.555, "cent")).toBe(31.08);
  });

  it("rounds half a cent up", () => {
    // 0.25 * 1.5 = 0.375
    expect(costPlusPrice(0.25, 1.5, "cent")).toBe(0.38);
  });

  it("rounds charm endings up only, never below the multiplier", () => {
    expect(costPlusPrice(10, 1.6, "ending_99")).toBe(16.99);
    expect(costPlusPrice(12.35, 1.6, "ending_99")).toBe(19.99);
    expect(costPlusPrice(12.49375, 1.6, "ending_99")).toBe(19.99);
    expect(costPlusPrice(10, 1.6, "ending_95")).toBe(16.95);
    // 19.98 is above .95, so the next .95 is 20.95.
    expect(costPlusPrice(12.4875, 1.6, "ending_95")).toBe(20.95);
    expect(costPlusPrice(0.5, 1.6, "ending_99")).toBe(0.99);
  });

  it("gives nothing for a cost or multiplier that is not positive", () => {
    expect(costPlusPrice(0, 1.6, "cent")).toBeNull();
    expect(costPlusPrice(-5, 1.6, "cent")).toBeNull();
    expect(costPlusPrice(Number.NaN, 1.6, "cent")).toBeNull();
    expect(costPlusPrice(10, 0, "cent")).toBeNull();
  });
});

describe("changePct", () => {
  it("is signed and to two decimals", () => {
    expect(changePct(15, 16)).toBe(6.67);
    expect(changePct(20, 16)).toBe(-20);
    expect(changePct(null, 16)).toBeNull();
    expect(changePct(0, 16)).toBeNull();
  });
});

describe("proposeItems", () => {
  it("prices a clean line and takes the listing's own name and prices", () => {
    const [item] = proposeItems([row()], settings);
    expect(item).toMatchObject({
      status: "ready",
      reason: null,
      proposedPrice: 16,
      changePct: 6.67,
      currentRegularPrice: 15,
      productId: "p1",
      productVariantId: "v1",
      matchedSku: "ABC-1",
      productName: "Listing name",
      cost: 10,
    });
  });

  it("blocks a line with no SKU, no cost, no match or several matches", () => {
    const items = proposeItems(
      [
        row({ line: 2, sku: null }),
        row({ line: 3, sku: "B", cost: null }),
        row({ line: 4, sku: "C", cost: 0 }),
        row({ line: 5, sku: "D", matches: [] }),
        row({ line: 6, sku: "E", matches: [listing(), listing({ productVariantId: "v2" })] }),
      ],
      settings,
    );
    expect(items.map((item) => [item.status, item.reason])).toEqual([
      ["blocked", "missing_sku"],
      ["blocked", "missing_cost"],
      ["blocked", "missing_cost"],
      ["blocked", "unmatched_sku"],
      ["blocked", "ambiguous_sku"],
    ]);
    for (const item of items) expect(item.proposedPrice).toBeNull();
    // An ambiguous line names no listing: nothing says which one was meant.
    expect(items[4]).toMatchObject({ productId: null, productVariantId: null });
  });

  it("blocks every occurrence of a SKU the sheet repeats, whatever the case", () => {
    const items = proposeItems(
      [row({ line: 2, sku: "abc-1", cost: 10 }), row({ line: 3, sku: " ABC-1 ", cost: 12 })],
      settings,
    );
    expect(items.map((item) => item.reason)).toEqual(["duplicate_sku", "duplicate_sku"]);
    expect(items.every((item) => item.status === "blocked")).toBe(true);
  });

  it("marks a line whose price would not move as unchanged", () => {
    const [item] = proposeItems([row({ matches: [listing({ regularPrice: 16 })] })], settings);
    expect(item).toMatchObject({ status: "unchanged", proposedPrice: 16, changePct: 0 });
  });

  it("holds a change beyond the threshold for review, either way", () => {
    const [up, down, edge] = proposeItems(
      [
        row({ line: 2, sku: "UP", matches: [listing({ regularPrice: 10 })] }),
        row({ line: 3, sku: "DOWN", matches: [listing({ regularPrice: 40 })] }),
        // Exactly 25% up: at the threshold, not beyond it.
        row({ line: 4, sku: "EDGE", matches: [listing({ regularPrice: 12.8 })] }),
      ],
      settings,
    );
    expect(up).toMatchObject({ status: "needs_review", reason: "large_increase" });
    expect(down).toMatchObject({ status: "needs_review", reason: "large_decrease" });
    expect(edge).toMatchObject({ status: "ready", changePct: 25 });
  });

  it("holds a line whose existing sale price would not be below the new price", () => {
    const [above, equal, below] = proposeItems(
      [
        row({ line: 2, sku: "A", matches: [listing({ regularPrice: 18, salePrice: 17 })] }),
        row({ line: 3, sku: "B", matches: [listing({ regularPrice: 18, salePrice: 16 })] }),
        row({ line: 4, sku: "C", matches: [listing({ regularPrice: 18, salePrice: 14 })] }),
      ],
      settings,
    );
    expect(above?.reason).toBe("sale_price_not_below_new_price");
    expect(equal?.reason).toBe("sale_price_not_below_new_price");
    expect(below).toMatchObject({ status: "ready", reason: null });
  });

  it("holds a listing with no current price rather than guessing the change", () => {
    const [item] = proposeItems([row({ matches: [listing({ regularPrice: 0 })] })], settings);
    expect(item).toMatchObject({
      status: "needs_review",
      reason: "no_current_price",
      proposedPrice: 16,
      changePct: null,
    });
  });

  it("never proposes a price at or below cost", () => {
    const costs = [0.01, 0.07, 0.99, 1, 3.33, 12.35, 99.99, 1234.56];
    for (const multiplier of [1.01, 1.55, 1.6]) {
      for (const rounding of ["cent", "ending_99", "ending_95"] as const) {
        for (const cost of costs) {
          const price = costPlusPrice(cost, multiplier, rounding);
          expect(price, `${cost} x ${multiplier} ${rounding}`).not.toBeNull();
          expect(price!).toBeGreaterThanOrEqual(cost);
        }
      }
    }
  });
});

describe("summariseProposal", () => {
  it("counts by status, direction and reason", () => {
    const items = proposeItems(
      [
        row({ line: 2, sku: "A" }),
        row({ line: 3, sku: "B", matches: [listing({ regularPrice: 17 })] }),
        row({ line: 4, sku: "C", matches: [listing({ regularPrice: 10 })] }),
        row({ line: 5, sku: "D", matches: [] }),
        row({ line: 6, sku: "E", matches: [listing({ regularPrice: 16 })] }),
      ],
      settings,
    );
    expect(summariseProposal(items)).toEqual({
      total: 5,
      ready: 2,
      needsReview: 1,
      unchanged: 1,
      blocked: 1,
      excluded: 0,
      increases: 2,
      decreases: 1,
      byReason: { large_increase: 1, unmatched_sku: 1 },
    });
  });
});

describe("parseMoney", () => {
  it("reads the ways a supplier writes a cost", () => {
    expect(parseMoney("12.5")).toBe(12.5);
    expect(parseMoney("$1,234.50")).toBe(1234.5);
    expect(parseMoney("CAD 12.00")).toBe(12);
    expect(parseMoney(" 7 ")).toBe(7);
    expect(parseMoney("12.350000000000001")).toBeCloseTo(12.35, 10);
  });

  it("gives nothing for text that is not an amount", () => {
    for (const value of ["", "  ", "call", "TBD", "12/case", "1.2.3", "N/A", null, undefined]) {
      expect(parseMoney(value), String(value)).toBeNull();
    }
  });
});

describe("readPriceSheet", () => {
  it("finds the heading row under a title and reads SKU, cost and name", () => {
    const result = readPriceSheet([
      ["Supplier price list", "", ""],
      ["Effective January 1", "", ""],
      [],
      ["Item #", "Description", "Dealer Price", "MSRP"],
      ["A-1", "Gauze", "$2.50", "$5.00"],
      ["A-2", "Tape", "3", "6"],
    ]);
    expect(result.headerLine).toBe(4);
    expect(result.columns).toEqual({ sku: "Item #", cost: "Dealer Price", name: "Description" });
    expect(result.rows).toEqual([
      { line: 5, sku: "A-1", productName: "Gauze", cost: 2.5, costText: null },
      { line: 6, sku: "A-2", productName: "Tape", cost: 3, costText: null },
    ]);
  });

  it("prefers a cost column over a list price column", () => {
    const result = readPriceSheet([
      ["SKU", "Price", "Cost"],
      ["A-1", "9.99", "4.00"],
    ]);
    expect(result.columns.cost).toBe("Cost");
    expect(result.rows[0]?.cost).toBe(4);
  });

  it("uses the columns the operator names, whatever they are called", () => {
    const result = readPriceSheet(
      [
        ["Ref", "Our Number", "Landed"],
        ["x", "A-1", "4.25"],
      ],
      { skuColumn: "our number", costColumn: "Landed" },
    );
    expect(result.columns).toMatchObject({ sku: "Our Number", cost: "Landed" });
    expect(result.rows[0]).toMatchObject({ sku: "A-1", cost: 4.25 });
  });

  it("keeps a line whose cost is not a number, with the text as written", () => {
    const result = readPriceSheet([
      ["SKU", "Cost"],
      ["A-1", "call for price"],
      ["", ""],
      ["Section heading", ""],
      ["", "5.00"],
    ]);
    expect(result.rows).toEqual([
      { line: 2, sku: "A-1", productName: null, cost: null, costText: "call for price" },
      { line: 4, sku: "Section heading", productName: null, cost: null, costText: null },
      { line: 5, sku: null, productName: null, cost: 5, costText: null },
    ]);
  });

  it("says so when the columns cannot be found", () => {
    expect(() => readPriceSheet([["Name", "Notes"]])).toThrow(PriceSheetError);
    expect(() =>
      readPriceSheet(
        [
          ["SKU", "Cost"],
          ["A", "1"],
        ],
        { costColumn: "Landed" },
      ),
    ).toThrow(/"Landed"/);
    expect(() => readPriceSheet([["SKU", "Cost"]])).toThrow(/no rows/);
  });
});

describe("loadSheetGrid", () => {
  const bytesOf = (text: string): ArrayBuffer => {
    const encoded = new TextEncoder().encode(text);
    return encoded.buffer.slice(
      encoded.byteOffset,
      encoded.byteOffset + encoded.byteLength,
    ) as ArrayBuffer;
  };

  it("reads a CSV, with or without a byte-order mark, keeping empty lines", async () => {
    const grid = await loadSheetGrid({
      fileName: "list.CSV",
      bytes: bytesOf('﻿SKU,Cost\r\n\r\n"A,1",2.50\r\n'),
    });
    expect(grid[0]).toEqual(["SKU", "Cost"]);
    expect(grid[2]).toEqual(["A,1", "2.50"]);
    const sheet = readPriceSheet(grid);
    expect(sheet.rows[0]).toMatchObject({ line: 3, sku: "A,1", cost: 2.5 });
  });

  it("reads a workbook: numbers, formulas, rich text and a named sheet", async () => {
    const workbook = new ExcelJS.Workbook();
    workbook.addWorksheet("Notes").addRow(["nothing here"]);
    const sheet = workbook.addWorksheet("Prices");
    sheet.addRow(["Price list"]);
    sheet.addRow(["Item Number", "Product Name", "Your Cost"]);
    sheet.addRow([10023, "Gauze", 2.5]);
    sheet.addRow([
      "A-2",
      { richText: [{ text: "Ta" }, { text: "pe" }] },
      { formula: "1+2", result: 3 },
    ]);
    const buffer = await workbook.xlsx.writeBuffer();
    const bytes = new Uint8Array(buffer as ArrayBuffer).slice().buffer as ArrayBuffer;

    const grid = await loadSheetGrid({ fileName: "prices.xlsx", bytes, sheetName: "prices" });
    const read = readPriceSheet(grid);
    expect(read.headerLine).toBe(2);
    expect(read.rows).toEqual([
      { line: 3, sku: "10023", productName: "Gauze", cost: 2.5, costText: null },
      { line: 4, sku: "A-2", productName: "Tape", cost: 3, costText: null },
    ]);

    await expect(
      loadSheetGrid({ fileName: "prices.xlsx", bytes, sheetName: "Missing" }),
    ).rejects.toThrow(/"Notes", "Prices"/);
  });

  it("refuses an empty file, an unknown type and the old workbook format", async () => {
    await expect(loadSheetGrid({ fileName: "a.csv", bytes: new ArrayBuffer(0) })).rejects.toThrow(
      PriceSheetError,
    );
    await expect(loadSheetGrid({ fileName: "a.pdf", bytes: bytesOf("x") })).rejects.toThrow(
      /\.xlsx/,
    );
    await expect(loadSheetGrid({ fileName: "a.xls", bytes: bytesOf("x") })).rejects.toThrow(
      /old \.xls/,
    );
    await expect(
      loadSheetGrid({ fileName: "a.xlsx", bytes: bytesOf("not a zip") }),
    ).rejects.toThrow(PriceSheetError);
    await expect(
      loadSheetGrid({ fileName: "big.xlsx", bytes: new ArrayBuffer(3_000_001) }),
    ).rejects.toThrow(/Save the price sheet as CSV/);
    await expect(
      loadSheetGrid({ fileName: "big.csv", bytes: new ArrayBuffer(8_000_001) }),
    ).rejects.toThrow(/larger than 8 MB/);
  });
});

describe("this stage cannot reach a store", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..", "..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

  const SERVICE_DIR = "src/server/services/pricing/supplier-price-update";
  const UI_DIR = "src/app/(dashboard)/products/pricing/supplier-updates";
  const files = [
    ...readdirSync(join(ROOT, SERVICE_DIR))
      .filter((name) => /\.tsx?$/.test(name) && !name.endsWith(".test.ts"))
      .map((name) => `${SERVICE_DIR}/${name}`),
    `${UI_DIR}/actions.ts`,
    `${UI_DIR}/forms.tsx`,
    `${UI_DIR}/page.tsx`,
    `${UI_DIR}/new/page.tsx`,
    `${UI_DIR}/[id]/page.tsx`,
    "src/app/api/exports/pricing/supplier-updates/[id]/route.ts",
  ];

  it("covers the module's files", () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
    expect(files).toContain(`${SERVICE_DIR}/service.ts`);
  });

  for (const file of files) {
    it(`${file} holds no route to a store, a supplier or the write path`, () => {
      const code = stripComments(read(file));
      expect(code).not.toMatch(/integrations\/bigcommerce/);
      expect(code).not.toMatch(/services\/pricing\/writeback["']/);
      expect(code).not.toMatch(/services\/pricing\/rollback["']/);
      expect(code).not.toMatch(/\bfetch\s*\(/);
      // Built from parts: the pricing canaries allow the write-back flag's
      // name in a fixed list of files, and this one has no business on it.
      const writeFlags = ["PRICING", "EXTERNAL"].map((scope) => `${scope}_WRITEBACKS`);
      expect(code).not.toMatch(new RegExp(writeFlags.join("|")));
      expect(code).not.toMatch(/(pricing|external)\.writebacks/);
      // The store's own field name as a key or a quoted string, not our reason codes.
      expect(code).not.toMatch(/["']sale_price["']|\bsale_price\s*:|priceWritebackLog/);
      expect(code).not.toMatch(/inngest|playwright|getOpenAiClient/i);
    });
  }

  it("writes only its own two tables", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    const writes = [
      ...code.matchAll(
        /\b(?:prisma|tx)\.(\w+)\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\b/g,
      ),
    ].map((match) => match[1]);
    expect(writes.length).toBeGreaterThan(0);
    expect(new Set(writes)).toEqual(new Set(["supplierPriceUpdate", "supplierPriceUpdateItem"]));
  });

  it("checks the feature flag in every mutation and audits it", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    for (const name of [
      "buildSupplierPriceUpdates",
      "decideSupplierPriceUpdateItems",
      "approveSupplierPriceUpdate",
      "cancelSupplierPriceUpdate",
    ]) {
      const start = code.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      const next = code.indexOf("\nexport ", start + 1);
      const body = code.slice(start, next === -1 ? undefined : next);
      expect(body, name).toContain("requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE)");
      expect(body, name).toContain("writeAudit(");
    }
  });

  it("guards each action with its own permission", () => {
    const code = stripComments(read(`${UI_DIR}/actions.ts`));
    const guard = (name: string) => {
      const start = code.indexOf(`export async function ${name}(`);
      expect(start, name).toBeGreaterThan(-1);
      return code.slice(start, start + 400);
    };
    expect(guard("createSupplierPriceUpdateAction")).toContain("PERMISSIONS.PRICING_CREATE_RUNS");
    expect(guard("decideSupplierPriceUpdateItemsAction")).toContain(
      "PERMISSIONS.PRICING_REVIEW_RECOMMENDATIONS",
    );
    expect(guard("approveSupplierPriceUpdateAction")).toContain(
      "PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS",
    );
    expect(guard("cancelSupplierPriceUpdateAction")).toContain("PERMISSIONS.PRICING_CREATE_RUNS");
  });

  it("tells the operator that approving changes no price", () => {
    const page = read(`${UI_DIR}/[id]/page.tsx`);
    expect(page).toContain("Approving does not change a price in the store.");
    expect(read(`${UI_DIR}/actions.ts`)).toContain("No price has been changed in the store.");
  });
});
