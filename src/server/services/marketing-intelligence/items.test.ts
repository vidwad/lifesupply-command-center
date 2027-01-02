import { describe, expect, it } from "vitest";

import { parseAdReport } from "./ad-report";
import { matchItem } from "./items";

describe("parsing a product-item report", () => {
  const header =
    "Day,Campaign ID,Campaign,Item ID,Currency code,Cost,Impr.,Clicks,Conversions,Conv. value";

  it("an Item ID column makes the item grain, with the item on each row", () => {
    const parsed = parseAdReport(
      [header, "2026-11-01,111,Shopping A,sku-1,CAD,4.00,60,6,1,50"].join("\n"),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.grain).toBe("item_daily");
    expect(parsed.rows[0]).toMatchObject({ itemId: "sku-1", spend: 4, conversions: 1 });
  });

  it("rejects a row with no item id and refuses the same item twice for a day", () => {
    const missing = parseAdReport(
      [header, "2026-11-01,111,Shopping A,,CAD,4.00,60,6,1,50"].join("\n"),
    );
    if (!missing.ok) throw new Error(missing.error);
    expect(missing.rejects[0]).toMatchObject({ reason: "No item id" });

    const twice = parseAdReport(
      [
        header,
        "2026-11-01,111,Shopping A,sku-1,CAD,4.00,60,6,1,50",
        "2026-11-01,111,Shopping A,sku-1,CAD,1.00,10,1,0,0",
      ].join("\n"),
    );
    expect(twice).toMatchObject({ ok: false, error: expect.stringMatching(/and item/) });
  });

  it("refuses items split by conversion action", () => {
    const parsed = parseAdReport(
      [
        "Day,Campaign ID,Campaign,Item ID,Conversion action,Conversions,Conv. value",
        "2026-11-01,111,Shopping A,sku-1,Purchase,1,50",
      ].join("\n"),
    );
    expect(parsed).toMatchObject({ ok: false, error: expect.stringMatching(/both product item/) });
  });

  it("a campaign report without Item ID is still campaign grain", () => {
    const parsed = parseAdReport(
      ["Day,Campaign ID,Campaign,Cost", "2026-11-01,111,Search,3.00"].join("\n"),
    );
    if (!parsed.ok) throw new Error(parsed.error);
    expect(parsed.grain).toBe("campaign_daily");
    expect(parsed.rows[0]!.itemId).toBeNull();
  });
});

describe("matchItem", () => {
  it("an item a person recorded as not a store product is dismissed, unless mapped", () => {
    expect(matchItem(undefined, [{ productId: "p1", method: "sku" }], true)).toEqual({
      kind: "dismissed",
    });
    expect(matchItem("p2", [], true)).toMatchObject({ kind: "matched", productId: "p2" });
  });

  it("a confirmed mapping wins over any rule", () => {
    expect(matchItem("p9", [{ productId: "p1", method: "sku" }])).toEqual({
      kind: "matched",
      method: "mapping",
      productId: "p9",
    });
  });

  it("one checked product matches; several are ambiguous; none is unmatched", () => {
    expect(matchItem(undefined, [{ productId: "p1", method: "sku" }])).toEqual({
      kind: "matched",
      method: "sku",
      productId: "p1",
    });
    expect(
      matchItem(undefined, [
        { productId: "p1", method: "sku" },
        { productId: "p1", method: "sku" },
      ]),
    ).toMatchObject({ kind: "matched", productId: "p1" });
    expect(
      matchItem(undefined, [
        { productId: "p1", method: "sku" },
        { productId: "p2", method: "sku" },
      ]),
    ).toEqual({ kind: "ambiguous", candidates: 2, productIds: ["p1", "p2"] });
    expect(matchItem(undefined, [])).toEqual({ kind: "unmatched" });
  });

  it("a live product outranks a retired twin with the same SKU; a retired match alone counts", () => {
    expect(
      matchItem(undefined, [
        { productId: "live", method: "sku", live: true },
        { productId: "retired", method: "sku", live: false },
      ]),
    ).toMatchObject({ kind: "matched", productId: "live" });
    expect(
      matchItem(undefined, [{ productId: "retired", method: "sku", live: false }]),
    ).toMatchObject({ kind: "matched", productId: "retired" });
  });

  it("a bare product id is only a suggestion; a checked variant matches; SKU outranks an id", () => {
    expect(matchItem(undefined, [{ productId: "p1", method: "product_id" }])).toEqual({
      kind: "suggested",
      method: "product_id",
      productId: "p1",
    });
    expect(matchItem(undefined, [{ productId: "p1", method: "variant_id" }])).toEqual({
      kind: "matched",
      method: "variant_id",
      productId: "p1",
    });
    expect(
      matchItem(undefined, [
        { productId: "p1", method: "sku" },
        { productId: "p2", method: "product_id" },
      ]),
    ).toMatchObject({ kind: "matched", productId: "p1" });
  });
});
