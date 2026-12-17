/**
 * Supplier price update: the arithmetic, the sheet reader, the review rules,
 * and the source-level guarantees that this stage cannot reach a store.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { createRequire } from "node:module";
import { join } from "node:path";

import ExcelJS from "exceljs";
import { describe, expect, it } from "vitest";

import {
  changePct,
  costPlusPrice,
  CostPlusInputError,
  landedCost,
  listingNeedsImages,
  listingsMissingFromSheet,
  parseSupplierMarkers,
  tagMatchesMarkers,
  parseMultiplier,
  parseReviewThreshold,
  parseRoundingMode,
  proposeItems,
  summariseProposal,
  type CatalogueMatch,
  type MatchedRow,
} from "./cost-plus";
import { loadSheetGrid, streamWorkbook, withSheetSlot } from "./load-sheet";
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

  /**
   * The same workbook with its parts in the order Excel writes them: the part
   * naming the worksheets first. The library used to write the fixture puts
   * it last, which is the order the stream cannot read.
   */
  async function inExcelOrder(buffer: ArrayBuffer, namesLast = false): Promise<ArrayBuffer> {
    type Zip = {
      files: Record<string, { dir: boolean; async(type: "uint8array"): Promise<Uint8Array> }>;
      file(name: string, data: Uint8Array): void;
      generateAsync(options: { type: "uint8array" }): Promise<Uint8Array>;
    };
    const JSZip = createRequire(createRequire(import.meta.url).resolve("exceljs"))("jszip") as {
      new (): Zip;
      loadAsync(data: ArrayBuffer): Promise<Zip>;
    };
    const source = await JSZip.loadAsync(buffer);
    const names = Object.keys(source.files).filter((name) => !source.files[name]!.dir);
    const rank = (name: string) =>
      name === "xl/_rels/workbook.xml.rels"
        ? 0
        : name === "xl/workbook.xml"
          ? 1
          : name === "xl/sharedStrings.xml"
            ? 2
            : name.startsWith("xl/worksheets/")
              ? 4
              : 3;
    const target = new JSZip();
    // namesLast puts the two parts that name the worksheets after everything
    // else: the order the stream cannot read, fixed so the test does not
    // depend on how the fixture's writer happened to order them.
    const order = (name: string) => (namesLast && rank(name) <= 1 ? 9 : rank(name));
    for (const name of [...names].sort((a, b) => order(a) - order(b) || a.localeCompare(b))) {
      target.file(name, await source.files[name]!.async("uint8array"));
    }
    const out = await target.generateAsync({ type: "uint8array" });
    return out.slice().buffer as ArrayBuffer;
  }

  async function priceWorkbook(): Promise<ArrayBuffer> {
    const workbook = new ExcelJS.Workbook();
    const hidden = workbook.addWorksheet("Hidden first");
    hidden.state = "hidden";
    hidden.addRow(["SKU", "Cost"]);
    hidden.addRow(["WRONG", 1]);
    const sheet = workbook.addWorksheet("Catalog");
    sheet.addRow(["DISCLAIMER"]);
    sheet.addRow(["ITEMNO", "ITEM", "Price"]);
    sheet.addRow([]);
    sheet.addRow(["AB 100", "EA/1 RESUSCITATOR", "165.77"]);
    sheet.addRow([20045, "BX/30 SPONGE", 21.67]);
    const buffer = await workbook.xlsx.writeBuffer();
    return new Uint8Array(buffer as ArrayBuffer).slice().buffer as ArrayBuffer;
  }

  it("streams a workbook laid out as Excel writes it, skipping a hidden first sheet", async () => {
    const bytes = await inExcelOrder(await priceWorkbook());
    const streamed = await streamWorkbook(bytes, null);
    expect(streamed, "the streaming path must take this workbook").not.toBeNull();
    const read = readPriceSheet(streamed!);
    expect(read.headerLine).toBe(2);
    expect(read.rows).toMatchObject([
      { line: 4, sku: "AB 100", productName: "EA/1 RESUSCITATOR", cost: 165.77, costText: null },
      { line: 5, sku: "20045", productName: "BX/30 SPONGE", cost: 21.67, costText: null },
    ]);
    // By name, in any case, including the hidden one when asked for outright.
    const named = await streamWorkbook(bytes, "hidden first");
    expect(readPriceSheet(named!).rows[0]).toMatchObject({ sku: "WRONG", cost: 1 });
    await expect(streamWorkbook(bytes, "missing")).rejects.toThrow(/"Hidden first", "Catalog"/);
    // The whole pipeline gives the same answer as the stream alone.
    expect(await loadSheetGrid({ fileName: "list.xlsx", bytes })).toEqual(streamed);
  });

  it("falls back to reading whole when the stream cannot name the sheets, with the same result", async () => {
    const original = await priceWorkbook();
    const bytes = await inExcelOrder(original, true);
    expect(await streamWorkbook(bytes, null)).toBeNull();
    const grid = await loadSheetGrid({ fileName: "list.xlsx", bytes });
    expect(readPriceSheet(grid).rows.map((line) => line.sku)).toEqual(["AB 100", "20045"]);
    expect(grid).toEqual(await streamWorkbook(await inExcelOrder(original), null));
    // Whatever order the fixture's own writer chose, the answer is the same.
    expect(await loadSheetGrid({ fileName: "list.xlsx", bytes: original })).toEqual(grid);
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

  it("writes only its own two tables, and the audit log through writeAudit", () => {
    const WRITE =
      /\.(create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\s*\(/;
    const own = new Set(["supplierPriceUpdate", "supplierPriceUpdateItem"]);
    let seen = 0;
    for (const file of files) {
      const code = stripComments(read(file));
      // Any object's model write, whatever the Prisma handle is called.
      for (const match of code.matchAll(
        /\b\w+\.(\w+)\.(?:create|createMany|createManyAndReturn|update|updateMany|upsert|delete|deleteMany)\s*\(/g,
      )) {
        seen += 1;
        expect(own.has(match[1] ?? ""), `${file} writes ${match[1]}`).toBe(true);
      }
      // Only the service holds database writes at all.
      if (file !== `${SERVICE_DIR}/service.ts`) {
        expect(WRITE.test(code), `${file} writes to the database`).toBe(false);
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
    expect(build.indexOf("fullCatalogue && markers.length === 0")).toBeGreaterThan(-1);
    expect(build.indexOf("fullCatalogue && markers.length === 0")).toBeLessThan(
      build.indexOf("loadStoreCatalogue("),
    );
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
