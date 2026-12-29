/**
 * A supplier's SKU recognised under another way of writing it (2026-12-28).
 *
 * The first live update created 304 products the stores already listed:
 * "3M 1527-0" on the sheet against "A3M 1527-0" in the store, and SKUs that
 * differ by a space or a dash. These tests hold the rule that found nothing
 * then and must find the listing now.
 */
import { describe, expect, it, vi } from "vitest";

import { looseSkuKey, STORE_SKU_PREFIXES, storeSkuForms } from "@/lib/sku-match";

import { twinsOf, type TwinIndex } from "./sku-twins";
import { proposeItems, type CatalogueMatch } from "./supplier-price-update/cost-plus";
import type { SheetRow } from "./supplier-price-update/price-sheet";

vi.mock("@/server/db/client", () => ({ prisma: {} }));
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));

describe("the forms a store may hold a sheet's SKU under", () => {
  it("ignores case, spaces and punctuation", () => {
    expect(looseSkuKey(" DYND 11554 ")).toBe("dynd11554");
    expect(looseSkuKey("WA-777-PM2WAS")).toBe(looseSkuKey("WA 777-PM2WAS"));
    expect(looseSkuKey("BCS CRY-AC-B-700")).toBe(looseSkuKey("BCS CRY-AC-B700"));
    expect(looseSkuKey(null)).toBe("");
    expect(looseSkuKey(" - / ")).toBe("");
  });

  it("adds the store's prefix for 3M, and for nothing else", () => {
    expect([...STORE_SKU_PREFIXES]).toEqual([{ sheet: "3m", store: "a3m" }]);
    expect(storeSkuForms("3M 1527-0")).toEqual(["3m15270", "a3m15270"]);
    expect(storeSkuForms("3m-1100")).toEqual(["3m1100", "a3m1100"]);
    expect(storeSkuForms("DYND 11554")).toEqual(["dynd11554"]);
    // The prefix alone is not a product, and a store SKU is not prefixed again.
    expect(storeSkuForms("3M")).toEqual(["3m"]);
    expect(storeSkuForms("A3M 1527-0")).toEqual(["a3m15270"]);
    expect(storeSkuForms("")).toEqual([]);
    expect(storeSkuForms(" -- ")).toEqual([]);
  });
});

describe("matching a sheet line to a listing", () => {
  const listing = (sku: string, id = sku): CatalogueMatch => ({
    productId: `p-${id}`,
    productVariantId: `v-${id}`,
    sku,
    productName: `Listing ${sku}`,
    regularPrice: 20,
    salePrice: null,
    supplierTag: "BBM01",
    imageCount: 1,
    stockLevel: 3,
  });
  const index = (listings: CatalogueMatch[]) => {
    const exact = new Map<string, CatalogueMatch[]>();
    const loose = new Map<string, CatalogueMatch[]>();
    for (const row of listings) {
      exact.set(row.sku.trim().toLowerCase(), [
        ...(exact.get(row.sku.trim().toLowerCase()) ?? []),
        row,
      ]);
      loose.set(looseSkuKey(row.sku), [...(loose.get(looseSkuKey(row.sku)) ?? []), row]);
    }
    return { exact, loose };
  };
  const row = (sku: string, line: number): SheetRow => ({
    line,
    sku,
    productName: `Sheet ${sku}`,
    cost: 10,
    costText: null,
    heavyFee: null,
    heavyFeeText: null,
    manufacturer: null,
    category: null,
    upc: null,
    details: () => [],
  });
  const settings = {
    multiplier: 1.6,
    rounding: "cent" as const,
    reviewThresholdPct: 20,
    fullCatalogue: true,
    supplierMarkers: ["bbm"],
  };

  it("finds the A3M listing for a 3M line, and a listing that differs by a space or a dash", async () => {
    const { matchRows } = await import("./supplier-price-update/service");
    const { exact, loose } = index([
      listing("A3M 1527-0"),
      listing("DYND11554"),
      listing("WA-777-PM2WAS"),
      listing("EXACT-1"),
    ]);
    const matched = matchRows(
      [
        row("3M 1527-0", 2),
        row("DYND 11554", 3),
        row("WA 777-PM2WAS", 4),
        row("exact-1", 5),
        row("NEW-9", 6),
      ],
      exact,
      new Map(),
      loose,
    );
    expect(matched.map((line) => [line.matches.map((m) => m.sku), line.similarSku])).toEqual([
      [["A3M 1527-0"], true],
      [["DYND11554"], true],
      [["WA-777-PM2WAS"], true],
      [["EXACT-1"], false],
      [[], false],
    ]);
    // A price for the store's listing, under the store's SKU, held for a
    // person to confirm; never a new product.
    const items = proposeItems(matched, settings);
    expect(
      items.slice(0, 3).map((item) => [item.kind, item.status, item.reason, item.matchedSku]),
    ).toEqual([
      ["price_update", "needs_review", "similar_sku", "A3M 1527-0"],
      ["price_update", "needs_review", "similar_sku", "DYND11554"],
      ["price_update", "needs_review", "similar_sku", "WA-777-PM2WAS"],
    ]);
    expect(items[3]).toMatchObject({ kind: "price_update", matchedSku: "EXACT-1" });
    expect(items[3]!.reason).not.toBe("similar_sku");
    expect(items[4]).toMatchObject({ kind: "new_product", reason: "new_on_supplier_list" });
  });

  it("prefers the very SKU, and blocks a line two listings could be", async () => {
    const { matchRows } = await import("./supplier-price-update/service");
    // The store has both "3M 100" and "A3M 100": the sheet's own SKU wins.
    let { exact, loose } = index([listing("3M 100"), listing("A3M 100")]);
    let matched = matchRows([row("3M 100", 2)], exact, new Map(), loose);
    expect(matched[0]!.matches.map((m) => m.sku)).toEqual(["3M 100"]);
    expect(matched[0]!.similarSku).toBe(false);
    // Only similar ones, and two of them: not guessed between.
    ({ exact, loose } = index([listing("AB-100"), listing("AB100")]));
    matched = matchRows([row("AB 100", 2)], exact, new Map(), loose);
    expect(matched[0]!.matches).toHaveLength(2);
    expect(proposeItems(matched, settings)[0]).toMatchObject({
      status: "blocked",
      reason: "ambiguous_sku",
    });
    // Without the loose catalogue nothing changes for a caller that has none.
    expect(matchRows([row("3M 1527-0", 2)], new Map())[0]!.matches).toEqual([]);
  });
});

describe("a listing the store already has under another form", () => {
  const twin = (productId: string, sku: string) => ({ productId, sku, name: `Listing ${sku}` });
  const index: TwinIndex = new Map([
    ["a3m15270", [twin("900", "A3M 1527-0")]],
    ["3m15270", [twin("501", "3M 1527-0")]],
    ["dynd11554", [twin("901", "DYND11554"), twin("502", "DYND 11554")]],
  ]);

  it("is found for a sheet SKU, leaving out the product asked about", () => {
    expect(twinsOf(index, "3M 1527-0").map((row) => row.productId)).toEqual(["501", "900"]);
    // The draft created under the sheet's SKU is not its own twin.
    expect(twinsOf(index, "3M 1527-0", "501").map((row) => row.productId)).toEqual(["900"]);
    expect(twinsOf(index, "DYND 11554", "502").map((row) => row.productId)).toEqual(["901"]);
    expect(twinsOf(index, "NEW-9")).toEqual([]);
    expect(twinsOf(index, null)).toEqual([]);
  });
});
