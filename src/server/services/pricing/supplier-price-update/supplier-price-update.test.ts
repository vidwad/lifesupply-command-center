/**
 * Supplier price update: the arithmetic, the sheet reader, the review rules,
 * and the source-level guarantees that this stage cannot reach a store.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import ExcelJS from "exceljs";
import { strToU8, zipSync } from "fflate";
import { describe, expect, it } from "vitest";

import {
  changePct,
  costPlusPrice,
  CostPlusInputError,
  knownMarkersForSupplier,
  landedCost,
  listingNeedsImages,
  listingsMissingFromSheet,
  parseSupplierMarkers,
  tagMatchesMarkers,
  parseMultiplier,
  parseReviewThreshold,
  parseRoundingMode,
  proposeItems,
  chargeDetails,
  DraftDetailsLimitError,
  INSERT_CHUNK_LINES,
  INSERT_CHUNK_PAIRS,
  insertChunks,
  MAX_DRAFT_DETAIL_PAIRS,
  MAX_DRAFT_DETAILS_CHARS,
  newDetailsBudget,
  sheetDetailEntries,
  storedSheetDetails,
  summariseProposal,
  type CatalogueMatch,
  type MatchedRow,
} from "./cost-plus";
import { loadSheetGrid, withSheetSlot } from "./load-sheet";
import {
  DETAILS_CUT_HEADING,
  MAX_DETAILS_CHARS,
  parseMoney,
  PriceSheetError,
  readPriceSheet,
} from "./price-sheet";
import {
  columnIndex,
  crc32,
  decodeXmlText,
  MAX_CELLS_PER_ROW,
  MAX_ELEMENT_BYTES,
  MAX_SHARED_STRINGS,
  MAX_TEXT_RUNS,
  MAX_UNCOMPRESSED_BYTES,
  plainNumber,
  readXlsxGrid,
  readZipDirectory,
} from "./xlsx-reader";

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
    for (const value of ["", "abc", "1.6x", "11", "1200%", "1.6005", "0x2", "2e0", "1,6", "+1.6"]) {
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
    expect(parseReviewThreshold("95")).toBe(95);
    expect(() => parseReviewThreshold("0")).toThrow(CostPlusInputError);
    expect(() => parseReviewThreshold("abc")).toThrow(CostPlusInputError);
    // At 100 or more a decrease could never be held, however deep.
    expect(() => parseReviewThreshold("96")).toThrow(CostPlusInputError);
    expect(() => parseReviewThreshold("500")).toThrow(CostPlusInputError);
    expect(() => parseReviewThreshold("1e1")).toThrow(CostPlusInputError);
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

  it("stays within what the column can store, however small the current price", () => {
    // A listing at a one-cent placeholder against a four-figure cost.
    expect(changePct(0.01, 1600)).toBe(999999.99);
    expect(changePct(0.01, 99999999)).toBe(999999.99);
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
        row({ line: 2, sku: "UP", matches: [listing({ regularPrice: 12 })] }),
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
          expect(Math.round(price! * 100)).toBeGreaterThan(Math.round(cost * 100));
        }
      }
    }
  });
});

describe("proposeItems, lines a careful owner would want stopped", () => {
  it("blocks a cost too large to be a unit cost, such as a barcode in the cost column", () => {
    const [barcode, edge] = proposeItems(
      [row({ line: 2, sku: "A", cost: 51119882803 }), row({ line: 3, sku: "B", cost: 100000 })],
      settings,
    );
    expect(barcode).toMatchObject({
      status: "blocked",
      reason: "cost_out_of_range",
      proposedPrice: null,
      cost: null,
    });
    expect(edge?.reason).not.toBe("cost_out_of_range");
    expect(edge?.proposedPrice).toBe(160000);
  });

  it("holds a line whose standing sale price is under the new cost", () => {
    const [item] = proposeItems(
      [row({ matches: [listing({ regularPrice: 15, salePrice: 9 })] })],
      settings,
    );
    expect(item).toMatchObject({ status: "needs_review", reason: "sale_price_below_cost" });
  });

  it("prices above cost even at the lowest multiplier and the smallest costs", () => {
    for (const cost of [0.01, 0.05, 0.49, 0.5]) {
      const price = costPlusPrice(cost, 1.01, "cent");
      expect(Math.round(price! * 100), String(cost)).toBeGreaterThan(Math.round(cost * 100));
    }
  });

  it("stores a change no wider than the column for a placeholder current price", () => {
    const [item] = proposeItems(
      [row({ cost: 1000, matches: [listing({ regularPrice: 0.01 })] })],
      settings,
    );
    expect(item).toMatchObject({ status: "needs_review", reason: "cost_above_current_price" });
    expect(item?.changePct).toBe(999999.99);
  });
});

describe("the heavy-item fee", () => {
  it("is added to the cost before the multiplier", () => {
    expect(landedCost(10, 2.5)).toBe(12.5);
    expect(landedCost(10, 0)).toBe(10);
    expect(landedCost(10, null)).toBe(10);
    expect(landedCost(10, -3)).toBe(10);
    expect(landedCost(0.1, 0.2)).toBe(0.3);

    const [item] = proposeItems(
      [row({ heavyFee: 2.5, matches: [listing({ regularPrice: 19 })] })],
      settings,
    );
    // (10 + 2.50) x 1.6, not 10 x 1.6 + 2.50.
    expect(item).toMatchObject({ cost: 10, heavyFee: 2.5, proposedPrice: 20, status: "ready" });
  });

  it("counts toward the cost the current price is compared with", () => {
    const [item] = proposeItems(
      [row({ cost: 10, heavyFee: 6, matches: [listing({ regularPrice: 15 })] })],
      settings,
    );
    expect(item).toMatchObject({ status: "needs_review", reason: "cost_above_current_price" });
  });

  it("blocks a fee too large to be a fee", () => {
    const [item] = proposeItems([row({ heavyFee: 51119882803 })], settings);
    expect(item).toMatchObject({ status: "blocked", reason: "cost_out_of_range", heavyFee: null });
  });
});

describe("a new product keeps its sheet line; an existing listing only a price", () => {
  const grid = [
    [
      "Manufacturer",
      "Category",
      "ItemNo",
      "Item",
      "UPC",
      "SRP",
      "Price",
      "HeavyFee",
      "Taxable",
      "",
      "Size",
    ],
    [
      "Acme",
      "Mobility",
      "N-1",
      "Folding cane",
      "0123456789012",
      "39.99",
      "10.00",
      "",
      "Y",
      "stray",
      "Large",
    ],
    ["Acme", "Mobility", "E-1", "Walker", "0123456789013", "99.99", "40.00", "5.00", "N", "", ""],
  ];

  it("reads every headed cell of a line in column order, including columns it has no name for", () => {
    const sheet = readPriceSheet(grid);
    expect(sheet.rows[0]!.details()).toEqual([
      ["Manufacturer", "Acme"],
      ["Category", "Mobility"],
      ["ItemNo", "N-1"],
      ["Item", "Folding cane"],
      ["UPC", "0123456789012"],
      ["SRP", "39.99"],
      ["Price", "10.00"],
      ["Taxable", "Y"],
      ["Size", "Large"],
    ]);
    // An empty cell and a cell under no heading are not details.
    expect(sheet.rows[1]!.details().map(([heading]) => heading)).not.toContain("Size");
    expect(JSON.stringify(sheet.rows[0]!.details())).not.toContain("stray");
  });

  it("keeps number-like and awkward headings in order and loses none", () => {
    const sheet = readPriceSheet([
      ["SKU", "Cost", "10", "2", "__proto__", "constructor", "Note", "Note", "Note (2)"],
      ["A-1", "10.00", "ten", "two", "proto", "ctor", "first", "second", "third"],
    ]);
    expect(sheet.rows[0]!.details()).toEqual([
      ["SKU", "A-1"],
      ["Cost", "10.00"],
      ["10", "ten"],
      ["2", "two"],
      ["__proto__", "proto"],
      ["constructor", "ctor"],
      ["Note", "first"],
      ["Note (2)", "second"],
      ["Note (2) (2)", "third"],
    ]);
    expect(({} as Record<string, unknown>).proto).toBeUndefined();
  });

  it("bounds one line's details and says when it cut", () => {
    const long = "x".repeat(200);
    const headers = ["SKU", "Cost", ...Array.from({ length: 30 }, (_, i) => `Column ${i}`)];
    const wide = readPriceSheet([
      headers,
      ["A-1", "10.00", ...Array.from({ length: 30 }, () => long)],
    ]);
    const details = wide.rows[0]!.details();
    const size = details.reduce((n, [heading, value]) => n + heading.length + value.length, 0);
    expect(size).toBeLessThanOrEqual(MAX_DETAILS_CHARS);
    expect(details.at(-1)![0]).toBe(DETAILS_CUT_HEADING);
    // A line that fits carries no such mark.
    expect(
      readPriceSheet(grid)
        .rows[0]!.details()
        .some(([heading]) => heading === DETAILS_CUT_HEADING),
    ).toBe(false);
    // Very long headings cannot push a line past the bound either.
    const headed = readPriceSheet([
      ["SKU", "Cost", ...Array.from({ length: 30 }, (_, i) => `${"h".repeat(190)}${i}`)],
      ["A-1", "10.00", ...Array.from({ length: 30 }, () => long)],
    ]);
    expect(
      headed.rows[0]!.details().reduce(
        (n, [heading, value]) => n + heading.length + value.length,
        0,
      ),
    ).toBeLessThanOrEqual(MAX_DETAILS_CHARS);
  });

  it("stores no control character and no half of a character pair", () => {
    const emoji = "\u{1F600}";
    const sheet = readPriceSheet([
      ["SKU", "Cost", "Note"],
      ["A-1", "10.00", `a\u0000b\u0007c`],
      // The cut lands inside the last emoji.
      ["A-2", "10.00", "y".repeat(1109) + emoji + emoji],
    ]);
    expect(sheet.rows[0]!.details().at(-1)).toEqual(["Note", "abc"]);
    for (const row of sheet.rows) {
      const text = JSON.stringify(row.details());
      expect(text).not.toMatch(/\\u0000|\\u0007/);
      // Well formed: every high half is followed by a low half.
      expect(row.details().every(([, value]) => value === value.toWellFormed())).toBe(true);
    }
  });

  it("carries the details on a new product and on nothing else", () => {
    const sheet = readPriceSheet(grid);
    const existing: CatalogueMatch = {
      productId: "p1",
      productVariantId: "v1",
      sku: "E-1",
      productName: "The store's own name for the walker",
      regularPrice: 80,
      salePrice: null,
    };
    const match = (found: CatalogueMatch[]): MatchedRow[] =>
      sheet.rows.map((line) => ({ ...line, matches: line.sku === "E-1" ? found : [] }));
    const items = proposeItems(match([existing]), { ...settings, fullCatalogue: true });
    const added = items.find((item) => item.sku === "N-1")!;
    const priced = items.find((item) => item.sku === "E-1")!;
    expect(added.kind).toBe("new_product");
    expect(added.sheetDetails).toEqual(sheet.rows[0]!.details());
    // The listing the store has keeps the store's name and carries no details:
    // the only thing proposed for it is a price.
    expect(priced.kind).toBe("price_update");
    expect(priced.sheetDetails).toBeNull();
    expect(priced.productName).toBe("The store's own name for the walker");
    // Without the full-catalogue tick an unmatched line is blocked, not a new product.
    const blocked = proposeItems(match([]), settings);
    expect(blocked.every((item) => item.sheetDetails === null)).toBe(true);
  });

  it("stores the details only for a new product, whatever a line carries", () => {
    const pairs: [string, string][] = [["SRP", "39.99"]];
    expect(storedSheetDetails({ kind: "new_product", sheetDetails: pairs })).toEqual(pairs);
    expect(storedSheetDetails({ kind: "new_product", sheetDetails: [] })).toBeNull();
    expect(storedSheetDetails({ kind: "new_product", sheetDetails: null })).toBeNull();
    for (const kind of ["price_update", "not_on_list"] as const) {
      expect(storedSheetDetails({ kind, sheetDetails: pairs })).toBeNull();
    }
    // The one place a line's details reach the database goes through it.
    const source = readFileSync(join(__dirname, "service.ts"), "utf8");
    expect(source).toContain("storedSheetDetails(item)");
    expect(source).not.toMatch(/sheetDetails:\s*item\.sheetDetails/);
  });

  it("builds a line's details only when asked, so a row that is not new costs nothing", () => {
    const sheet = readPriceSheet(grid);
    expect(typeof sheet.rows[0]!.details).toBe("function");
    const source = readFileSync(join(__dirname, "price-sheet.ts"), "utf8");
    expect(source).toContain("details: () => rowDetails(row, keys)");
    // proposeItems asks in one place, the new-product branch.
    const rules = readFileSync(join(__dirname, "cost-plus.ts"), "utf8");
    expect(rules.match(/row\.details\?\.\(\)/g)).toHaveLength(1);
  });

  it("refuses an upload over the details limit while building, before the rest is built", () => {
    // A sheet far over the limit: forty filled cells a line.
    const cells: [string, string][] = Array.from({ length: 40 }, (_, i) => [`C${i}`, "x"]);
    let built = 0;
    const rows: MatchedRow[] = Array.from({ length: 50_000 }, (_, i) => ({
      line: i + 2,
      sku: `NEW-${i}`,
      productName: null,
      cost: 10,
      matches: [],
      details: () => {
        built += 1;
        return cells;
      },
    }));
    const detailsBudget = newDetailsBudget();
    expect(() => proposeItems(rows, { ...settings, fullCatalogue: true, detailsBudget })).toThrow(
      DraftDetailsLimitError,
    );
    // It stopped at the line that passed the limit, not at the end of the sheet.
    expect(built).toBe(Math.floor(MAX_DRAFT_DETAIL_PAIRS / 40) + 1);
    expect(built).toBeLessThan(rows.length / 5);
  });

  it("counts one budget over every store of an upload", () => {
    const cells: [string, string][] = Array.from({ length: 40 }, (_, i) => [`C${i}`, "x"]);
    const lines = Math.floor(MAX_DRAFT_DETAIL_PAIRS / 40 / 2) + 10;
    const rows: MatchedRow[] = Array.from({ length: lines }, (_, i) => ({
      line: i + 2,
      sku: `NEW-${i}`,
      productName: null,
      cost: 10,
      matches: [],
      details: () => cells,
    }));
    const detailsBudget = newDetailsBudget();
    const first = proposeItems(rows, { ...settings, fullCatalogue: true, detailsBudget });
    expect(first.every((item) => item.kind === "new_product")).toBe(true);
    // The same sheet for a second store passes the limit the first left.
    expect(() => proposeItems(rows, { ...settings, fullCatalogue: true, detailsBudget })).toThrow(
      /one upload can hold/,
    );
    // A realistic catalogue fits even if every line of it were new.
    expect(MAX_DRAFT_DETAIL_PAIRS).toBeGreaterThanOrEqual(15_500 * 11);
    expect(MAX_DRAFT_DETAIL_PAIRS).toBeLessThanOrEqual(250_000);
    expect(MAX_DRAFT_DETAILS_CHARS).toBe(12_000_000);
    const text = newDetailsBudget();
    expect(() => chargeDetails(text, [["H", "y".repeat(MAX_DRAFT_DETAILS_CHARS)]])).toThrow(
      DraftDetailsLimitError,
    );
  });

  it("the upload shares one budget across its stores and turns the refusal into a message", () => {
    const source = readFileSync(join(__dirname, "service.ts"), "utf8");
    expect(source.match(/newDetailsBudget\(\)/g)).toHaveLength(1);
    expect(source.indexOf("const detailsBudget = newDetailsBudget();")).toBeLessThan(
      source.indexOf("for (const target of args.targets)"),
    );
    expect(source).toContain(
      "if (error instanceof DraftDetailsLimitError) throw new PricingValidationError(error.message);",
    );
  });

  it("stores lines in statements bounded by lines and by details pairs", () => {
    const pairs = (n: number): [string, string][] =>
      Array.from({ length: n }, (_, i) => [`C${i}`, "x"]);
    const wide = Array.from({ length: 2_500 }, () => ({
      kind: "new_product" as const,
      sheetDetails: pairs(40),
    }));
    const chunks = insertChunks(wide);
    expect(chunks.flat()).toHaveLength(2_500);
    expect(chunks.flat()[0]).toBe(wide[0]);
    for (const chunk of chunks) {
      expect(chunk.length).toBeLessThanOrEqual(INSERT_CHUNK_LINES);
      expect(chunk.reduce((n, item) => n + item.sheetDetails.length, 0)).toBeLessThanOrEqual(
        INSERT_CHUNK_PAIRS,
      );
    }
    expect(chunks[0]).toHaveLength(INSERT_CHUNK_PAIRS / 40);
    // Lines without details, and price lines whatever they carry, go a thousand at a time.
    const plain = Array.from({ length: 2_500 }, () => ({
      kind: "price_update" as const,
      sheetDetails: pairs(40),
    }));
    expect(insertChunks(plain).map((chunk) => chunk.length)).toEqual([1_000, 1_000, 500]);
    // One line over the pair bound still goes, alone; nothing is dropped and order holds.
    const mixed = [
      { kind: "new_product" as const, sheetDetails: pairs(INSERT_CHUNK_PAIRS + 5) },
      { kind: "new_product" as const, sheetDetails: pairs(1) },
    ];
    expect(insertChunks(mixed).map((chunk) => chunk.length)).toEqual([1, 1]);
    expect(insertChunks([])).toEqual([]);
    const source = readFileSync(join(__dirname, "service.ts"), "utf8");
    expect(source).toContain("for (const chunk of insertChunks(items))");
    expect(source).not.toMatch(/items\.slice\(/);
  });

  it("cleans headings as it cleans cells", () => {
    const emoji = "\u{1F600}";
    const sheet = readPriceSheet([
      ["SKU", "Cost", `No\u0000te`, "h".repeat(199) + emoji.slice(0, 1), `${emoji.slice(1)}Odd`],
      ["A-1", "10.00", "a", "b", "c"],
    ]);
    const details = sheet.rows[0]!.details();
    expect(details.map(([heading]) => heading).slice(2)).toEqual(["Note", "h".repeat(199), "�Odd"]);
    for (const [heading, value] of details) {
      expect(heading).toBe(heading.toWellFormed());
      expect(value).toBe(value.toWellFormed());
    }
    expect(sheet.headers.every((heading) => heading === heading.toWellFormed())).toBe(true);
  });

  it("exports a page at a time and never reads a whole draft", () => {
    const service = readFileSync(join(__dirname, "service.ts"), "utf8");
    const page = service.slice(
      service.indexOf("export async function exportSupplierPriceUpdateItemsPage"),
    );
    expect(page.slice(0, page.indexOf("\n}\n"))).toContain("take: EXPORT_PAGE_SIZE");
    const size = Number(/EXPORT_PAGE_SIZE = ([\d_]+);/.exec(service)?.[1]?.replace(/_/g, ""));
    expect(size).toBeGreaterThan(0);
    expect(size).toBeLessThanOrEqual(2_000);
    const route = readFileSync(
      join(__dirname, "../../../../app/api/exports/pricing/supplier-updates/[id]/route.ts"),
      "utf8",
    );
    expect(route).toContain("new ReadableStream");
    expect(route).toContain("exportSupplierPriceUpdateItemsPage(id, after)");
    // The whole-draft read the export used to make is gone.
    expect(service).not.toMatch(/export async function exportSupplierPriceUpdateItems\(/);
  });

  it("reads stored details back as pairs and ignores anything else", () => {
    expect(
      sheetDetailEntries([
        ["Manufacturer", "Acme"],
        ["SRP", "39.99"],
        ["Empty", ""],
        ["Odd", 4],
        "x",
      ]),
    ).toEqual([
      ["Manufacturer", "Acme"],
      ["SRP", "39.99"],
    ]);
    for (const value of [null, undefined, "text", 3, ["a"], { SRP: "39.99" }]) {
      expect(sheetDetailEntries(value)).toEqual([]);
    }
  });
});

describe("a heavy-item fee that cannot be read", () => {
  it("blocks the line instead of pricing it without the fee", () => {
    for (const written of ["5,00", "yes", "5.00 per unit", "1.5E1", "-2", "(5.00)", "tbc"]) {
      const sheet = readPriceSheet([
        ["SKU", "Cost", "Heavy Fee"],
        ["A-1", "10.00", written],
      ]);
      expect(sheet.rows[0], written).toMatchObject({ heavyFee: null, heavyFeeText: written });
      const [item] = proposeItems(
        [row({ cost: 10, heavyFee: null, heavyFeeText: written })],
        settings,
      );
      expect(item, written).toMatchObject({
        status: "blocked",
        reason: "unreadable_heavy_fee",
        proposedPrice: null,
      });
    }
  });

  it("takes an empty cell, a dash, n/a and a zero as no fee", () => {
    const sheet = readPriceSheet([
      ["SKU", "Cost", "HEAVYFEE"],
      ["A-1", "10.00", ""],
      ["A-2", "10.00", "0.00"],
      ["A-3", "10.00", "$2.50"],
      ["A-4", "10.00", "-"],
      ["A-5", "10.00", "N/A"],
      ["A-6", "10.00", "\u2014"],
    ]);
    expect(sheet.rows.map((line) => [line.heavyFee, line.heavyFeeText])).toEqual([
      [null, null],
      [0, null],
      [2.5, null],
      [null, null],
      [null, null],
      [null, null],
    ]);
  });

  it("finds the fee column under the names suppliers use, or the one the operator names", () => {
    for (const heading of [
      "HEAVYFEE",
      "Heavy Item",
      "Heavy Item Surcharge",
      "Oversize",
      "Heavy Fee",
    ]) {
      const sheet = readPriceSheet([
        ["SKU", "Cost", heading],
        ["A-1", "10", "3"],
      ]);
      expect(sheet.columns.heavyFee, heading).toBe(heading);
      expect(sheet.rows[0]?.heavyFee).toBe(3);
    }
    const named = readPriceSheet(
      [
        ["SKU", "Cost", "Freight add-on"],
        ["A-1", "10", "3"],
      ],
      { heavyFeeColumn: "freight ADD-ON" },
    );
    expect(named.columns.heavyFee).toBe("Freight add-on");
    expect(() =>
      readPriceSheet(
        [
          ["SKU", "Cost"],
          ["A-1", "10"],
        ],
        { heavyFeeColumn: "Heavy" },
      ),
    ).toThrow(/heavy-item fee/);
    // The cost column cannot also be the fee column.
    expect(() =>
      readPriceSheet(
        [
          ["SKU", "Cost"],
          ["A-1", "10"],
        ],
        { heavyFeeColumn: "Cost" },
      ),
    ).toThrow(PriceSheetError);
  });
});

describe("a listing the store marks for another supplier", () => {
  const withMarkers = { ...settings, fullCatalogue: true, supplierMarkers: ["bbm"] };

  it("is held for a person even though its SKU is on the sheet", () => {
    const priced = (supplierTag: string | null) =>
      proposeItems([row({ matches: [listing({ supplierTag })] })], withMarkers)[0];
    expect(priced("Silverts")).toMatchObject({
      status: "needs_review",
      reason: "marked_for_another_supplier",
      proposedPrice: 16,
    });
    expect(priced("BBraun")?.reason).toBe("marked_for_another_supplier");
    // The supplier's own, and a listing with no marker at all, are not held for this.
    expect(priced("BBM01")).toMatchObject({ status: "ready", reason: null });
    expect(priced("BBM01-No Image")?.status).toBe("ready");
    expect(priced(null)?.status).toBe("ready");
    expect(priced("  ")?.status).toBe("ready");
  });

  it("is not looked for when no marker was given", () => {
    const [item] = proposeItems(
      [row({ matches: [listing({ supplierTag: "Silverts" })] })],
      settings,
    );
    expect(item).toMatchObject({ status: "ready", reason: null });
  });

  it("knows Best Buy Medical by any of the ways the stores write it", () => {
    const markers = knownMarkersForSupplier("bbm01");
    expect(markers).toEqual(["bbm", "bb", "best buy", "bestbuy"]);
    for (const tag of [
      "BBM",
      "BB",
      "BBM01",
      "BBM01-No Image",
      "bbm 01",
      "BB01",
      "BB - no image",
      "Best Buy",
      "Best Buy Medical",
      "BestBuy Medical",
    ]) {
      expect(tagMatchesMarkers(tag, markers), tag).toBe(true);
    }
    // Other suppliers whose names begin the same way are not taken for it.
    for (const tag of ["BBraun", "BBX", "Bestway", "Best Medical", "BBMedix", "Silverts", ""]) {
      expect(tagMatchesMarkers(tag, markers), tag).toBe(false);
    }
    // A supplier with no known markers gives none, so the upload asks for one.
    expect(knownMarkersForSupplier("MEDD01")).toEqual([]);
    expect(knownMarkersForSupplier(null)).toEqual([]);
  });

  it("matches a marker that ends in a digit exactly, with no further digits", () => {
    expect(tagMatchesMarkers("BBM01", ["bbm01"])).toBe(true);
    expect(tagMatchesMarkers("BBM01-No Image", ["bbm01"])).toBe(true);
    expect(tagMatchesMarkers("BBM011", ["bbm01"])).toBe(false);
    expect(tagMatchesMarkers("BBM011", ["bbm"])).toBe(true);
    expect(tagMatchesMarkers("BBM01", ["bb"])).toBe(false);
  });
});

describe("abnormal lines", () => {
  it("holds a line whose new cost is at or above the current selling price", () => {
    const [equal, above, below] = proposeItems(
      [
        row({ line: 2, sku: "A", cost: 15, matches: [listing({ regularPrice: 15 })] }),
        row({ line: 3, sku: "B", cost: 40, matches: [listing({ regularPrice: 15 })] }),
        row({ line: 4, sku: "C", cost: 14.99, matches: [listing({ regularPrice: 20 })] }),
      ],
      settings,
    );
    expect(equal?.reason).toBe("cost_above_current_price");
    expect(above?.reason).toBe("cost_above_current_price");
    expect(below?.reason).not.toBe("cost_above_current_price");
  });

  it("holds a cost that moved sharply since the supplier's last list, either way", () => {
    const priced = (cost: number, previousCost: number | null) =>
      proposeItems(
        [row({ cost, previousCost, matches: [listing({ regularPrice: cost * 1.5 })] })],
        settings,
      )[0];
    expect(priced(10, 5)).toMatchObject({ reason: "cost_changed_sharply", previousCost: 5 });
    expect(priced(10, 20)).toMatchObject({ reason: "cost_changed_sharply" });
    // Exactly at the threshold, and with no earlier list, it is not held for this.
    expect(priced(10, 8)?.reason).not.toBe("cost_changed_sharply");
    expect(priced(10, null)?.reason).not.toBe("cost_changed_sharply");
  });
});

describe("a full catalogue", () => {
  const full = { ...settings, fullCatalogue: true };

  it("raises a product the store does not list as a new product, priced at the markup", () => {
    const [item] = proposeItems(
      [row({ sku: "NEW-1", cost: 10, heavyFee: 1, matches: [], manufacturer: " Maker " })],
      full,
    );
    expect(item).toMatchObject({
      kind: "new_product",
      status: "needs_review",
      reason: "new_on_supplier_list",
      proposedPrice: 17.6,
      productId: null,
      manufacturer: "Maker",
    });
  });

  it("still blocks a new line that cannot be priced, and blocks it outright when not full", () => {
    const [noCost] = proposeItems([row({ sku: "NEW-2", cost: null, matches: [] })], full);
    expect(noCost).toMatchObject({
      kind: "price_update",
      status: "blocked",
      reason: "missing_cost",
    });
    const [partial] = proposeItems([row({ sku: "NEW-3", matches: [] })], settings);
    expect(partial).toMatchObject({
      kind: "price_update",
      status: "blocked",
      reason: "unmatched_sku",
    });
  });

  it("reads supplier markers as typed and refuses what could match everything", () => {
    expect(parseSupplierMarkers(" BBM, bb ;BBM ")).toEqual(["bbm", "bb"]);
    expect(parseSupplierMarkers("")).toEqual([]);
    for (const value of ["B", "%", "bbm*", ".*", "a,b"]) {
      expect(() => parseSupplierMarkers(value), value).toThrow(CostPlusInputError);
    }
  });

  it("takes a listing for the supplier's only when it is clearly marked", () => {
    const markers = ["bbm", "bb"];
    for (const tag of ["BBM01", "bbm01-No Image", "BBM", "BB", "BB2", " BBM01 ", "BBM01 / spare"]) {
      expect(tagMatchesMarkers(tag, markers), tag).toBe(true);
    }
    for (const tag of [
      "BBraun",
      "BBMX",
      "Silverts",
      "ABBM01",
      "",
      null,
      undefined,
      "Drive Medical",
    ]) {
      expect(tagMatchesMarkers(tag, markers), String(tag)).toBe(false);
    }
    expect(tagMatchesMarkers("BBM01", [])).toBe(false);
  });

  it("raises only the supplier's marked listings that the sheet no longer has", () => {
    const store = [
      listing({ productVariantId: "v1", sku: "ON-SHEET", supplierTag: "BBM01" }),
      {
        ...listing({
          productVariantId: "v2",
          sku: "GONE-IDLE",
          supplierTag: "BBM01",
          stockLevel: 0,
        }),
        unitsSold90d: 0,
      },
      {
        ...listing({
          productVariantId: "v3",
          sku: "GONE-STOCK",
          supplierTag: "BBM01-No Image",
          stockLevel: 4,
        }),
        unitsSold90d: 0,
      },
      {
        ...listing({
          productVariantId: "v4",
          sku: "GONE-SOLD",
          supplierTag: "bbm01",
          stockLevel: null,
        }),
        unitsSold90d: 3,
      },
      listing({ productVariantId: "v5", sku: "OTHER-SUPPLIER", supplierTag: "Silverts" }),
      listing({ productVariantId: "v6", sku: "UNMARKED", supplierTag: null }),
      listing({ productVariantId: "v7", sku: "BRAUN-1", supplierTag: "BBraun" }),
    ];
    const missing = listingsMissingFromSheet(store, new Set(["on-sheet"]), ["bbm"]);
    expect(missing.map((item) => [item.sku, item.reason])).toEqual([
      ["GONE-IDLE", "not_on_list_no_stock_or_sales"],
      ["GONE-SOLD", "not_on_list_has_stock_or_sales"],
      ["GONE-STOCK", "not_on_list_has_stock_or_sales"],
    ]);
    for (const item of missing) {
      expect(item).toMatchObject({
        kind: "not_on_list",
        status: "needs_review",
        line: 0,
        proposedPrice: null,
        cost: null,
      });
      expect(item.productVariantId).toBeTruthy();
    }
    // With no marker given, nothing is taken for the supplier's.
    expect(listingsMissingFromSheet(store, new Set(), [])).toEqual([]);
  });

  it("marks a listing with no photo, by count or by the store's own marker", () => {
    expect(listingNeedsImages({ imageCount: 0, supplierTag: "BBM01" })).toBe(true);
    expect(listingNeedsImages({ imageCount: 3, supplierTag: "BBM01-No Image" })).toBe(true);
    expect(listingNeedsImages({ imageCount: 2, supplierTag: "BBM01" })).toBe(false);
    expect(listingNeedsImages({ imageCount: null, supplierTag: null })).toBe(false);
    const [item] = proposeItems([row({ matches: [listing({ imageCount: 0 })] })], settings);
    expect(item?.needsImages).toBe(true);
  });

  it("counts new products, listings off the list and missing photos in the summary", () => {
    const items = [
      ...proposeItems(
        [
          row({ line: 2, sku: "A", matches: [listing({ imageCount: 0 })] }),
          row({ line: 3, sku: "NEW", matches: [] }),
        ],
        full,
      ),
      ...listingsMissingFromSheet(
        [listing({ sku: "GONE", supplierTag: "BBM01" })],
        new Set(["a", "new"]),
        ["bbm"],
      ),
    ];
    expect(summariseProposal(items)).toMatchObject({
      total: 3,
      ready: 1,
      needsReview: 2,
      newProducts: 1,
      notOnList: 1,
      needsImages: 1,
      increases: 1,
      byReason: { new_on_supplier_list: 1, not_on_list_no_stock_or_sales: 1 },
    });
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
      newProducts: 0,
      notOnList: 0,
      needsImages: 0,
      byReason: { cost_above_current_price: 1, unmatched_sku: 1 },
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
    expect(parseMoney("1,234,567.89")).toBe(1234567.89);
    expect(parseMoney("(3.00)")).toBe(-3);
  });

  it("refuses a decimal comma rather than reading it a hundred times too high", () => {
    for (const value of ["12,50", "1.234,56", "1,23", "12,5000", ",50", "1,,234"]) {
      expect(parseMoney(value), value).toBeNull();
    }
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
    expect(result.columns).toMatchObject({
      sku: "Item #",
      cost: "Dealer Price",
      name: "Description",
    });
    expect(result.rows).toMatchObject([
      { line: 5, sku: "A-1", productName: "Gauze", cost: 2.5, costText: null },
      { line: 6, sku: "A-2", productName: "Tape", cost: 3, costText: null },
    ]);
  });

  it("reads a catalogue with a disclaimer, ITEMNO and ITEM, and a formatting row of zeros", () => {
    const result = readPriceSheet([
      ["DISCLAIMER : This document is strictly confidential"],
      ["MANUFACTURER", "CATEGORY", "ITEMNO", "ITEM", "UPC", "SRP", "Price", "HEAVYFEE", "TAXABLE"],
      ["FormatRow", "", "", "", "", "0", "0", "0"],
      ["Maker", "Respiratory", "AB 100", "EA/1 RESUSCITATOR", "", "", "165.77", "0.00", "YES"],
      ["Maker", "Wound", "AB 200", "BX/30 SPONGE", "051119882803", "12.00", "21.67", "0.00", "YES"],
    ]);
    expect(result.headerLine).toBe(2);
    // The cost is "Price", not the suggested retail price beside it, and the
    // description is ITEM, which is not mistaken for the SKU.
    expect(result.columns).toEqual({
      sku: "ITEMNO",
      cost: "Price",
      name: "ITEM",
      heavyFee: "HEAVYFEE",
      manufacturer: "MANUFACTURER",
      category: "CATEGORY",
      upc: "UPC",
    });
    expect(result.rows[1]).toMatchObject({
      heavyFee: 0,
      manufacturer: "Maker",
      category: "Wound",
      upc: "051119882803",
    });
    expect(result.rows).toMatchObject([
      { line: 4, sku: "AB 100", productName: "EA/1 RESUSCITATOR", cost: 165.77, costText: null },
      { line: 5, sku: "AB 200", productName: "BX/30 SPONGE", cost: 21.67, costText: null },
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
    expect(result.rows).toMatchObject([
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
    expect(read.rows).toMatchObject([
      { line: 3, sku: "10023", productName: "Gauze", cost: 2.5, costText: null },
      { line: 4, sku: "A-2", productName: "Tape", cost: 3, costText: null },
    ]);

    await expect(
      loadSheetGrid({ fileName: "prices.xlsx", bytes, sheetName: "Missing" }),
    ).rejects.toThrow(/"Notes", "Prices"/);
  });

  it("reads one price sheet at a time", async () => {
    let release: () => void = () => {};
    const first = withSheetSlot(
      () => new Promise<string>((resolve) => (release = () => resolve("done"))),
    );
    await expect(withSheetSlot(async () => "second")).rejects.toThrow(/Another price sheet/);
    release();
    await expect(first).resolves.toBe("done");
    // The slot is free again, and is freed by a failure too.
    await expect(withSheetSlot(async () => Promise.reject(new Error("boom")))).rejects.toThrow(
      "boom",
    );
    await expect(withSheetSlot(async () => "third")).resolves.toBe("third");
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
      loadSheetGrid({ fileName: "big.xlsx", bytes: new ArrayBuffer(1_500_001) }),
    ).rejects.toThrow(/larger than 1\.5 MB/);
    await expect(
      loadSheetGrid({ fileName: "big.csv", bytes: new ArrayBuffer(5_000_001) }),
    ).rejects.toThrow(/larger than 5 MB/);
  });
});

describe("the workbook reader", () => {
  const limits = {
    maxRows: 1000,
    maxColumns: 40,
    maxCellChars: 200,
    maxUncompressedBytes: MAX_UNCOMPRESSED_BYTES,
  };
  const xml = (body: string) => `<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n${body}`;
  const sheetXml = (rows: string) =>
    xml(
      `<worksheet xmlns="x"><sheetViews/><cols><col min="1" max="1"/></cols><sheetData>${rows}</sheetData><rowBreaks count="0"/></worksheet>`,
    );

  type Parts = Record<string, string>;
  const CATALOG = sheetXml(
    [
      `<row r="1"><c r="A1" t="s"><v>0</v></c></row>`,
      `<row r="2" spans="1:4"><c r="A2" t="s"><v>1</v></c><c r="B2" t="s"><v>2</v></c><c r="C2" t="s"><v>3</v></c></row>`,
      // Row 3 is absent from the file: an empty line in the sheet.
      `<row r="4"><c r="A4" t="s"><v>4</v></c><c r="B4" t="s"><v>5</v></c><c r="C4"><v>165.77</v></c></row>`,
      `<row r="5"><c r="A5"><v>20045</v></c><c r="B5" t="inlineStr"><is><t>BX/30 </t><r><t>SPONGE</t></r></is></c><c r="C5" t="str"><f>1+2</f><v>21.67</v></c><c r="D5" t="b"><v>1</v></c><c r="E5" t="e"><v>#N/A</v></c><c r="F5" s="3"/></row>`,
    ].join(""),
  );
  const STRINGS = xml(
    `<sst xmlns="x" count="6" uniqueCount="6">` +
      `<si><t>DISCLAIMER</t></si><si><t>ITEMNO</t></si><si><t xml:space="preserve"> ITEM </t></si><si><t>Price</t></si>` +
      `<si><t>AB 100</t></si>` +
      `<si><r><t>EA/1 R&amp;D </t></r><r><rPr><b/></rPr><t>&lt;MASK&gt;_x0041_</t></r><rPh sb="0" eb="1"><t>phonetic</t></rPh></si>` +
      `</sst>`,
  );
  const base: Parts = {
    "[Content_Types].xml": xml("<Types/>"),
    "_rels/.rels": xml("<Relationships/>"),
    "xl/workbook.xml": xml(
      `<workbook xmlns="x" xmlns:r="y"><sheets>` +
        `<sheet name="Hidden first" sheetId="1" state="hidden" r:id="rId1"/>` +
        `<sheet name="Catalog &amp; Prices" sheetId="2" r:id="rId2"/>` +
        `</sheets></workbook>`,
    ),
    "xl/_rels/workbook.xml.rels": xml(
      `<Relationships xmlns="z">` +
        `<Relationship Id="rId1" Type="t/worksheet" Target="worksheets/sheet1.xml"/>` +
        `<Relationship Id="rId2" Type="t/worksheet" Target="/xl/worksheets/sheet2.xml"/>` +
        `<Relationship Id="rId3" Type="t/sharedStrings" Target="sharedStrings.xml"/>` +
        `</Relationships>`,
    ),
    "xl/worksheets/sheet1.xml": sheetXml(
      `<row r="1"><c r="A1" t="inlineStr"><is><t>SKU</t></is></c><c r="B1" t="inlineStr"><is><t>Cost</t></is></c></row>` +
        `<row r="2"><c r="A2" t="inlineStr"><is><t>WRONG</t></is></c><c r="B2"><v>1</v></c></row>`,
    ),
    "xl/worksheets/sheet2.xml": CATALOG,
    "xl/sharedStrings.xml": STRINGS,
  };
  /** A workbook with its parts in the given order; nothing fixes the order in a real one. */
  const workbook = (parts: Parts, order = Object.keys(parts)): Uint8Array => {
    const entries: Record<string, Uint8Array> = {};
    for (const name of order) entries[name] = strToU8(parts[name]!);
    return zipSync(entries, { level: 6 });
  };
  const EXPECTED = [
    ["DISCLAIMER"],
    ["ITEMNO", "ITEM", "Price"],
    [],
    ["AB 100", "EA/1 R&D <MASK>A", "165.77"],
    ["20045", "BX/30 SPONGE", "21.67", "TRUE"],
  ];

  it("reads text, numbers, inline and rich strings, cached formulas and booleans", () => {
    expect(readXlsxGrid(workbook(base), null, limits)).toEqual(EXPECTED);
    const sheet = readPriceSheet(readXlsxGrid(workbook(base), null, limits));
    expect(sheet.headerLine).toBe(2);
    expect(sheet.rows).toMatchObject([
      { line: 4, sku: "AB 100", productName: "EA/1 R&D <MASK>A", cost: 165.77 },
      { line: 5, sku: "20045", productName: "BX/30 SPONGE", cost: 21.67 },
    ]);
  });

  it("gives the same grid whatever order the workbook's parts are in, every time", () => {
    const names = Object.keys(base);
    const orders = [
      names,
      [...names].reverse(),
      // As Excel writes it: the workbook part early, worksheets, then shared strings.
      [
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/workbook.xml",
        "xl/_rels/workbook.xml.rels",
        "xl/worksheets/sheet1.xml",
        "xl/worksheets/sheet2.xml",
        "xl/sharedStrings.xml",
      ],
      // Shared strings first, the part that names the sheets last.
      [
        "xl/sharedStrings.xml",
        "xl/worksheets/sheet2.xml",
        "xl/worksheets/sheet1.xml",
        "[Content_Types].xml",
        "_rels/.rels",
        "xl/_rels/workbook.xml.rels",
        "xl/workbook.xml",
      ],
    ];
    for (const order of orders) {
      const bytes = workbook(base, order);
      for (let read = 0; read < 25; read += 1) {
        expect(readXlsxGrid(bytes, null, limits), order.join(",")).toEqual(EXPECTED);
      }
    }
  });

  it("skips a hidden first sheet, and takes a sheet by name in any case", () => {
    expect(readXlsxGrid(workbook(base), "hidden FIRST", limits)).toEqual([
      ["SKU", "Cost"],
      ["WRONG", "1"],
    ]);
    expect(readXlsxGrid(workbook(base), " catalog & prices ", limits)).toEqual(EXPECTED);
    expect(() => readXlsxGrid(workbook(base), "Missing", limits)).toThrow(
      /No worksheet named "Missing"\. The workbook has: "Hidden first", "Catalog & Prices"/,
    );
    const allHidden = {
      ...base,
      "xl/workbook.xml": base["xl/workbook.xml"]!.replace(
        'sheetId="2"',
        'sheetId="2" state="veryHidden"',
      ),
    };
    expect(() => readXlsxGrid(workbook(allHidden), null, limits)).toThrow(/no visible worksheet/);
  });

  it("reads a workbook with no shared strings part, and cells with no reference", () => {
    const parts: Parts = { ...base };
    delete parts["xl/sharedStrings.xml"];
    parts["xl/worksheets/sheet2.xml"] = sheetXml(
      `<row><c t="inlineStr"><is><t>SKU</t></is></c><c t="inlineStr"><is><t>Cost</t></is></c></row>` +
        `<row><c t="inlineStr"><is><t>A-1</t></is></c><c><v>2.5</v></c></row>`,
    );
    expect(readXlsxGrid(workbook(parts), null, limits)).toEqual([
      ["SKU", "Cost"],
      ["A-1", "2.5"],
    ]);
  });

  it("counts rows itself instead of believing the file's row numbers", () => {
    const repeated = Array.from({ length: 30 }, () => `<row r="3"><c r="A3"><v>1</v></c></row>`);
    const parts = { ...base, "xl/worksheets/sheet2.xml": sheetXml(repeated.join("")) };
    // Thirty rows all numbered 3 are thirty rows.
    expect(readXlsxGrid(workbook(parts), null, { ...limits, maxRows: 40 })).toHaveLength(32);
    expect(() => readXlsxGrid(workbook(parts), null, { ...limits, maxRows: 20 })).toThrow(
      /more than 20 rows/,
    );
    // A row numbered far ahead is refused, not padded out to.
    const far = {
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(`<row r="999999"><c r="A999999"><v>1</v></c></row>`),
    };
    expect(() => readXlsxGrid(workbook(far), null, limits)).toThrow(/more than 1,000 rows/);
  });

  it("keeps to the column and cell limits", () => {
    const wide = Array.from({ length: 60 }, (_, index) => `<c><v>${index}</v></c>`).join("");
    const long = `<c r="A2" t="inlineStr"><is><t>${"x".repeat(500)}</t></is></c>`;
    const parts = {
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(`<row r="1">${wide}</row><row r="2">${long}</row>`),
    };
    const grid = readXlsxGrid(workbook(parts), null, {
      ...limits,
      maxColumns: 10,
      maxCellChars: 50,
    });
    expect(grid[0]).toHaveLength(10);
    expect(grid[1]?.[0]).toHaveLength(50);
    // A reference far to the right is dropped, not padded out to.
    const farRight = {
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(
        `<row r="1"><c r="XFD1"><v>9</v></c><c r="A1"><v>1</v></c></row>`,
      ),
    };
    expect(readXlsxGrid(workbook(farRight), null, limits)).toEqual([["1"]]);
  });

  it("refuses a workbook that unpacks to more than the limit, before unpacking it", () => {
    const parts = {
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(
        `<row r="1"><c r="A1" t="inlineStr"><is><t>${"A".repeat(2_000_000)}</t></is></c></row>`,
      ),
    };
    const bytes = workbook(parts);
    // Two megabytes of one letter compress to a few kilobytes.
    expect(bytes.length).toBeLessThan(20_000);
    expect(() => readXlsxGrid(bytes, null, { ...limits, maxUncompressedBytes: 1_000_000 })).toThrow(
      /unpacks to more than/,
    );
    // The limit counts the shared strings with the worksheet.
    const sharedHeavy = {
      ...base,
      "xl/sharedStrings.xml": xml(`<sst><si><t>${"B".repeat(900_000)}</t></si></sst>`),
    };
    expect(() =>
      readXlsxGrid(workbook(sharedHeavy), null, { ...limits, maxUncompressedBytes: 500_000 }),
    ).toThrow(/unpacks to more than/);
    // Another worksheet's size is not this one's concern, and it is never unpacked.
    const otherHeavy = { ...base, "xl/worksheets/sheet1.xml": sheetXml("<row/>".repeat(400_000)) };
    expect(
      readXlsxGrid(workbook(otherHeavy), null, { ...limits, maxUncompressedBytes: 100_000 }),
    ).toEqual(EXPECTED);
  });

  it("refuses a damaged workbook instead of reading it as a shorter list", () => {
    const rows = Array.from(
      { length: 400 },
      (_, index) =>
        `<row r="${index + 1}"><c r="A${index + 1}" t="inlineStr"><is><t>SKU-${index}-${(index * 7919) % 1000}</t></is></c><c r="B${index + 1}"><v>${index}.5</v></c></row>`,
    ).join("");
    const good = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(rows) });
    expect(readXlsxGrid(good, null, limits)).toHaveLength(400);

    // Flip one byte at a time through the middle of the file: every result is
    // either the whole list or a refusal, never part of it.
    let refused = 0;
    for (let at = Math.floor(good.length * 0.3); at < Math.floor(good.length * 0.8); at += 97) {
      const bad = good.slice();
      bad[at] = bad[at]! ^ 0x5a;
      try {
        expect(readXlsxGrid(bad, null, limits)).toHaveLength(400);
      } catch (error) {
        expect(error).toBeInstanceOf(PriceSheetError);
        refused += 1;
      }
    }
    expect(refused).toBeGreaterThan(0);

    for (const cut of [10, Math.floor(good.length / 2), good.length - 30]) {
      expect(() => readXlsxGrid(good.slice(0, cut), null, limits)).toThrow(PriceSheetError);
    }
    expect(() => readXlsxGrid(strToU8("not a zip at all, just text"), null, limits)).toThrow(
      PriceSheetError,
    );
    const noWorkbook: Parts = { ...base };
    delete noWorkbook["xl/workbook.xml"];
    expect(() => readXlsxGrid(workbook(noWorkbook), null, limits)).toThrow(PriceSheetError);
    const noSheet: Parts = { ...base };
    delete noSheet["xl/worksheets/sheet2.xml"];
    expect(() => readXlsxGrid(workbook(noSheet), null, limits)).toThrow(PriceSheetError);
  });

  it("reads stored entries as well as deflated ones", () => {
    const entries: Record<string, Uint8Array> = {};
    for (const [name, text] of Object.entries(base)) entries[name] = strToU8(text);
    expect(readXlsxGrid(zipSync(entries, { level: 0 }), null, limits)).toEqual(EXPECTED);
  });

  /** The offset of the zip's end record: the last 22 bytes when there is no comment. */
  const endRecord = (bytes: Uint8Array) => bytes.length - 22;
  const patched = (bytes: Uint8Array, edit: (view: DataView, copy: Uint8Array) => void) => {
    const copy = bytes.slice();
    edit(new DataView(copy.buffer), copy);
    return copy;
  };

  it("refuses a zip that could be read two ways", () => {
    const good = workbook(base);
    expect(readZipDirectory(good).size).toBe(Object.keys(base).length);
    // The two entry counts in the end record disagree: one reader would see
    // an entry another does not. This is how a size check was talked past.
    for (const [offset, value] of [
      [8, 1],
      [10, 1],
      [8, 0xffff],
      [10, 0xffff],
    ] as const) {
      const bad = patched(good, (view) => view.setUint16(endRecord(good) + offset, value, true));
      expect(() => readXlsxGrid(bad, null, limits), `end record +${offset}`).toThrow(
        PriceSheetError,
      );
    }
    // A directory offset or size that does not add up to where the end record is.
    for (const offset of [12, 16]) {
      const bad = patched(good, (view) =>
        view.setUint32(
          endRecord(good) + offset,
          view.getUint32(endRecord(good) + offset, true) + 1,
          true,
        ),
      );
      expect(() => readXlsxGrid(bad, null, limits), `end record +${offset}`).toThrow(
        PriceSheetError,
      );
    }
    // Zip64 sizes, and a zip64 locator ahead of the end record.
    const zip64 = patched(good, (view) => view.setUint32(endRecord(good) + 16, 0xffffffff, true));
    expect(() => readXlsxGrid(zip64, null, limits)).toThrow(PriceSheetError);
    // Trailing bytes after the end record, which the comment length does not cover.
    const trailing = new Uint8Array(good.length + 4);
    trailing.set(good);
    expect(() => readXlsxGrid(trailing, null, limits)).toThrow(PriceSheetError);
  });

  /** Finds an entry in the zip's central directory and lets the caller rewrite its record. */
  const rewriteRecord = (
    bytes: Uint8Array,
    name: string,
    edit: (view: DataView, entry: number) => void,
  ): Uint8Array => {
    const copy = bytes.slice();
    const view = new DataView(copy.buffer);
    const end = copy.length - 22;
    let entry = view.getUint32(end + 16, true);
    while (entry < end) {
      const nameLength = view.getUint16(entry + 28, true);
      if (new TextDecoder().decode(copy.subarray(entry + 46, entry + 46 + nameLength)) === name) {
        edit(view, entry);
        return copy;
      }
      entry +=
        46 + nameLength + view.getUint16(entry + 30, true) + view.getUint16(entry + 32, true);
    }
    throw new Error(`no entry ${name}`);
  };

  it("stops unpacking at the declared length, in time as well as memory", () => {
    // Sixty megabytes of one letter: a few tens of kilobytes on disk.
    const huge = sheetXml(
      `<row r="1"><c r="A1" t="inlineStr"><is><t>${"A".repeat(60_000_000)}</t></is></c></row>`,
    );
    const good = workbook({ ...base, "xl/worksheets/sheet2.xml": huge });
    expect(good.length).toBeLessThan(200_000);
    const prefix = strToU8(huge.slice(0, 1000));
    // The directory is made to say the worksheet is a thousand bytes, with
    // the checksum of its first thousand: a reader that unpacked into a
    // thousand-byte buffer and threw the rest away would find nothing wrong,
    // having decoded all sixty megabytes to find it.
    const lying = rewriteRecord(good, "xl/worksheets/sheet2.xml", (view, entry) => {
      view.setUint32(entry + 16, crc32(prefix), true);
      view.setUint32(entry + 24, 1000, true);
    });
    const started = performance.now();
    expect(() => readXlsxGrid(lying, null, limits)).toThrow(/damaged/);
    expect(performance.now() - started).toBeLessThan(250);

    // Declared as nothing at all: a size of zero must not mean "no limit".
    const empty = rewriteRecord(good, "xl/sharedStrings.xml", (view, entry) => {
      view.setUint32(entry + 16, 0, true);
      view.setUint32(entry + 24, 0, true);
    });
    const again = performance.now();
    expect(() =>
      readXlsxGrid(empty, null, { ...limits, maxUncompressedBytes: 100_000_000 }),
    ).toThrow(PriceSheetError);
    expect(performance.now() - again).toBeLessThan(2500);
  });

  it("refuses an entry whose local header is for another part", () => {
    const good = workbook(base);
    const directory = readZipDirectory(good);
    const other = directory.get("xl/worksheets/sheet1.xml")!;
    // The directory's record for the visible sheet is pointed at the hidden
    // sheet's bytes, sizes and checksum and all.
    const swapped = rewriteRecord(good, "xl/worksheets/sheet2.xml", (view, entry) => {
      view.setUint32(entry + 16, other.crc, true);
      view.setUint32(entry + 20, other.compressedSize, true);
      view.setUint32(entry + 24, other.size, true);
      view.setUint32(entry + 42, other.offset, true);
    });
    expect(() => readXlsxGrid(swapped, null, limits)).toThrow(PriceSheetError);
  });

  it("refuses XML it does not read exactly, rather than reading it wrong", () => {
    const withSheet = (rows: string) =>
      workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(rows) });
    const row = `<row r="1"><c r="A1"><v>1</v></c></row>`;
    for (const [label, rows] of [
      ["a commented-out row", `${row}<!-- <row r="2"><c r="A2"><v>2</v></c></row> -->`],
      [
        "a CDATA section",
        `<row r="1"><c r="A1" t="inlineStr"><is><t><![CDATA[x]]></t></is></c></row>`,
      ],
      ["a row end tag with a space", `<row r="1"><c r="A1"><v>1</v></c></row >${row}`],
      [
        "a cell end tag with a space",
        `<row r="1"><c r="A1"><v>1</v></c ><c r="B1"><v>2</v></c></row>`,
      ],
      ["an unclosed cell", `<row r="1"><c r="A1"><v>1</v></row>`],
      ["an unclosed value", `<row r="1"><c r="A1"><v>1</c></row>`],
      ["an unclosed row", `<row r="1"><c r="A1"><v>1</v></c>`],
      ["a shared string that is not there", `<row r="1"><c r="A1" t="s"><v>999</v></c></row>`],
      [
        "a shared string index that is not a number",
        `<row r="1"><c r="A1" t="s"><v>1e0</v></c></row>`,
      ],
      ["a processing instruction", `<?hidden <row r="1"><c r="A1"><v>9</v></c></row> ?>${row}`],
      ["an attribute with no value", `<row r="1"><c r="A1" hidden><v>1</v></c></row>`],
      ["two values in one cell", `<row r="1"><c r="A1"><v>1</v><v>2</v></c></row>`],
    ] as const) {
      expect(() => readXlsxGrid(withSheet(rows), null, limits), label).toThrow(PriceSheetError);
    }
    const looseShared = {
      ...base,
      "xl/sharedStrings.xml": base["xl/sharedStrings.xml"]!.replace("</si>", "</si >"),
    };
    expect(() => readXlsxGrid(workbook(looseShared), null, limits)).toThrow(PriceSheetError);
    const unclosedPhonetic = {
      ...base,
      "xl/sharedStrings.xml": base["xl/sharedStrings.xml"]!.replace("</rPh>", ""),
    };
    expect(() => readXlsxGrid(workbook(unclosedPhonetic), null, limits)).toThrow(PriceSheetError);
    // An encoding other than UTF-8, declared or simply used.
    const latin1Declared = {
      ...base,
      "xl/worksheets/sheet2.xml": base["xl/worksheets/sheet2.xml"]!.replace("UTF-8", "ISO-8859-1"),
    };
    expect(() => readXlsxGrid(workbook(latin1Declared), null, limits)).toThrow(PriceSheetError);
    const notUtf8: Record<string, Uint8Array> = {};
    for (const [name, text] of Object.entries(base)) notUtf8[name] = strToU8(text);
    const sheetBytes = strToU8(
      sheetXml(`<row r="1"><c r="A1" t="inlineStr"><is><t>caf?</t></is></c></row>`),
    );
    sheetBytes[sheetBytes.indexOf(0x3f, 60)] = 0xe9; // a lone Latin-1 e-acute
    notUtf8["xl/worksheets/sheet2.xml"] = sheetBytes;
    expect(() => readXlsxGrid(zipSync(notUtf8), null, limits)).toThrow(PriceSheetError);
    const utf16 = new Uint8Array([0xff, 0xfe, 0x3c, 0x00]);
    const entries: Record<string, Uint8Array> = {};
    for (const [name, text] of Object.entries(base)) entries[name] = strToU8(text);
    entries["xl/worksheets/sheet2.xml"] = utf16;
    expect(() => readXlsxGrid(zipSync(entries), null, limits)).toThrow(PriceSheetError);
  });

  it("refuses unclosed elements in time that grows with the file, not its square", () => {
    const timed = (cells: number) => {
      const rows = `<row r="1">${`<c r="A1">`.repeat(cells)}</row>`;
      const bytes = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(rows) });
      const started = performance.now();
      expect(() => readXlsxGrid(bytes, null, limits)).toThrow(PriceSheetError);
      return performance.now() - started;
    };
    timed(1000); // warm up
    // 80,000 unclosed cells took 5.5 seconds with the pattern this replaced.
    expect(timed(80_000)).toBeLessThan(1500);
    for (const tag of ["<t>", "<v>", '<rPh sb="0">', "<is>"]) {
      const rows = `<row r="1"><c r="A1" t="inlineStr"><is>${tag.repeat(60_000)}</is></c></row>`;
      const bytes = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(rows) });
      const started = performance.now();
      try {
        readXlsxGrid(bytes, null, limits);
      } catch (error) {
        expect(error).toBeInstanceOf(PriceSheetError);
      }
      expect(performance.now() - started, tag).toBeLessThan(1500);
    }
  });

  it("refuses a single row too large to be a row of a price sheet", () => {
    const cell = `<c><v>1</v></c>`;
    const big = `<row r="1">${cell.repeat(Math.ceil(MAX_ELEMENT_BYTES / cell.length) + 10)}</row>`;
    const bytes = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(big) });
    expect(() => readXlsxGrid(bytes, null, limits)).toThrow(/unpacks to more than/);
    const fine = `<row r="1">${cell.repeat(5000)}</row>`;
    expect(
      readXlsxGrid(
        workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(fine) }),
        null,
        limits,
      )[0],
    ).toHaveLength(40);
  });

  it("bounds the cells in a row and the shared strings in a workbook", () => {
    const cells = (count: number) => `<row r="1">${"<c/>".repeat(count)}</row>`;
    const at = workbook({
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(cells(MAX_CELLS_PER_ROW)),
    });
    expect(readXlsxGrid(at, null, limits)).toEqual([[]]);
    const over = workbook({
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(cells(MAX_CELLS_PER_ROW + 1)),
    });
    expect(() => readXlsxGrid(over, null, limits)).toThrow(/unpacks to more than/);
    const strings = (count: number) => ({
      ...base,
      "xl/sharedStrings.xml": xml(`<sst>${"<si/>".repeat(count)}</sst>`),
      "xl/worksheets/sheet2.xml": sheetXml(
        `<row r="1"><c r="A1" t="s"><v>0</v></c><c r="B1"><v>1</v></c></row>`,
      ),
    });
    expect(readXlsxGrid(workbook(strings(1000)), null, limits)).toEqual([["", "1"]]);
    expect(() => readXlsxGrid(workbook(strings(MAX_SHARED_STRINGS + 1)), null, limits)).toThrow(
      /unpacks to more than/,
    );
  });

  it("reads a number Excel stored in scientific notation as plain digits", () => {
    expect(plainNumber("7.0000000000000007E-2")).toBe("0.07");
    expect(plainNumber("1E-3")).toBe("0.001");
    expect(plainNumber("6.25E-2")).toBe("0.0625");
    expect(plainNumber("1.2345E4")).toBe("12345");
    expect(plainNumber("-5e-1")).toBe("-0.5");
    expect(plainNumber("0E0")).toBe("0");
    // Every digit of a long number is kept: a barcode must not change.
    expect(plainNumber("1.234567890123E12")).toBe("1234567890123");
    expect(plainNumber("1.23456789012345E14")).toBe("123456789012345");
    expect(plainNumber("9.99999999999999E14")).toBe("999999999999999");
    // Not a number in that form, or beyond what is written plainly: unchanged.
    for (const text of ["165.77", "20045", "ABC", "1E", "E5", "1e400", "1e-30", "0x10", ""]) {
      expect(plainNumber(text), text).toBe(text);
    }
    const rows =
      `<row r="1"><c r="A1" t="inlineStr"><is><t>SKU</t></is></c><c r="B1" t="inlineStr"><is><t>Cost</t></is></c></row>` +
      `<row r="2"><c r="A2" t="inlineStr"><is><t>A-1</t></is></c><c r="B2"><v>7.0000000000000007E-2</v></c></row>` +
      // Typed as text, or a formula's text result, it stays as written: only
      // a numeric cell is a number.
      `<row r="3"><c r="A3" t="inlineStr"><is><t>1.5E1</t></is></c><c r="B3" t="str"><v>1.5E1</v></c></row>`;
    const grid = readXlsxGrid(
      workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(rows) }),
      null,
      limits,
    );
    expect(grid).toEqual([
      ["SKU", "Cost"],
      ["A-1", "0.07"],
      ["1.5E1", "1.5E1"],
    ]);
    expect(readPriceSheet(grid).rows[0]).toMatchObject({ sku: "A-1", cost: 0.07 });
  });

  it("bounds the text runs in one cell", () => {
    const runs = (count: number) =>
      `<row r="1"><c r="A1" t="inlineStr"><is>${"<t>a</t>".repeat(count)}</is></c></row>`;
    const at = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(runs(MAX_TEXT_RUNS)) });
    expect(readXlsxGrid(at, null, limits)[0]?.[0]).toHaveLength(200);
    const over = workbook({
      ...base,
      "xl/worksheets/sheet2.xml": sheetXml(runs(MAX_TEXT_RUNS + 1)),
    });
    expect(() => readXlsxGrid(over, null, limits)).toThrow(PriceSheetError);
  });

  it("is not confused by elements whose names begin like the ones it reads", () => {
    const rows =
      `<row r="1"><cx/><col r="Z9"/><c r="A1"><v>1</v><vt>9</vt></c><cc r="B1"><v>8</v></cc></row>` +
      `<rowBreaks><brk r="5"/></rowBreaks>`;
    const bytes = workbook({
      ...base,
      "xl/worksheets/sheet2.xml": xml(`<worksheet><sheetData>${rows}</sheetData></worksheet>`),
    });
    expect(readXlsxGrid(bytes, null, limits)).toEqual([["1"]]);
    // A ">" inside an attribute value is not the end of the tag, and text
    // inside one attribute's value is never taken for another attribute.
    const tricky = `<row r="1" note="a>b"><c r="A1" note="x>y r='Z9' t='s'"><v>7</v></c><c note='t="s"' r="B1"><v>8</v></c></row>`;
    expect(
      readXlsxGrid(
        workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(tricky) }),
        null,
        limits,
      ),
    ).toEqual([["7", "8"]]);
    const oddName = {
      ...base,
      "xl/workbook.xml": xml(
        `<workbook xmlns:r="y"><sheets>` +
          `<sheet name="x state='hidden' y" sheetId="1" r:id="rId1"/>` +
          `<sheet name="Catalog" sheetId="2" r:id="rId2"/></sheets></workbook>`,
      ),
    };
    // A sheet with a strange name is still the first visible sheet.
    expect(readXlsxGrid(workbook(oddName), null, limits)).toEqual([
      ["SKU", "Cost"],
      ["WRONG", "1"],
    ]);
    // Attribute names that end like the ones read: xr, spans, ar.
    const attrs = `<row spans="1:9" xr="77" r="2"><c xr="B9" ar="C9" r="A2" t="n" s="1"><v>5</v></c></row>`;
    const second = workbook({ ...base, "xl/worksheets/sheet2.xml": sheetXml(attrs) });
    expect(readXlsxGrid(second, null, limits)).toEqual([[], ["5"]]);
  });

  it("decodes references and escapes, and maps cell references to columns", () => {
    expect(
      decodeXmlText("R&amp;D &lt;b&gt; &quot;x&quot; &apos;y&apos; &#65;&#x42; &unknown;"),
    ).toBe("R&D <b> \"x\" 'y' AB &unknown;");
    expect(decodeXmlText("line_x000A_break tab_x0009_ bell_x0007_")).toBe("line break tab  bell");
    expect(columnIndex("A1")).toBe(0);
    expect(columnIndex("Z9")).toBe(25);
    expect(columnIndex("AA10")).toBe(26);
    expect(columnIndex("XFD1")).toBe(16383);
    expect(columnIndex("12")).toBe(-1);
    expect(columnIndex(null)).toBe(-1);
    expect(crc32(strToU8("123456789"))).toBe(0xcbf43926);
  });

  it("reads through the loader, with the loader's own limits", async () => {
    const bytes = workbook(base);
    const copy = bytes.slice().buffer as ArrayBuffer;
    expect(await loadSheetGrid({ fileName: "Catalogue.XLSX", bytes: copy })).toEqual(EXPECTED);
    expect(
      await loadSheetGrid({ fileName: "c.xlsx", bytes: copy, sheetName: "hidden first" }),
    ).toHaveLength(2);
  });
});

describe("this stage cannot reach a store", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..", "..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

  const SERVICE_DIR = "src/server/services/pricing/supplier-price-update";
  const UI_DIR = "src/app/(dashboard)/products/pricing/supplier-updates";
  const EXPORT_DIR = "src/app/api/exports/pricing/supplier-updates";

  // Every source file under the three directories, found by walking them, so
  // a file added later is read without anyone remembering to list it.
  function walk(rel: string): string[] {
    return readdirSync(join(ROOT, rel)).flatMap((name) => {
      const child = `${rel}/${name}`;
      if (statSync(join(ROOT, child)).isDirectory()) return walk(child);
      return /\.tsx?$/.test(name) && !/\.test\.tsx?$/.test(name) ? [child] : [];
    });
  }
  const files = [...walk(SERVICE_DIR), ...walk(UI_DIR), ...walk(EXPORT_DIR)];

  it("covers the module's files", () => {
    expect(files.length).toBeGreaterThanOrEqual(10);
    for (const expected of [
      `${SERVICE_DIR}/service.ts`,
      `${SERVICE_DIR}/load-sheet.ts`,
      `${UI_DIR}/actions.ts`,
      `${UI_DIR}/[id]/page.tsx`,
      `${EXPORT_DIR}/[id]/route.ts`,
    ]) {
      expect(files).toContain(expected);
    }
  });

  for (const file of files) {
    it(`${file} holds no route to a store, a supplier or the write path`, () => {
      const code = stripComments(read(file));
      // The store's client, by any path.
      // Naming the platform in a query is not a route to it; importing its client is.
      expect(code).not.toMatch(/from\s+["'][^"']*bigcommerce[^"']*["']/i);
      expect(code).not.toMatch(/(import|require)\s*\(\s*["'][^"']*bigcommerce/i);
      // The price write and rollback services, by an alias or a relative path.
      expect(code).not.toMatch(/\/writeback["']/);
      expect(code).not.toMatch(/\/rollback["']/);
      expect(code).not.toMatch(/price-writeback/);
      // No way out of the process: no request, by any of the usual clients.
      expect(code).not.toMatch(/\bfetch\s*\(/);
      expect(code).not.toMatch(/\b(axios|undici|got|node-fetch|XMLHttpRequest|WebSocket)\b/);
      expect(code).not.toMatch(
        /(from|import|require)\s*\(?\s*["'](node:)?(https?|http2|net|tls|dgram|child_process)["']/,
      );
      // No raw SQL: every write is a named Prisma model call, which the test
      // below can read.
      expect(code).not.toMatch(/\$(executeRaw|queryRaw|executeRawUnsafe|queryRawUnsafe)/);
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

  /**
   * Every module the feature may import. The word-matching above can be
   * walked around by a path that happens not to contain the watched words;
   * a list of what is allowed cannot. Adding a module here is a decision,
   * and a module that reaches a store does not belong on it.
   */
  const ALLOWED_IMPORTS = new Set([
    "react",
    "next/cache",
    "next/link",
    "next/navigation",
    "lucide-react",
    "papaparse",
    "node:zlib",
    "@prisma/client",
    "@/components/shell/PageHeader",
    "@/components/ui/badge",
    "@/components/ui/button",
    "@/components/ui/card",
    "@/components/ui/input",
    "@/components/ui/label",
    "@/lib/feature-flags",
    "@/lib/permissions",
    // Pure: how a sheet's SKU is recognised under another way of writing it.
    "@/lib/sku-match",
    "@/server/audit",
    // Who may change whose work (owner decision, 2026-12-31): reads roles only.
    "@/server/services/super-admin",
    "@/server/db/client",
    "@/server/permissions",
    "@/server/services/exports/csv",
    "@/server/services/feature-flags",
    "@/server/services/orders/sale-rule",
    "@/server/services/pricing/validation",
    "@/server/services/pricing/supplier-price-update/cost-plus",
    "@/server/services/pricing/supplier-price-update/load-sheet",
    "@/server/services/pricing/supplier-price-update/price-sheet",
    "@/server/services/pricing/supplier-price-update/service",
  ]);
  /**
   * Relative imports, by where the importing file lives: the same path means
   * a different module from a different directory, so one list for all would
   * let `../forms` from the service directory through.
   */
  const ALLOWED_RELATIVE: Record<string, ReadonlySet<string>> = {
    [SERVICE_DIR]: new Set(["./cost-plus", "./price-sheet", "./xlsx-reader", "../validation"]),
    [UI_DIR]: new Set(["./actions", "./bulk-form"]),
    [`${UI_DIR}/new`]: new Set(["../forms"]),
    [`${UI_DIR}/[id]`]: new Set(["../forms", "../bulk-form"]),
    [`${EXPORT_DIR}/[id]`]: new Set<string>(),
  };

  it("imports nothing outside a fixed list of modules", () => {
    const seen = new Set<string>();
    for (const file of files) {
      const code = read(file);
      const specifiers = [
        ...code.matchAll(/\bfrom\s*["']([^"']+)["']/g),
        ...code.matchAll(/\bimport\s*["']([^"']+)["']/g),
        ...code.matchAll(/\b(?:import|require)\s*\(\s*["'`]([^"'`]+)["'`]/g),
      ].map((match) => match[1] ?? "");
      for (const specifier of specifiers) {
        seen.add(specifier);
        const directory = file.slice(0, file.lastIndexOf("/"));
        const allowed = specifier.startsWith(".")
          ? (ALLOWED_RELATIVE[directory]?.has(specifier) ?? false)
          : ALLOWED_IMPORTS.has(specifier);
        expect(allowed, `${file} imports ${specifier}`).toBe(true);
      }
      // A module name that is computed cannot be checked, so there is none.
      expect(code, file).not.toMatch(/\b(?:import|require)\s*\(\s*[^"'`\s)]/);
      // The database handle is used by name and by dotted model only: never
      // indexed with a string, taken apart, or kept under another name, any
      // of which would put a write where the table check cannot read it.
      const plain = stripComments(code);
      expect(plain, file).not.toMatch(/\b(?:prisma|tx)\s*(?:\.\s*\w+\s*)?\[/);
      expect(plain, file).not.toMatch(/=\s*(?:prisma|tx)\b(?!\s*\.)/);
      expect(plain, file).not.toMatch(/=\s*(?:prisma|tx)\s*\.\s*\w+\s*[;,)\n]/);
      // The request function by any spelling, and the global object it hangs on.
      expect(stripComments(code), file).not.toMatch(/\bfetch\b|\bglobalThis\b|\bXMLHttpRequest\b/);
    }
    expect(seen.has("@/server/db/client")).toBe(true);
    // The pricing module's index gathers the whole feature area; the one
    // thing wanted from it is imported from its own file instead.
    expect(seen.has("@/server/services/pricing")).toBe(false);
  });

  it("writes only its own two tables, and the audit log through writeAudit", () => {
    // Every Prisma write method, including the forms that return rows.
    const METHODS =
      "create|createMany|createManyAndReturn|update|updateMany|updateManyAndReturn|upsert|delete|deleteMany";
    const own = new Set(["supplierPriceUpdate", "supplierPriceUpdateItem"]);
    let seen = 0;
    for (const file of files) {
      // Whitespace and line breaks around the dots are closed up first, so a
      // call the formatter has broken across lines reads the same.
      const code = stripComments(read(file)).replace(/\s*\.\s*/g, ".");
      for (const match of code.matchAll(
        new RegExp(`\\b(\\w+)\\.(\\w+)\\.(?:${METHODS})\\s*\\(`, "g"),
      )) {
        seen += 1;
        // Only through the two handles the service uses, never a delegate
        // held under another name.
        expect(["prisma", "tx"], `${file}: ${match[0]}`).toContain(match[1]);
        expect(own.has(match[2] ?? ""), `${file} writes ${match[2]}`).toBe(true);
      }
      // A write method called on anything else, such as a delegate kept in a
      // variable, is not a shape this feature uses.
      for (const match of code.matchAll(new RegExp(`(\\S+)\\.(?:${METHODS})\\s*\\(`, "g"))) {
        expect(match[1], `${file}: ${match[0]}`).toMatch(
          /(?:^|[^\w.])(?:prisma|tx)\.supplierPriceUpdate(?:Item)?$/,
        );
      }
      if (file !== `${SERVICE_DIR}/service.ts`) {
        expect(new RegExp(`\\.(?:${METHODS})\\s*\\(`).test(code), `${file} writes`).toBe(false);
      }
    }
    expect(seen).toBeGreaterThan(5);
  });

  it("takes the update's row lock before any line changes and before an approval counts", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    const body = (name: string) => {
      const start = code.indexOf(`export async function ${name}(`);
      const next = code.indexOf("\nexport ", start + 1);
      return code.slice(start, next === -1 ? undefined : next);
    };
    const decide = body("decideSupplierPriceUpdateItems");
    const lock = decide.indexOf("await lockDraft(tx, args.updateId)");
    expect(lock).toBeGreaterThan(decide.indexOf("prisma.$transaction("));
    expect(lock).toBeLessThan(decide.indexOf("tx.supplierPriceUpdateItem.updateMany"));
    // No line write outside the transaction.
    expect(decide).not.toContain("prisma.supplierPriceUpdateItem.");

    const approve = body("approveSupplierPriceUpdate");
    const flip = approve.indexOf('where: { id: args.updateId, status: "draft" }');
    expect(flip).toBeGreaterThan(approve.indexOf("prisma.$transaction("));
    expect(flip).toBeLessThan(approve.indexOf("tx.supplierPriceUpdateItem.count"));
    expect(approve).not.toContain("prisma.supplierPriceUpdateItem.");

    const lockDraft = code.slice(code.indexOf("async function lockDraft("));
    expect(lockDraft).toContain('where: { id: updateId, status: "draft" }');
  });

  it("counts recent sales through the sale rule, and reads orders nowhere else", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    const reads = [...code.matchAll(/prisma\.orderItem\.\w+\(/g)];
    expect(reads).toHaveLength(1);
    const start = code.indexOf("export async function loadUnitsSold(");
    const body = code.slice(start, code.indexOf("\nexport ", start + 1));
    expect(body).toContain("prisma.orderItem.groupBy(");
    expect(body).toContain("...SALE_ORDER_WHERE");
    expect(body).toContain("storeId: args.storeId");
    expect(code).not.toMatch(/prisma\.order\./);
  });

  it("raises a listing as missing only through the marker check", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    const start = code.indexOf("export async function buildSupplierPriceUpdates(");
    const build = code.slice(start, code.indexOf("\nexport ", start + 1));
    expect(build).toContain("tagMatchesMarkers(listing.supplierTag, markers)");
    // A full catalogue with no marker is refused before anything is read.
    const refusal = build.lastIndexOf("fullCatalogue && markers.length === 0");
    expect(refusal).toBeGreaterThan(-1);
    expect(refusal).toBeLessThan(build.indexOf("loadStoreCatalogue("));
    // The markers known for a supplier are used only when none was typed.
    expect(build).toContain(
      "if (markers.length === 0) markers = knownMarkersForSupplier(supplier.code);",
    );
    // And the hold on another supplier's listing applies in both modes.
    expect(build).toContain("supplierMarkers: markers,");
  });

  it("stores every store's draft from one upload under one transaction", () => {
    const code = stripComments(read(`${SERVICE_DIR}/service.ts`));
    const start = code.indexOf("export async function buildSupplierPriceUpdates(");
    const build = code.slice(start, code.indexOf("\nexport ", start + 1));
    expect(build.match(/\$transaction\(/g)).toHaveLength(1);
    expect(build).not.toMatch(/prisma\.supplierPriceUpdate(Item)?\.create/);
  });

  it("writes supplier text into the export as plain text and records who took it", () => {
    const route = stripComments(read(`${EXPORT_DIR}/[id]/route.ts`));
    for (const column of ["r.sku", "r.matchedSku", "r.productName"]) {
      expect(route, column).toContain(`plainText(${column})`);
    }
    expect(route).toContain("/^[=+\\-@\\t\\r]/");
    expect(route).toContain('action: "pricing.supplier_update_exported"');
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
      // The flag is checked before anything is read or written.
      expect(body.indexOf("requireFeature("), name).toBeLessThan(body.indexOf("prisma."));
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
    expect(page).toContain(
      "Approving does not change a price in the store, and adds or archives nothing.",
    );
    expect(read(`${UI_DIR}/actions.ts`)).toContain(
      "No price has been changed in the store and no listing has been added or archived.",
    );
  });
});
