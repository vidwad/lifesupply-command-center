/**
 * Supplier product create (docs/46 §5.5): the rules, the store reader and
 * writer against a mocked fetch, the service against a mocked database and
 * store, and guards that read the source so the write path cannot widen
 * unnoticed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { descriptionHtmlOf, isSendableDraft, type NewProductDraft } from "@/lib/new-product-draft";
import {
  findStoreListingsBySku,
  readDraftListing,
} from "@/server/integrations/bigcommerce/new-listing-read";
import {
  buildProductCreateRequestPayload,
  createBigCommerceDraftProduct,
} from "@/server/integrations/bigcommerce/product-create-write";

import {
  attemptMayHaveLanded,
  buildDraft,
  chooseMarker,
  CREATE_ACCESS_REFUSED,
  CREATE_MAYBE_OURS,
  CREATE_BATCH_SIZES,
  CREATE_LANDED_REASON,
  CREATE_NOT_CONFIRMED_HIDDEN,
  CREATE_NOT_LANDED_REASON,
  CREATE_NOTE_LABELS,
  CREATE_TIME_BUDGET_MS,
  CREATE_UNKNOWN_REASON,
  isOurDraft,
  mayBeOurDraft,
  MAX_CREATE_BATCH,
  REQUIRED_CREATE_FLAGS,
  storedMarkers,
  chooseCategory,
  storeMessage,
  supplierCategoryOf,
  type CreateLine,
  type StoreCategory,
} from "./rules";

// ---------------------------------------------------------------- rules ----

const line: CreateLine = {
  sku: " ABC-1 ",
  productName: "  Folding Walker  ",
  proposedPrice: 160,
  costPrice: 100,
  heavyFee: null,
  upc: " 0123456789012 ",
  manufacturer: "  Acme   Mobility ",
};

describe("what a new product is created with", () => {
  it("carries the name, SKU, price, marker, cost, barcode and description, trimmed", () => {
    expect(buildDraft(line, "BBM01")).toEqual({
      ok: true,
      draft: {
        name: "Folding Walker",
        sku: "ABC-1",
        price: 160,
        binPickingNumber: "BBM01",
        costPrice: 100,
        upc: "0123456789012",
        descriptionLines: ["Folding Walker", "Manufacturer: Acme Mobility"],
        categoryId: null,
      },
    });
    expect(buildDraft({ ...line, categoryId: 2676 }, "BBM01")).toMatchObject({
      draft: { categoryId: 2676 },
    });
  });

  it("reads the supplier's category from the line's kept details", () => {
    expect(
      supplierCategoryOf([
        ["ITEMNO", "A-1"],
        [" Category ", "  Mobility "],
        ["CATEGORY", "Second"],
      ]),
    ).toBe("Mobility");
    expect(supplierCategoryOf([["CATEGORIES", "Gloves"]])).toBe("Gloves");
    for (const none of [
      null,
      undefined,
      "Mobility",
      {},
      [],
      [["CATEGORY", "  "]],
      [["ITEM", "x"]],
      [["CATEGORY", 5]],
      ["CATEGORY", "x"],
    ]) {
      expect(supplierCategoryOf(none)).toBeNull();
    }
  });

  it("files a product under the store's best match, and under Unassigned when nothing fits (2026-12-28)", () => {
    const cat = (
      sourceId: string,
      name: string,
      overrides: Partial<StoreCategory> = {},
    ): StoreCategory => ({
      sourceSystem: "bigcommerce",
      sourceId,
      name,
      isActive: true,
      parentCategoryId: null,
      ...overrides,
    });
    const store = [
      cat("2632", "Enteral Feeding"),
      cat("3166", "Enteral Feeding", { parentCategoryId: "p" }),
      cat("3690", "Mobility", { isActive: false }),
      cat("2676", "Mobility Aids"),
      cat("ls-mobility", "Mobility & Aids", { sourceSystem: "seed" }),
      cat("2634", "Bracing & Protection"),
      cat("3689", "Needles and Syringes", { isActive: false }),
      cat("3126", "Needles & Syringes"),
      cat("3693", "Ostomy Accessories", { isActive: false }),
      cat("3232", "Ostomy Accessories", { parentCategoryId: "p" }),
      cat("3691", "Ostomy", { isActive: false }),
      cat("2987", "Ostomy Supplies"),
      cat("3694", "Bath Safety", { isActive: false }),
      cat("2944", "Bath Safety Rails", { parentCategoryId: "p" }),
      cat("2755", "Veterinary & Pet Supplies"),
      cat("2976", "Incontinence Care"),
      cat("2999", "Incontinence Liners"),
      cat("3687", "Unassigned", { isActive: false }),
    ];
    const chosen = (name: string | null) => {
      const choice = chooseCategory(name, store);
      return choice && `${choice.id} ${choice.how}`;
    };
    // The same name: top-level before nested, and never one switched off.
    expect(chosen("Enteral Feeding")).toBe("2632 exact");
    expect(chosen("  enteral   FEEDING ")).toBe("2632 exact");
    expect(chosen("Needles and Syringes")).toBe("3126 exact");
    expect(chosen("Ostomy Accessories")).toBe("3232 exact");
    // The one active top-level category the name begins.
    expect(chosen("Mobility")).toBe("2676 close");
    expect(chosen("Bracing")).toBe("2634 close");
    expect(chosen("Ostomy")).toBe("2987 close");
    // Two could be meant, a nested one, a different name: Unassigned.
    expect(chosen("Incontinence")).toBe("3687 unassigned");
    expect(chosen("Bath Safety")).toBe("3687 unassigned");
    expect(chosen("Veterinary Supplies")).toBe("3687 unassigned");
    expect(chosen("Mob")).toBe("3687 unassigned");
    expect(chosen(null)).toBe("3687 unassigned");
    expect(chosen("Unassigned")).toBe("3687 unassigned");
    // The very name before one that only reads the same.
    expect(
      chooseCategory("Needles and Syringes", [
        cat("1175", "Needles & Syringes"),
        cat("1280", "Needles and Syringes"),
      ])?.id,
    ).toBe(1280);
    // The same whatever order the rows arrive in.
    expect(chooseCategory("Enteral Feeding", [...store].reverse())?.id).toBe(2632);
    // A store without the holding category: no category is sent.
    const bare = store.filter((row) => row.name !== "Unassigned");
    expect(chooseCategory("Bath Safety", bare)).toBeNull();
    expect(chooseCategory("Mobility", bare)?.id).toBe(2676);
    // Only the store's own numeric ids are ever sent.
    expect(
      chooseCategory("Gloves", [
        cat("ls-gloves", "Gloves", { sourceSystem: "seed" }),
        cat("abc", "Gloves"),
        cat("0", "Gloves"),
        cat("-4", "Gloves"),
        cat("1.5", "Gloves"),
      ]),
    ).toBeNull();
  });

  it("describes a product in the supplier's words only, without the maker when none is given", () => {
    expect(buildDraft({ ...line, manufacturer: null }, "BBM01")).toMatchObject({
      draft: { descriptionLines: ["Folding Walker"] },
    });
    expect(buildDraft({ ...line, manufacturer: "   " }, "BBM01")).toMatchObject({
      draft: { descriptionLines: ["Folding Walker"] },
    });
    // A maker too long for a line is left out, never cut.
    expect(buildDraft({ ...line, manufacturer: "M".repeat(600) }, "BBM01")).toMatchObject({
      draft: { descriptionLines: ["Folding Walker"] },
    });
  });

  it("writes the description as escaped paragraphs: no markup from a sheet reaches the store", () => {
    expect(descriptionHtmlOf(["Walker <b>4\" & 5'</b>", "Manufacturer: A&B"])).toBe(
      "<p>Walker &lt;b&gt;4&quot; &amp; 5&#39;&lt;/b&gt;</p><p>Manufacturer: A&amp;B</p>",
    );
    expect(descriptionHtmlOf(["<script>alert(1)</script>"])).not.toContain("<script");
  });

  it("adds the heavy-item fee to the cost, as the price was built", () => {
    expect(buildDraft({ ...line, heavyFee: 12.5 }, "BBM01")).toMatchObject({
      draft: { costPrice: 112.5 },
    });
    expect(buildDraft({ ...line, heavyFee: -3 }, "BBM01")).toMatchObject({
      draft: { costPrice: 100 },
    });
  });

  it("leaves out a cost the sheet did not give and a barcode that does not fit", () => {
    expect(buildDraft({ ...line, costPrice: null }, "BBM01")).toMatchObject({
      draft: { costPrice: null },
    });
    expect(buildDraft({ ...line, upc: null }, "BBM01")).toMatchObject({ draft: { upc: null } });
    expect(buildDraft({ ...line, upc: "9".repeat(33) }, "BBM01")).toMatchObject({
      draft: { upc: null },
    });
    expect(buildDraft({ ...line, upc: "9".repeat(32) }, "BBM01")).toMatchObject({
      draft: { upc: "9".repeat(32) },
    });
  });

  it("refuses a line it cannot create faithfully, and shortens nothing", () => {
    const refused = (overrides: Partial<CreateLine>, marker: string | null = "BBM01") =>
      buildDraft({ ...line, ...overrides }, marker);
    expect(refused({ sku: "  " })).toEqual({ ok: false, reason: "no_sku" });
    expect(refused({ sku: "S".repeat(256) })).toEqual({ ok: false, reason: "sku_too_long" });
    expect(refused({ productName: null })).toEqual({ ok: false, reason: "no_name" });
    expect(refused({ productName: "   " })).toEqual({ ok: false, reason: "no_name" });
    expect(refused({ productName: "N".repeat(251) })).toEqual({
      ok: false,
      reason: "name_too_long",
    });
    expect(refused({ productName: "N".repeat(250) })).toMatchObject({ ok: true });
    expect(refused({ proposedPrice: null })).toEqual({ ok: false, reason: "no_price" });
    expect(refused({ proposedPrice: 0 })).toEqual({ ok: false, reason: "no_price" });
    expect(refused({ proposedPrice: -5 })).toEqual({ ok: false, reason: "no_price" });
    expect(refused({ proposedPrice: Number.NaN })).toEqual({ ok: false, reason: "no_price" });
    expect(refused({ proposedPrice: 1_000_001 })).toEqual({
      ok: false,
      reason: "price_out_of_range",
    });
    expect(refused({}, null)).toEqual({ ok: false, reason: "no_marker" });
    expect(refused({}, "  ")).toEqual({ ok: false, reason: "no_marker" });
    // Every reason a line can be refused for has words on the page.
    for (const reason of [
      "no_sku",
      "sku_too_long",
      "no_name",
      "name_too_long",
      "no_price",
      "price_out_of_range",
      "no_marker",
      "not_sendable",
      "sku_already_in_store",
      "read_failed",
      "store_rejected",
      "store_busy",
      CREATE_UNKNOWN_REASON,
      CREATE_NOT_LANDED_REASON,
      CREATE_LANDED_REASON,
      CREATE_NOT_CONFIRMED_HIDDEN,
      CREATE_MAYBE_OURS,
      CREATE_ACCESS_REFUSED,
    ]) {
      expect(CREATE_NOTE_LABELS[reason], reason).toBeTruthy();
    }
  });

  it("rounds the price to the cent", () => {
    expect(buildDraft({ ...line, proposedPrice: 15.999 }, "BBM01")).toMatchObject({
      draft: { price: 16 },
    });
  });
});

describe("whether a product in the store is the one an attempt asked for", () => {
  const asked = { sku: "ABC-1", name: "Folding Walker", binPickingNumber: "BBM01" };
  const ours = {
    sku: "abc-1",
    name: "folding walker ",
    isVisible: false,
    availability: "disabled",
    binPickingNumber: "bbm01",
  };

  it("takes the same SKU, name and marker, hidden and not purchasable", () => {
    expect(isOurDraft(ours, asked)).toBe(true);
  });

  it("reads a name as a person does, and knows a draft that differs only in its name", () => {
    expect(isOurDraft({ ...ours, name: "Folding   Walker" }, asked)).toBe(true);
    const renamed = { ...ours, name: "Walker, folding" };
    expect(isOurDraft(renamed, asked)).toBe(false);
    expect(mayBeOurDraft(renamed, asked)).toBe(true);
    for (const other of [
      { ...renamed, sku: "ABC-10" },
      { ...renamed, binPickingNumber: "MCK" },
      { ...renamed, isVisible: true },
      { ...renamed, availability: "available" },
    ]) {
      expect(mayBeOurDraft(other, asked), JSON.stringify(other)).toBe(false);
    }
  });

  it("lets only an attempt that could have reached the store claim a product", () => {
    expect(attemptMayHaveLanded({ status: "queued", reason: null })).toBe(true);
    expect(attemptMayHaveLanded({ status: "queued", reason: CREATE_UNKNOWN_REASON })).toBe(true);
    expect(attemptMayHaveLanded({ status: "failed", reason: CREATE_NOT_LANDED_REASON })).toBe(true);
    for (const reason of ["store_busy", "store_rejected", "sku_already_in_store", null]) {
      expect(attemptMayHaveLanded({ status: "failed", reason }), String(reason)).toBe(false);
    }
    expect(attemptMayHaveLanded({ status: "sent", reason: null })).toBe(false);
  });

  it("takes nothing else for ours", () => {
    for (const other of [
      { ...ours, sku: "ABC-10" },
      { ...ours, sku: null },
      { ...ours, name: "Folding Walker, blue" },
      { ...ours, name: null },
      { ...ours, binPickingNumber: "MCK" },
      { ...ours, binPickingNumber: null },
      { ...ours, isVisible: true },
      { ...ours, isVisible: null },
      { ...ours, availability: "available" },
      { ...ours, availability: null },
    ]) {
      expect(isOurDraft(other, asked), JSON.stringify(other)).toBe(false);
    }
  });
});

describe("the supplier marker a new product is given", () => {
  it("is the store's commonest plain way of writing the supplier", () => {
    expect(
      chooseMarker(
        ["bbm", "bb"],
        [
          { tag: "BBM01", count: 900 },
          { tag: "BBM01-No Image", count: 2000 },
          { tag: "BBM01 no image", count: 3000 },
          { tag: "BB", count: 30 },
          { tag: "MCK", count: 5000 },
          { tag: "BBraun", count: 4000 },
          { tag: null, count: 9000 },
        ],
      ),
    ).toBe("BBM01");
  });

  it("is the update's first marker, in capitals, when the store has none plain", () => {
    expect(chooseMarker(["bbm", "bb"], [{ tag: "BBM01-No Image", count: 10 }])).toBe("BBM");
    expect(chooseMarker(["bbm"], [])).toBe("BBM");
    // A longer number is another supplier's marker, however common.
    expect(chooseMarker(["bbm01"], [{ tag: "BBM011", count: 99 }])).toBe("BBM01");
  });

  it("breaks a tie the same way every time, and is nothing without a marker", () => {
    const tags = [
      { tag: "BBM02", count: 5 },
      { tag: "BBM01", count: 5 },
    ];
    expect(chooseMarker(["bbm"], tags)).toBe("BBM01");
    expect(chooseMarker(["bbm"], [...tags].reverse())).toBe("BBM01");
    expect(chooseMarker([], tags)).toBeNull();
  });

  it("reads the markers an update stores", () => {
    expect(storedMarkers("bbm, bb,  Best Buy ")).toEqual(["bbm", "bb", "best buy"]);
    expect(storedMarkers(null)).toEqual([]);
    expect(storedMarkers(" , ")).toEqual([]);
  });

  it("offers batches of up to five hundred and needs its own flag", () => {
    expect([...CREATE_BATCH_SIZES]).toEqual([10, 50, 200, 500]);
    expect(MAX_CREATE_BATCH).toBe(500);
    expect(CREATE_TIME_BUDGET_MS).toBe(12 * 60_000);
    expect([...REQUIRED_CREATE_FLAGS]).toEqual([
      "pricing.intelligence",
      "pricing.supplier_product_create",
      "external.writebacks",
    ]);
    expect(REQUIRED_CREATE_FLAGS).not.toContain("pricing.supplier_price_writes");
    expect(REQUIRED_CREATE_FLAGS).not.toContain("pricing.supplier_listing_archive");
  });

  it("puts what the store said into a short plain line", () => {
    expect(
      storeMessage({
        status: 409,
        title: "The product name is a duplicate",
        errors: { name: "The product name\u0007 is a duplicate" },
      }),
    ).toBe("The product name is a duplicate name: The product name is a duplicate");
    expect(storeMessage(null)).toBe("");
    expect(storeMessage("no")).toBe("");
    expect(storeMessage({ title: "x".repeat(900) })).toHaveLength(300);
  });
});

// ------------------------------------------------------ reader / writer ----

const realFetch = globalThis.fetch;
const credentials = { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" };
type Call = { url: string; init?: RequestInit };

function installFetch(handler: (url: string, init?: RequestInit) => Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(input), init });
    return handler(String(input), init);
  }) as typeof fetch;
  return calls;
}
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });

afterEach(() => {
  globalThis.fetch = realFetch;
});

const draft: NewProductDraft = {
  name: "Folding Walker",
  sku: "ABC-1",
  price: 160,
  binPickingNumber: "BBM01",
  costPrice: 100,
  upc: "0123456789012",
  descriptionLines: ["Folding Walker", "Manufacturer: Acme <Mobility>"],
  categoryId: null,
};

describe("asking the store what it holds under a SKU", () => {
  it("asks by SKU, with a GET, and returns only rows under that SKU", async () => {
    const calls = installFetch(() =>
      jsonResponse({
        data: [
          { id: 7, product_id: 3, sku: "abc-1" },
          { id: 8, product_id: 4, sku: "ABC-10" },
        ],
      }),
    );
    expect(await findStoreListingsBySku({ credentials, sku: " ABC-1 " })).toEqual({
      ok: true,
      matches: [{ productId: "3", variantId: "7", sku: "abc-1" }],
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe(
      "https://api.bigcommerce.com/stores/abc123/v3/catalog/variants?sku=ABC-1&limit=50&include_fields=sku,product_id",
    );
    expect(calls[0]!.init?.method).toBe("GET");
    installFetch(() => jsonResponse({ data: [] }));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toEqual({
      ok: true,
      matches: [],
    });
  });

  it("escapes a SKU with characters a query cannot carry", async () => {
    const calls = installFetch(() => jsonResponse({ data: [] }));
    await findStoreListingsBySku({ credentials, sku: "A&B/1 #2" });
    expect(calls[0]!.url).toContain("?sku=A%26B%2F1%20%232&limit=");
  });

  it("gives no answer rather than half of one", async () => {
    const calls = installFetch(() => jsonResponse({ data: {} }));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() => jsonResponse({}));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    // A full page: there may be more the answer did not carry.
    installFetch(() =>
      jsonResponse({
        data: Array.from({ length: 50 }, (_, i) => ({ id: i + 1, product_id: 1, sku: "other" })),
      }),
    );
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    // The SKU is there, and the row does not say on which product.
    installFetch(() => jsonResponse({ data: [{ id: 7, sku: "ABC-1" }] }));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() => jsonResponse({ data: ["ABC-1"] }));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() => jsonResponse({}, 429));
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: 429,
    });
    installFetch(() => {
      throw new Error("timeout");
    });
    expect(await findStoreListingsBySku({ credentials, sku: "ABC-1" })).toMatchObject({
      ok: false,
      status: "network",
    });
    expect(calls).toHaveLength(1);
  });

  it("makes no request for an empty SKU", async () => {
    const calls = installFetch(() => jsonResponse({ data: [] }));
    expect(await findStoreListingsBySku({ credentials, sku: "  " })).toMatchObject({ ok: false });
    expect(calls).toHaveLength(0);
  });

  it("reads how one product stands, and only the product it asked for", async () => {
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          id: 3,
          sku: "ABC-1",
          name: "Folding Walker",
          is_visible: false,
          availability: "disabled",
          bin_picking_number: "BBM01",
        },
      }),
    );
    expect(await readDraftListing({ credentials, productId: "3" })).toEqual({
      ok: true,
      listing: {
        id: "3",
        sku: "ABC-1",
        name: "Folding Walker",
        isVisible: false,
        availability: "disabled",
        binPickingNumber: "BBM01",
      },
    });
    expect(calls[0]!.url).toBe(
      "https://api.bigcommerce.com/stores/abc123/v3/catalog/products/3?include_fields=sku,name,is_visible,availability,bin_picking_number",
    );
    expect(calls[0]!.init?.method).toBe("GET");
    expect(await readDraftListing({ credentials, productId: "4" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    expect(await readDraftListing({ credentials, productId: "3/variants/1" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    expect(calls).toHaveLength(2);
  });
});

describe("creating a product in the store", () => {
  it("sends a hidden, not purchasable product with the fixed fields, to the collection", async () => {
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          id: 501,
          sku: "ABC-1",
          name: "Folding Walker",
          is_visible: false,
          availability: "disabled",
        },
      }),
    );
    const outcome = await createBigCommerceDraftProduct({ credentials, draft });
    expect(outcome).toMatchObject({
      ok: true,
      created: {
        id: "501",
        sku: "ABC-1",
        name: "Folding Walker",
        isVisible: false,
        availability: "disabled",
      },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.bigcommerce.com/stores/abc123/v3/catalog/products");
    expect(calls[0]!.init?.method).toBe("POST");
    const body = {
      name: "Folding Walker",
      type: "physical",
      sku: "ABC-1",
      price: 160,
      weight: 0,
      is_visible: false,
      availability: "disabled",
      bin_picking_number: "BBM01",
      description: "<p>Folding Walker</p><p>Manufacturer: Acme &lt;Mobility&gt;</p>",
      cost_price: 100,
      upc: "0123456789012",
    };
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual(body);
    expect(buildProductCreateRequestPayload(draft)).toEqual({
      method: "POST",
      path: "/v3/catalog/products",
      body,
    });
  });

  it("leaves out the cost and the barcode when the sheet gave none", async () => {
    const calls = installFetch(() => jsonResponse({ data: { id: 1 } }));
    await createBigCommerceDraftProduct({
      credentials,
      draft: { ...draft, costPrice: null, upc: null },
    });
    expect(Object.keys(JSON.parse(String(calls[0]!.init?.body)) as object).sort()).toEqual(
      [
        "availability",
        "bin_picking_number",
        "description",
        "is_visible",
        "name",
        "price",
        "sku",
        "type",
        "weight",
      ].sort(),
    );
  });

  it("cannot be asked for a visible product, or handed a field to pass through", async () => {
    const calls = installFetch(() => jsonResponse({ data: { id: 1 } }));
    await createBigCommerceDraftProduct({
      credentials,
      draft: {
        ...draft,
        is_visible: true,
        isVisible: true,
        availability: "available",
        description: "<p>x</p>",
        categories: [1],
        images: [{ image_url: "https://example.com/x.png" }],
      } as never,
    });
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      name: "Folding Walker",
      type: "physical",
      sku: "ABC-1",
      price: 160,
      weight: 0,
      is_visible: false,
      availability: "disabled",
      bin_picking_number: "BBM01",
      description: "<p>Folding Walker</p><p>Manufacturer: Acme &lt;Mobility&gt;</p>",
      cost_price: 100,
      upc: "0123456789012",
    });
  });

  it("sends the one category it was given, by the store's id, and no other", async () => {
    const calls = installFetch(() => jsonResponse({ data: { id: 1 } }));
    await createBigCommerceDraftProduct({
      credentials,
      draft: { ...draft, categoryId: 2676, categories: [1, 2] } as never,
    });
    expect((JSON.parse(String(calls[0]!.init?.body)) as Row).categories).toEqual([2676]);
  });

  it("refuses a draft that does not fit, without a request", async () => {
    const calls = installFetch(() => jsonResponse({}));
    for (const bad of [
      { name: "" },
      { name: " padded " },
      { name: "N".repeat(251) },
      { sku: "" },
      { sku: "S".repeat(256) },
      { price: 0 },
      { price: -1 },
      { price: Number.POSITIVE_INFINITY },
      { price: 1_000_001 },
      { price: "160" },
      { binPickingNumber: "" },
      { costPrice: -1 },
      { costPrice: Number.NaN },
      { upc: "" },
      { upc: "9".repeat(33) },
      { descriptionLines: [] },
      { descriptionLines: undefined },
      { descriptionLines: "Folding Walker" },
      { descriptionLines: [""] },
      { descriptionLines: [" padded "] },
      { descriptionLines: ["D".repeat(501)] },
      { descriptionLines: ["a", "b", "c", "d", "e"] },
      { descriptionLines: ["ok", 5] },
      { categoryId: 0 },
      { categoryId: -3 },
      { categoryId: 1.5 },
      { categoryId: "2676" },
      { categoryId: [2676] },
      { categoryId: undefined },
    ]) {
      const candidate = { ...draft, ...bad } as NewProductDraft;
      expect(isSendableDraft(candidate), JSON.stringify(bad)).toBe(false);
      expect(await createBigCommerceDraftProduct({ credentials, draft: candidate })).toMatchObject({
        ok: false,
        status: "shape",
      });
    }
    expect(calls).toHaveLength(0);
    expect(isSendableDraft(draft)).toBe(true);
    expect(isSendableDraft({ ...draft, costPrice: 0 })).toBe(true);
  });

  it("reports a refusal, a lost answer, and an answer that does not say what was created", async () => {
    installFetch(() => jsonResponse({ title: "duplicate" }, 409));
    expect(await createBigCommerceDraftProduct({ credentials, draft })).toMatchObject({
      ok: false,
      status: 409,
      response: { title: "duplicate" },
    });
    installFetch(() => {
      throw new Error("timeout");
    });
    expect(await createBigCommerceDraftProduct({ credentials, draft })).toMatchObject({
      ok: false,
      status: "network",
    });
    installFetch(() => jsonResponse({ data: {} }));
    expect(await createBigCommerceDraftProduct({ credentials, draft })).toMatchObject({
      ok: true,
      created: { id: null, sku: null, isVisible: null, availability: null },
    });
    installFetch(() => jsonResponse({ data: { id: "501", sku: 5 } }));
    expect(await createBigCommerceDraftProduct({ credentials, draft })).toMatchObject({
      ok: true,
      created: { id: null, sku: null },
    });
  });
});

// -------------------------------------------------------------- service ----

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  flagsOff: [] as string[],
  update: null as Row | null,
  lines: [] as Row[],
  logs: [] as Row[],
  events: [] as string[],
  audits: [] as Row[],
  approvals: [] as Row[],
  runs: [] as Row[],
  tags: [] as Row[],
  categories: [] as Row[],
  variants: [] as Row[],
  credentialsOk: true,
}));

vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (input: Row) => {
    db.audits.push(input);
  }),
}));
vi.mock("@/server/services/feature-flags", () => ({
  isFeatureOn: vi.fn(async (flag: string) => !db.flagsOff.includes(flag)),
  requireFeature: vi.fn(async (flag: string) => {
    if (db.flagsOff.includes(flag)) throw new Error(`${flag} is off`);
  }),
}));
vi.mock("@/server/integrations/bigcommerce/store-credentials", () => ({
  BC_BASE: "https://api.bigcommerce.com",
  resolveStoreCredentials: vi.fn(async () =>
    db.credentialsOk
      ? {
          ok: true,
          credentials: { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" },
        }
      : { ok: false, reason: "This store has no working BigCommerce connection." },
  ),
}));

/**
 * An in-memory database that evaluates the where, order and take it is
 * given. A mock that ignored them would pass whatever the service asked for,
 * and a dropped filter is exactly the regression these tests exist to catch.
 */
vi.mock("@/server/db/client", () => {
  const time = (value: unknown) => (value instanceof Date ? value.getTime() : null);
  const holds = (cond: unknown, value: unknown): boolean => {
    if (cond === undefined) return true;
    if (cond === null) return value == null;
    if (cond instanceof Date) return time(value) === cond.getTime();
    if (typeof cond === "object") {
      const c = cond as Row;
      if ("in" in c) return value != null && (c.in as unknown[]).includes(value);
      if ("lt" in c) return time(value) != null && time(value)! < time(c.lt)!;
      if ("not" in c) return c.not === null ? value != null : value !== c.not;
      throw new Error(`mock database: unsupported condition ${JSON.stringify(cond)}`);
    }
    return value === cond;
  };
  const matches = (row: Row, where: Row | undefined): boolean =>
    Object.entries(where ?? {}).every(([key, cond]) =>
      key === "OR"
        ? (cond as Row[]).some((branch) => matches(row, branch))
        : holds(cond, row[key] ?? null),
    );
  const ordered = (rows: Row[], orderBy: Row[] | undefined): Row[] =>
    [...rows].sort((x, y) => {
      for (const clause of orderBy ?? []) {
        const [field, how] = Object.entries(clause)[0]!;
        const spec = typeof how === "string" ? { sort: how, nulls: "last" } : (how as Row);
        const a = x[field] ?? null;
        const b = y[field] ?? null;
        if (a === null || b === null) {
          if (a === b) continue;
          return (a === null) === (spec.nulls === "first") ? -1 : 1;
        }
        const ra = a instanceof Date ? a.getTime() : (a as number | string);
        const rb = b instanceof Date ? b.getTime() : (b as number | string);
        if (ra === rb) continue;
        return (ra < rb ? -1 : 1) * (spec.sort === "desc" ? -1 : 1);
      }
      return 0;
    });
  const find = (rows: Row[], args: { where?: Row; orderBy?: Row[]; take?: number }) =>
    ordered(
      rows.filter((row) => matches(row, args.where)),
      args.orderBy,
    ).slice(0, args.take ?? rows.length);
  const table = (rows: () => Row[], label: string) => ({
    findMany: vi.fn(async (args: { where?: Row; orderBy?: Row[]; take?: number }) =>
      find(rows(), args),
    ),
    findFirst: vi.fn(
      async (args: { where?: Row; orderBy?: Row[] }) => find(rows(), args)[0] ?? null,
    ),
    update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
      const found = rows().find((row) => row.id === args.where.id);
      if (!found) throw new Error(`mock database: no ${label} ${args.where.id}`);
      Object.assign(found, args.data);
      const what = args.data.sendStatus ?? args.data.status ?? args.data.reason ?? "answered";
      db.events.push(`${label} ${args.where.id} ${String(what)}`);
      return found;
    }),
    updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
      const hit = rows().filter((row) => matches(row, args.where));
      for (const row of hit) Object.assign(row, args.data);
      return { count: hit.length };
    }),
    count: vi.fn(
      async (args: { where?: Row }) => rows().filter((row) => matches(row, args.where)).length,
    ),
  });
  // A transaction runs its callback against the same tables: the mock has
  // one connection, so what matters is that the calls inside are evaluated.
  const prisma: Record<string, unknown> = {
    supplierPriceUpdate: {
      findUnique: vi.fn(async () => db.update),
      updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
        if (!db.update || !matches(db.update, args.where)) return { count: 0 };
        Object.assign(db.update, args.data);
        return { count: 1 };
      }),
    },
    supplierPriceUpdateItem: {
      ...table(() => db.lines, "item"),
      groupBy: vi.fn(async (args: { where?: Row }) => {
        const counts = new Map<unknown, number>();
        for (const row of db.lines.filter((candidate) => matches(candidate, args.where))) {
          counts.set(row.sendStatus ?? null, (counts.get(row.sendStatus ?? null) ?? 0) + 1);
        }
        return [...counts].map(([sendStatus, n]) => ({ sendStatus, _count: { _all: n } }));
      }),
    },
    supplierPriceSendRun: table(() => db.runs, "run"),
    product: {
      groupBy: vi.fn(async (args: { where?: Row }) =>
        db.tags
          .filter((row) => matches(row, args.where))
          .map((row) => ({ supplierTag: row.supplierTag, _count: { _all: row.count } })),
      ),
    },
    category: table(() => db.categories, "category"),
    // The synced catalogue, as the twin check reads it: rows already scoped
    // to the store by the test that sets them.
    productVariant: { findMany: vi.fn(async () => db.variants) },
    approval: {
      ...table(() => db.approvals, "approval"),
      create: vi.fn(async (args: { data: Row }) => {
        const row: Row = { id: `approval${db.approvals.length + 1}`, ...args.data };
        db.approvals.push(row);
        return row;
      }),
    },
    supplierProductCreateLog: {
      ...table(() => db.logs, "log"),
      create: vi.fn(async (args: { data: Row }) => {
        const row: Row = {
          id: `log${db.logs.length + 1}`,
          reason: null,
          bigcommerceProductId: null,
          completedAt: null,
          createdAt: new Date(Date.now() + db.logs.length),
          ...args.data,
        };
        db.logs.push(row);
        db.events.push(`log created ${String(row.status)} ${String(row.sku)}`);
        return row;
      }),
    },
  };
  prisma.$transaction = vi.fn(async (run: (tx: unknown) => unknown) => run(prisma));
  return { prisma };
});

/** A new product a person marked "to add" in an approved update. */
const toAdd = (id: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  kind: "new_product",
  status: "ready",
  sendStatus: null,
  sendNote: null,
  sendTriedAt: null,
  sentAt: null,
  sku: id,
  productName: `Product ${id}`,
  proposedPrice: 16,
  costPrice: 10,
  heavyFee: null,
  upc: null,
  manufacturer: null,
  ...overrides,
});

let seeded = 0;
/** An attempt as the service leaves it. */
const attempt = (id: string, itemId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  supplierPriceUpdateItemId: itemId,
  storeId: "store1",
  sku: itemId,
  name: `Product ${itemId}`,
  binPickingNumber: "BBM01",
  price: 16,
  bigcommerceProductId: null,
  status: "queued",
  reason: null,
  completedAt: null,
  createdAt: new Date(2026, 0, 1, 0, 0, (seeded += 1)),
  ...overrides,
});

const approvedUpdate = (): Row => ({
  id: "u1",
  storeId: "store1",
  status: "approved",
  approvedAt: new Date(2026, 0, 1),
  sendLeaseUntil: null,
  supplierMarkers: "bbm, bb",
  fileName: "catalogue.xlsx",
  store: { name: "Test Store" },
});

const createApproval = (overrides: Row = {}): Row => ({
  id: "ap1",
  approvalType: "supplier_product_create",
  relatedEntityType: "SupplierPriceUpdate",
  relatedEntityId: "u1",
  status: "approved",
  requestedAt: new Date(2026, 0, 2),
  decidedAt: new Date(2026, 0, 3),
  ...overrides,
});

type StoreProduct = {
  id: number;
  sku: string;
  name: string;
  is_visible: boolean;
  availability: string;
  bin_picking_number: string;
};
const inStore = (id: number, sku: string, overrides: Partial<StoreProduct> = {}): StoreProduct => ({
  id,
  sku,
  name: `Product ${sku}`,
  is_visible: true,
  availability: "available",
  bin_picking_number: "BBM01",
  ...overrides,
});

type WriteOutcome = "ok" | "lost-answer" | "lost-request" | Response;
/**
 * A store that keeps its state: it answers a SKU search from what it holds,
 * rejects a duplicate SKU or name as BigCommerce does, and a product whose
 * answer is lost is created all the same.
 */
function liveStore(
  products: StoreProduct[],
  hooks: {
    onWrite?: (sku: string, call: number) => WriteOutcome;
    onFind?: (sku: string, call: number) => Response | undefined;
    onRead?: (productId: string) => Response | undefined;
    echo?: (created: StoreProduct) => unknown;
  } = {},
): Call[] {
  let writes = 0;
  let finds = 0;
  let nextId = 500;
  return installFetch((url, init) => {
    const path = url.split("/v3")[1] ?? "";
    db.events.push(`${init?.method} ${path.split("&")[0]}`);
    if (init?.method === "POST") {
      if (path !== "/catalog/products") return jsonResponse({}, 404);
      writes += 1;
      const body = JSON.parse(String(init.body)) as StoreProduct;
      const outcome = hooks.onWrite ? hooks.onWrite(body.sku, writes) : "ok";
      if (outcome instanceof Response) return outcome;
      if (outcome === "lost-request") throw new Error("connection refused");
      const lower = (value: string) => value.trim().toLowerCase();
      if (
        products.some((p) => lower(p.sku) === lower(body.sku) || lower(p.name) === lower(body.name))
      ) {
        return jsonResponse({ status: 409, title: "The product sku or name is a duplicate" }, 409);
      }
      const created = { ...body, id: (nextId += 1) };
      products.push(created);
      if (outcome === "lost-answer") throw new Error("The operation was aborted due to timeout");
      return jsonResponse({ data: hooks.echo ? hooks.echo(created) : created });
    }
    if (init?.method !== "GET") return jsonResponse({}, 405);
    const bySku = /^\/catalog\/variants\?sku=([^&]*)/.exec(path);
    if (bySku) {
      finds += 1;
      const sku = decodeURIComponent(bySku[1]!);
      const forced = hooks.onFind?.(sku, finds);
      if (forced) return forced;
      return jsonResponse({
        data: products
          .filter((p) => p.sku.toLowerCase() === sku.toLowerCase())
          .map((p) => ({ id: p.id + 10_000, product_id: p.id, sku: p.sku })),
      });
    }
    const byId = /^\/catalog\/products\/(\d+)\?/.exec(path);
    if (byId) {
      const forced = hooks.onRead?.(byId[1]!);
      if (forced) return forced;
      const found = products.find((p) => String(p.id) === byId[1]);
      return found ? jsonResponse({ data: found }) : jsonResponse({}, 404);
    }
    return jsonResponse({}, 404);
  });
}

const posts = (calls: Call[]) => calls.filter((call) => call.init?.method === "POST");
const nonGets = (calls: Call[]) => calls.filter((call) => call.init?.method !== "GET");
const batch = {
  updateId: "u1",
  actorUserId: "user1",
  actorPermissions: ["pricing.writeback_bigcommerce"],
  batchSize: 10,
};
const lineOf = (id: string) => db.lines.find((row) => row.id === id)!;

beforeEach(() => {
  db.flagsOff = [];
  db.update = approvedUpdate();
  db.lines = [];
  db.logs = [];
  db.events = [];
  db.audits = [];
  db.approvals = [createApproval()];
  db.runs = [];
  db.categories = [];
  db.variants = [];
  db.tags = [
    { storeId: "store1", deletedAt: null, supplierTag: "BBM01", count: 40 },
    { storeId: "store1", deletedAt: null, supplierTag: "BBM01-No Image", count: 90 },
    { storeId: "store1", deletedAt: null, supplierTag: "MCK", count: 500 },
    { storeId: "store2", deletedAt: null, supplierTag: "BBM", count: 900 },
    { storeId: "store1", deletedAt: new Date(), supplierTag: "BB", count: 900 },
  ];
  db.credentialsOk = true;
});

describe("creating a batch", () => {
  it("creates the products marked to add, hidden, recording each before the request", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [
      toAdd("A", { costPrice: 10, heavyFee: 2.5, upc: "0123456789012", manufacturer: "Acme" }),
      toAdd("B", { costPrice: null }),
      // Not part of it: a price line, a product still waiting for a decision, one ignored.
      toAdd("PRICE", { kind: "price_update" }),
      toAdd("OFF", { kind: "not_on_list" }),
      toAdd("WAIT", { status: "needs_review" }),
      toAdd("IGNORED", { status: "excluded" }),
      // Marked to add, in another update.
      toAdd("OTHER-UPDATE", { supplierPriceUpdateId: "u2" }),
    ];
    const products: StoreProduct[] = [inStore(1, "EXISTING")];
    const calls = liveStore(products);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toEqual({
      attempted: 2,
      created: 2,
      alreadyThere: 0,
      refused: 0,
      failed: 0,
      stopped: null,
      stopKind: null,
    });
    expect(posts(calls).map((call) => JSON.parse(String(call.init?.body)))).toEqual([
      {
        name: "Product A",
        type: "physical",
        sku: "A",
        price: 16,
        weight: 0,
        is_visible: false,
        availability: "disabled",
        bin_picking_number: "BBM01",
        description: "<p>Product A</p><p>Manufacturer: Acme</p>",
        cost_price: 12.5,
        upc: "0123456789012",
      },
      {
        name: "Product B",
        type: "physical",
        sku: "B",
        price: 16,
        weight: 0,
        is_visible: false,
        availability: "disabled",
        bin_picking_number: "BBM01",
        description: "<p>Product B</p>",
      },
    ]);
    // Every request that was not a read is a POST to the product collection.
    expect(
      nonGets(calls).map((call) => `${call.init?.method} ${call.url.split("/v3")[1]}`),
    ).toEqual(["POST /catalog/products", "POST /catalog/products"]);
    expect(products.map((p) => p.sku)).toEqual(["EXISTING", "A", "B"]);
    expect(products[0]).toEqual(inStore(1, "EXISTING"));
    expect(db.logs).toHaveLength(2);
    expect(db.logs[0]).toMatchObject({
      supplierPriceUpdateId: "u1",
      supplierPriceUpdateItemId: "A",
      storeId: "store1",
      sku: "A",
      name: "Product A",
      binPickingNumber: "BBM01",
      price: 16,
      status: "sent",
      reason: null,
      bigcommerceProductId: "501",
      responseStatus: "200",
      actorUserId: "user1",
      requestPayload: { method: "POST", path: "/v3/catalog/products" },
    });
    expect(lineOf("A")).toMatchObject({ sendStatus: "sent", sendNote: null });
    expect(lineOf("A").sentAt).toBeInstanceOf(Date);
    for (const id of ["PRICE", "OFF", "WAIT", "IGNORED", "OTHER-UPDATE"]) {
      expect(lineOf(id).sendStatus, id).toBeNull();
    }
    // For each line: the store is asked, the row is written, then the request goes out.
    expect(db.events.slice(0, 5)).toEqual([
      "GET /catalog/variants?sku=A",
      "log created queued A",
      "item A queued",
      "POST /catalog/products",
      "log log1 sent",
    ]);
    expect(db.update?.sendLeaseUntil).toBeNull();
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_product_create_batch",
      entityId: "u1",
      afterData: { created: 2 },
    });
  });

  it("creates nothing the store already lists under another way of writing the SKU (2026-12-28)", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.variants = [
      { sku: "A3M 1527-0", product: { sourceId: "900", name: "3M Transpore Tape" } },
      { sku: "DYND11554", product: { sourceId: "901", name: "Gauze" } },
      { sku: "SEED-1", product: { sourceId: "not-a-store-id", name: "Seed" } },
    ];
    db.lines = [toAdd("3M 1527-0"), toAdd("DYND 11554"), toAdd("NEW-9"), toAdd("SEED 1")];
    const calls = liveStore([]);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ created: 2, refused: 2 });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "NEW-9",
      "SEED 1",
    ]);
    expect(lineOf("3M 1527-0")).toMatchObject({
      sendStatus: "refused",
      sendNote: "similar_sku_in_store",
    });
    expect(lineOf("DYND 11554")).toMatchObject({ sendNote: "similar_sku_in_store" });
    expect(CREATE_NOTE_LABELS.similar_sku_in_store).toMatch(/written differently/);
  });

  it("gives each product the store's own way of writing the supplier, from this store only", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    db.tags = [
      { storeId: "store1", deletedAt: null, supplierTag: "BBM01-No Image", count: 90 },
      { storeId: "store2", deletedAt: null, supplierTag: "BBM07", count: 900 },
      { storeId: "store1", deletedAt: new Date(), supplierTag: "BB", count: 900 },
      { storeId: "store1", deletedAt: null, supplierTag: null, count: 5000 },
    ];
    const calls = liveStore([]);
    await createSupplierProductsBatch(batch);
    expect(JSON.parse(String(posts(calls)[0]!.init?.body))).toMatchObject({
      bin_picking_number: "BBM",
    });
  });

  it("creates nothing under a SKU the store already has, and leaves that listing alone", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    const existing = inStore(1, "a", { name: "Something else entirely" });
    const products = [existing];
    const calls = liveStore(products);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 2, created: 1, refused: 1, stopped: null });
    expect(posts(calls)).toHaveLength(1);
    expect(nonGets(calls)).toHaveLength(1);
    expect(products[0]).toEqual(inStore(1, "a", { name: "Something else entirely" }));
    expect(lineOf("A")).toMatchObject({ sendStatus: "refused", sendNote: "sku_already_in_store" });
    expect(db.logs.map((log) => log.sku)).toEqual(["B"]);
  });

  it("does not take a hidden draft for its own when no attempt of this line asked for it", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    // Exactly what this feature would create, made by someone else.
    const products = [inStore(1, "A", { is_visible: false, availability: "disabled" })];
    const calls = liveStore(products);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ created: 0, alreadyThere: 0, refused: 1 });
    expect(posts(calls)).toHaveLength(0);
    expect(lineOf("A")).toMatchObject({ sendStatus: "refused", sendNote: "sku_already_in_store" });
    expect(db.logs).toHaveLength(0);
  });

  it("does not take a draft for its own on the strength of another line's attempt", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    // Another line once asked for exactly this product; this line never did.
    db.logs = [attempt("log1", "Z", { sku: "A", name: "Product A", status: "failed" })];
    const products = [inStore(1, "A", { is_visible: false, availability: "disabled" })];
    const calls = liveStore(products);
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ alreadyThere: 0, refused: 1 });
    expect(posts(calls)).toHaveLength(0);
    expect(db.logs[0]).toMatchObject({ status: "failed", bigcommerceProductId: null });
  });

  it("tries failed lines again least recently tried first", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [
      toAdd("A", { sendStatus: "failed", sendTriedAt: new Date(2026, 0, 3) }),
      toAdd("B", { sendStatus: "failed", sendTriedAt: new Date(2026, 0, 1) }),
      toAdd("C", { sendStatus: "failed", sendTriedAt: new Date(2026, 0, 2) }),
    ];
    const calls = liveStore([]);
    await createSupplierProductsBatch({ ...batch, batchSize: 10 });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "B",
      "C",
      "A",
    ]);
  });

  it("refuses a line it cannot create faithfully without a request", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [
      toAdd("A", { productName: null }),
      toAdd("B", { proposedPrice: null }),
      toAdd("C", { productName: "N".repeat(251) }),
      toAdd("D"),
    ];
    const calls = liveStore([]);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 4, created: 1, refused: 3 });
    expect(posts(calls)).toHaveLength(1);
    expect(lineOf("A")).toMatchObject({ sendStatus: "refused", sendNote: "no_name" });
    expect(lineOf("B")).toMatchObject({ sendStatus: "refused", sendNote: "no_price" });
    expect(lineOf("C")).toMatchObject({ sendStatus: "refused", sendNote: "name_too_long" });
    expect(db.logs).toHaveLength(1);
  });

  it("files each product under the store category its sheet line names, from this store's own", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    const { getSupplierProductCategoryPlan } = await import("./create-read");
    const cat = (storeId: string, sourceId: string, name: string, overrides: Row = {}): Row => ({
      storeId,
      sourceSystem: "bigcommerce",
      sourceId,
      name,
      isActive: true,
      parentCategoryId: null,
      ...overrides,
    });
    db.categories = [
      cat("store1", "2676", "Mobility Aids"),
      cat("store1", "2637", "Gloves"),
      cat("store1", "3687", "Unassigned", { isActive: false }),
      // Another store's category of the same name is never used.
      cat("store2", "1193", "Mobility Aids"),
      cat("store2", "9001", "Veterinary Supplies"),
      cat("store1", "ls-gloves", "Gloves", { sourceSystem: "seed" }),
    ];
    db.lines = [
      toAdd("A", { sheetDetails: [["CATEGORY", "Mobility"]] }),
      toAdd("B", {
        sheetDetails: [
          ["ITEM", "x"],
          ["CATEGORY", "Gloves"],
        ],
      }),
      toAdd("C", { sheetDetails: [["CATEGORY", "Veterinary Supplies"]] }),
      toAdd("D", { sheetDetails: null }),
      // Not marked to add, or created already: no part of the plan.
      toAdd("E", { status: "needs_review", sheetDetails: [["CATEGORY", "Gloves"]] }),
      toAdd("S", { sendStatus: "sent", sheetDetails: [["CATEGORY", "Gloves"]] }),
    ];
    expect(await getSupplierProductCategoryPlan({ id: "u1", storeId: "store1" })).toEqual([
      {
        supplierCategory: null,
        products: 1,
        choice: { id: 3687, name: "Unassigned", how: "unassigned" },
      },
      {
        supplierCategory: "Gloves",
        products: 1,
        choice: { id: 2637, name: "Gloves", how: "exact" },
      },
      {
        supplierCategory: "Mobility",
        products: 1,
        choice: { id: 2676, name: "Mobility Aids", how: "close" },
      },
      {
        supplierCategory: "Veterinary Supplies",
        products: 1,
        choice: { id: 3687, name: "Unassigned", how: "unassigned" },
      },
    ]);
    const calls = liveStore([]);
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ created: 4 });
    const sent = Object.fromEntries(
      posts(calls).map((call) => {
        const body = JSON.parse(String(call.init?.body)) as Row;
        return [body.sku, body.categories];
      }),
    );
    expect(sent).toEqual({ A: [2676], B: [2637], C: [3687], D: [3687] });
    // What was asked for is on record before the request, the category included.
    expect(db.logs.map((log) => ((log.requestPayload as Row).body as Row).categories)).toEqual([
      [2676],
      [2637],
      [3687],
      [3687],
    ]);

    // The store refuses a category it no longer has: the line is tried
    // again, not left for a person, and the batch stops at the first.
    db.lines = ["G", "H"].map((sku) => toAdd(sku, { sheetDetails: [["CATEGORY", "Gloves"]] }));
    db.logs = [];
    const stale = liveStore([], {
      onWrite: () =>
        jsonResponse(
          {
            status: 422,
            title: "Invalid field(s): categories",
            errors: { categories: "not found" },
          },
          422,
        ),
    });
    const refusedCategory = await createSupplierProductsBatch(batch);
    expect(refusedCategory).toMatchObject({ created: 0, failed: 1, refused: 0, stopKind: "store" });
    expect(refusedCategory.stopped).toMatch(/refused the category/);
    expect(posts(stale)).toHaveLength(1);
    expect(lineOf("G")).toMatchObject({ sendStatus: "failed", sendNote: "category_refused" });
    expect(lineOf("H").sendStatus).toBeNull();

    // A store with no category that fits and no "Unassigned": none is sent.
    db.categories = [];
    db.lines = [toAdd("F", { sheetDetails: [["CATEGORY", "Mobility"]] })];
    const bare = liveStore([]);
    await createSupplierProductsBatch(batch);
    expect("categories" in (JSON.parse(String(posts(bare)[0]!.init?.body)) as Row)).toBe(false);
  });

  it("takes at most the batch size, untried lines by SKU, and never more than the maximum", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = Array.from({ length: 520 }, (_, i) => toAdd(`S${String(i).padStart(3, "0")}`));
    const calls = liveStore([]);
    expect(await createSupplierProductsBatch({ ...batch, batchSize: 10 })).toMatchObject({
      attempted: 10,
      created: 10,
    });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual(
      Array.from({ length: 10 }, (_, i) => `S00${i}`),
    );
    expect(await createSupplierProductsBatch({ ...batch, batchSize: 5000 })).toMatchObject({
      attempted: 500,
      created: 500,
    });
    // Ten lines are left for the next press.
    expect(db.lines.filter((line) => line.sendStatus == null)).toHaveLength(10);
    for (const bad of [0, -1, 2.5, Number.NaN]) {
      await expect(createSupplierProductsBatch({ ...batch, batchSize: bad })).rejects.toThrow(
        /how many/,
      );
    }
    expect(posts(calls)).toHaveLength(510);
  });

  it("stops taking lines when the time budget is spent", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B"), toAdd("C")];
    const calls = liveStore([]);
    let ticks = 0;
    const result = await createSupplierProductsBatch({
      ...batch,
      now: () => (ticks++ < 2 ? 0 : CREATE_TIME_BUDGET_MS + 1),
    });
    expect(result).toMatchObject({ attempted: 1, created: 1, stopKind: "time_limit" });
    expect(posts(calls)).toHaveLength(1);
    expect(db.update?.sendLeaseUntil).toBeNull();
  });
});

describe("what holds a batch back", () => {
  const refusal = async (reason: string, message: RegExp) => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    const calls = liveStore([]);
    await expect(createSupplierProductsBatch(batch)).rejects.toThrow(message);
    expect(calls).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(lineOf("A").sendStatus).toBeNull();
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_product_create_refused",
      afterData: { reason },
    });
  };

  it("the permission to write to the store", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    const calls = liveStore([]);
    await expect(
      createSupplierProductsBatch({
        ...batch,
        actorPermissions: ["pricing.approve_recommendations", "pricing.view"],
      }),
    ).rejects.toThrow(/permission to write to BigCommerce/);
    expect(calls).toHaveLength(0);
    expect(db.audits.at(-1)).toMatchObject({ afterData: { reason: "missing_permission" } });
  });

  it("each of the three flags, and neither of the other features' switches stands in", async () => {
    for (const flag of REQUIRED_CREATE_FLAGS) {
      db.flagsOff = [flag];
      await refusal("flags_off", /switched off/);
    }
    // With every other flag in the world on, its own being off is enough.
    db.flagsOff = ["pricing.supplier_product_create"];
    await refusal("flags_off", /pricing\.supplier_product_create/);
  });

  it("an update that is not approved, or is gone", async () => {
    db.update = { ...approvedUpdate(), status: "draft", approvedAt: null };
    await refusal("not_approved", /only for an approved update/);
    db.update = { ...approvedUpdate(), status: "cancelled" };
    await refusal("not_approved", /only for an approved update/);
    db.update = { ...approvedUpdate(), approvedAt: null };
    await refusal("not_approved", /only for an approved update/);
    db.update = null;
    await refusal("not_found", /no longer exists/);
  });

  it("an approval of its own: pending, rejected, another type's or another update's is none", async () => {
    for (const approvals of [
      [],
      [createApproval({ status: "pending" })],
      [createApproval({ status: "rejected" })],
      [createApproval({ approvalType: "supplier_price_send" })],
      [createApproval({ approvalType: "supplier_listing_archive" })],
      [createApproval({ relatedEntityId: "u2" })],
      [createApproval({ relatedEntityType: "Report" })],
    ]) {
      db.approvals = approvals;
      await refusal("no_create_approval", /has not been approved/);
    }
  });

  it("a background price run on the update", async () => {
    db.runs = [
      {
        id: "r1",
        supplierPriceUpdateId: "u1",
        status: "running",
        startedAt: new Date(),
        heartbeatAt: new Date(),
      },
    ];
    await refusal("run_going", /background price run/);
  });

  it("an update with no supplier marker: nothing is created unmarked", async () => {
    db.update = { ...approvedUpdate(), supplierMarkers: null };
    await refusal("no_marker", /no supplier marker/);
    db.update = { ...approvedUpdate(), supplierMarkers: " , " };
    await refusal("no_marker", /no supplier marker/);
  });

  it("a store with no working connection", async () => {
    db.credentialsOk = false;
    await refusal("no_store_connection", /no working BigCommerce connection/);
  });

  it("another batch that holds the update", async () => {
    db.update = { ...approvedUpdate(), sendLeaseUntil: new Date(Date.now() + 60_000) };
    await refusal("batch_running", /Another batch/);
    // A lease that has run out holds nothing.
    const { createSupplierProductsBatch } = await import("./create");
    db.update = { ...approvedUpdate(), sendLeaseUntil: new Date(Date.now() - 1000) };
    db.lines = [toAdd("A")];
    liveStore([]);
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ created: 1 });
  });
});

describe("stopping a batch that is running", () => {
  it("the kill switch stops it before the next product", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B"), toAdd("C")];
    const products: StoreProduct[] = [];
    const calls = liveStore(products, {
      onWrite: () => {
        db.flagsOff = ["external.writebacks"];
        return "ok";
      },
    });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 1, created: 1, stopKind: "store" });
    expect(result.stopped).toMatch(/switched off while this batch ran/);
    expect(posts(calls)).toHaveLength(1);
    expect(products.map((p) => p.sku)).toEqual(["A"]);
    expect(lineOf("B").sendStatus).toBeNull();
    expect(db.logs).toHaveLength(1);
  });

  it("a cancellation stops it before the next product", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    const calls = liveStore([], {
      onWrite: () => {
        db.update!.status = "cancelled";
        return "ok";
      },
    });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 1, created: 1, stopKind: "store" });
    expect(result.stopped).toMatch(/cancelled/);
    expect(posts(calls)).toHaveLength(1);
    expect(lineOf("B").sendStatus).toBeNull();
  });
});

describe("answers that are not clear", () => {
  it("a lost answer stops the batch, and the next press finds the product without creating another", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    const products: StoreProduct[] = [];
    const calls = liveStore(products, {
      onWrite: (_sku, call) => (call === 1 ? "lost-answer" : "ok"),
    });
    const first = await createSupplierProductsBatch(batch);
    expect(first).toMatchObject({ attempted: 1, created: 0, failed: 1, stopKind: "unclear" });
    expect(lineOf("A")).toMatchObject({ sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued", reason: CREATE_UNKNOWN_REASON });
    expect(lineOf("B").sendStatus).toBeNull();
    expect(products.map((p) => p.sku)).toEqual(["A"]);

    const second = await createSupplierProductsBatch(batch);
    expect(second).toMatchObject({ attempted: 2, created: 1, alreadyThere: 1, failed: 0 });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "A",
      "B",
    ]);
    expect(products.map((p) => p.sku)).toEqual(["A", "B"]);
    expect(db.logs[0]).toMatchObject({
      status: "sent",
      reason: CREATE_LANDED_REASON,
      bigcommerceProductId: "501",
    });
    expect(lineOf("A")).toMatchObject({ sendStatus: "sent", sendNote: null });
  });

  it("a request that never arrived is found not to have landed, and the product is created then", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    const products: StoreProduct[] = [];
    const calls = liveStore(products, {
      onWrite: (_sku, call) => (call === 1 ? "lost-request" : "ok"),
    });
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ stopKind: "unclear" });
    expect(products).toHaveLength(0);
    const second = await createSupplierProductsBatch(batch);
    expect(second).toMatchObject({ attempted: 1, created: 1, alreadyThere: 0 });
    expect(posts(calls)).toHaveLength(2);
    expect(db.logs.map((log) => [log.status, log.reason])).toEqual([
      ["failed", CREATE_NOT_LANDED_REASON],
      ["sent", null],
    ]);
    expect(db.logs[0]!.completedAt).toBeInstanceOf(Date);
    expect(products.map((p) => p.sku)).toEqual(["A"]);
  });

  it("an unsettled attempt whose SKU now belongs to someone else's listing is closed, and nothing is created", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A", { sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON })];
    db.logs = [attempt("log1", "A")];
    // The same SKU, shown to shoppers: not what the attempt asked for.
    for (const theirs of [
      inStore(1, "A"),
      inStore(1, "A", { is_visible: false, availability: "disabled", bin_picking_number: "MCK" }),
      inStore(1, "A", { is_visible: false, availability: "available" }),
    ]) {
      db.lines = [toAdd("A", { sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON })];
      db.logs = [attempt("log1", "A")];
      const products = [theirs];
      const before = { ...theirs };
      const calls = liveStore(products);
      const result = await createSupplierProductsBatch(batch);
      expect(result).toMatchObject({ created: 0, alreadyThere: 0, refused: 1 });
      expect(nonGets(calls)).toHaveLength(0);
      expect(products).toEqual([before]);
      expect(db.logs[0]).toMatchObject({ status: "failed", reason: "sku_already_in_store" });
      expect(lineOf("A")).toMatchObject({
        sendStatus: "refused",
        sendNote: "sku_already_in_store",
      });
    }
  });

  it("renews its lease on every line, so lines that end without a write cannot let it lapse", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    const { prisma } = await import("@/server/db/client");
    db.lines = ["A", "B", "C", "D"].map((sku) => toAdd(sku));
    const calls = liveStore(["A", "B", "C", "D"].map((sku, i) => inStore(i + 1, sku)));
    const renew = vi.mocked(prisma.supplierPriceUpdate.updateMany);
    renew.mockClear();
    const leases: unknown[] = [];
    const result = await createSupplierProductsBatch({
      ...batch,
      now: () => {
        leases.push(db.update?.sendLeaseUntil);
        return 0;
      },
    });
    expect(result).toMatchObject({ created: 0, refused: 4 });
    expect(nonGets(calls)).toHaveLength(0);
    // Taken once, renewed once a line, released once.
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(6);
    expect(db.update?.sendLeaseUntil).toBeNull();
    // A batch whose lease was taken from it stops before its next line.
    db.lines = ["E", "F"].map((sku) => toAdd(sku));
    let seen = 0;
    const taken = await createSupplierProductsBatch({
      ...batch,
      now: () => {
        seen += 1;
        if (seen === 3 && db.update) db.update.sendLeaseUntil = new Date(Date.now() + 999_999);
        return 0;
      },
    });
    expect(taken.stopped).toMatch(/another batch took it over/);
    expect(db.lines.filter((line) => line.sendStatus == null).length).toBeGreaterThan(0);
  });

  it("a hidden draft with our marker under another name is neither claimed nor disowned", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A", { sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON }), toAdd("B")];
    db.logs = [attempt("log1", "A", { reason: CREATE_UNKNOWN_REASON })];
    const products = [
      inStore(9, "A", { is_visible: false, availability: "disabled", name: "Product A (tidied)" }),
    ];
    const calls = liveStore(products);
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({
      attempted: 2,
      created: 1,
      alreadyThere: 0,
      refused: 0,
      failed: 1,
    });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "B",
    ]);
    expect(products[0]).toMatchObject({ name: "Product A (tidied)", is_visible: false });
    // Still on the line, with the store's id for a person to look at.
    expect(db.logs[0]).toMatchObject({
      status: "queued",
      reason: CREATE_MAYBE_OURS,
      bigcommerceProductId: "9",
    });
    expect(lineOf("A")).toMatchObject({ sendStatus: "queued", sendNote: CREATE_MAYBE_OURS });
    // Once the name is as asked again, the next press takes it for ours.
    products[0]!.name = "Product  A";
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ alreadyThere: 1, created: 0 });
    expect(db.logs[0]).toMatchObject({ status: "sent", bigcommerceProductId: "9" });
    expect(posts(calls)).toHaveLength(1);
  });

  it("a conflict the store cannot then explain leaves the line unsettled, not refused", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    const products: StoreProduct[] = [];
    let down = false;
    const calls = liveStore(products, {
      onWrite: (sku) => {
        if (sku !== "A") return "ok";
        // The earlier request lands just before this one, and the store then stops answering reads.
        products.push(inStore(77, "A", { is_visible: false, availability: "disabled" }));
        down = true;
        return "ok";
      },
      onFind: () => (down ? jsonResponse({}, 503) : undefined),
    });
    const first = await createSupplierProductsBatch(batch);
    expect(first).toMatchObject({
      attempted: 1,
      created: 0,
      refused: 0,
      failed: 1,
      stopKind: "unclear",
    });
    expect(first.stopped).toMatch(/conflict/);
    expect(lineOf("A")).toMatchObject({ sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued", responseStatus: "409" });
    down = false;
    const second = await createSupplierProductsBatch(batch);
    expect(second).toMatchObject({ alreadyThere: 1, created: 1 });
    expect(db.logs[0]).toMatchObject({ status: "sent", bigcommerceProductId: "77" });
    expect(posts(calls)).toHaveLength(2);
    expect(products.filter((p) => p.sku === "A")).toHaveLength(1);
  });

  it("a conflict over a draft of ours under another name keeps the store's id on the line", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    const products: StoreProduct[] = [];
    liveStore(products, {
      onWrite: () => {
        products.push(
          inStore(77, "A", { is_visible: false, availability: "disabled", name: "Renamed" }),
        );
        return "ok";
      },
    });
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ refused: 0, failed: 1 });
    expect(db.logs[0]).toMatchObject({
      status: "queued",
      reason: CREATE_MAYBE_OURS,
      bigcommerceProductId: "77",
      responseStatus: "409",
    });
    expect(lineOf("A").sendStatus).toBe("queued");
  });

  it("an attempt the store plainly refused claims nothing found later", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    for (const reason of [
      "store_busy",
      "store_rejected",
      CREATE_ACCESS_REFUSED,
      "sku_already_in_store",
    ]) {
      db.lines = [toAdd("A", { sendStatus: "failed" })];
      db.logs = [attempt("log1", "A", { status: "failed", reason })];
      const calls = liveStore([inStore(1, "A", { is_visible: false, availability: "disabled" })]);
      const result = await createSupplierProductsBatch(batch);
      expect(result, reason).toMatchObject({ alreadyThere: 0, refused: 1 });
      expect(posts(calls)).toHaveLength(0);
      expect(db.logs[0]).toMatchObject({ status: "failed", bigcommerceProductId: null });
      expect(lineOf("A").sendNote).toBe("sku_already_in_store");
    }
  });

  it("a SKU held by two products is never taken for ours", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A", { sendStatus: "queued" })];
    db.logs = [attempt("log1", "A")];
    const draftLike = { is_visible: false, availability: "disabled" };
    const calls = liveStore([inStore(1, "A", draftLike), inStore(2, "A", draftLike)]);
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ refused: 1, alreadyThere: 0 });
    expect(nonGets(calls)).toHaveLength(0);
    expect(db.logs[0]).toMatchObject({ status: "failed", bigcommerceProductId: null });
  });

  it("a conflict because an earlier attempt landed late is recognised by asking the store", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    const products: StoreProduct[] = [];
    const calls = liveStore(products, {
      onWrite: (sku) => {
        if (sku !== "A") return "ok";
        // The earlier request arrives just before this one.
        products.push(inStore(77, "A", { is_visible: false, availability: "disabled" }));
        return "ok";
      },
    });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 2, created: 1, alreadyThere: 1, refused: 0 });
    expect(posts(calls)).toHaveLength(2);
    expect(db.logs[0]).toMatchObject({
      status: "sent",
      reason: CREATE_LANDED_REASON,
      bigcommerceProductId: "77",
      responseStatus: "409",
    });
    expect(lineOf("A")).toMatchObject({ sendStatus: "sent" });
    expect(products.filter((p) => p.sku === "A")).toHaveLength(1);
  });

  it("a product the store created without confirming it is hidden stops the batch and says which", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    for (const echo of [
      (created: StoreProduct) => ({ ...created, is_visible: true }),
      (created: StoreProduct) => ({ ...created, availability: "available" }),
      (created: StoreProduct) => ({ id: created.id, sku: created.sku }),
    ]) {
      db.lines = [toAdd("A"), toAdd("B")];
      db.logs = [];
      const calls = liveStore([], { echo });
      const result = await createSupplierProductsBatch(batch);
      expect(result).toMatchObject({ attempted: 1, created: 1, stopKind: "unclear" });
      expect(result.stopped).toMatch(/SKU A .*Look at it in BigCommerce now/);
      expect(posts(calls)).toHaveLength(1);
      expect(db.logs[0]).toMatchObject({
        status: "sent",
        reason: CREATE_NOT_CONFIRMED_HIDDEN,
        bigcommerceProductId: "501",
      });
      expect(lineOf("A")).toMatchObject({
        sendStatus: "sent",
        sendNote: CREATE_NOT_CONFIRMED_HIDDEN,
      });
      expect(lineOf("B").sendStatus).toBeNull();
    }
  });

  it("an answer that does not say what was created leaves the line unsettled", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    for (const echo of [
      () => ({}),
      (created: StoreProduct) => ({ ...created, id: undefined }),
      (created: StoreProduct) => ({ ...created, sku: "SOMETHING-ELSE" }),
    ]) {
      db.lines = [toAdd("A"), toAdd("B")];
      db.logs = [];
      const calls = liveStore([], { echo });
      const result = await createSupplierProductsBatch(batch);
      expect(result).toMatchObject({ attempted: 1, created: 0, failed: 1, stopKind: "unclear" });
      expect(posts(calls)).toHaveLength(1);
      expect(db.logs[0]).toMatchObject({ status: "queued", reason: CREATE_UNKNOWN_REASON });
      expect(lineOf("A").sendStatus).toBe("queued");
    }
  });
});

describe("a store that says no, or cannot be read", () => {
  it("a rejected product is left for a person with what the store said, and three running stop the batch", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = ["A", "B", "C", "D", "E"].map((id) => toAdd(id));
    const calls = liveStore([], {
      onWrite: (sku) =>
        sku === "A" ? "ok" : jsonResponse({ status: 422, title: "categories is required" }, 422),
    });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({
      attempted: 4,
      created: 1,
      refused: 3,
      failed: 0,
      stopKind: "rejections",
    });
    expect(posts(calls)).toHaveLength(4);
    expect(lineOf("B")).toMatchObject({ sendStatus: "refused", sendNote: "store_rejected" });
    expect(lineOf("E").sendStatus).toBeNull();
    expect(db.logs[1]).toMatchObject({
      status: "failed",
      reason: "store_rejected",
      responseStatus: "422",
      responseBody: { title: "categories is required" },
      bigcommerceProductId: null,
    });
    // A refused line is not taken again: the same request would be refused again.
    const again = await createSupplierProductsBatch(batch);
    expect(again).toMatchObject({ attempted: 1, refused: 1 });
    expect(posts(calls)).toHaveLength(5);
  });

  it("a rejection between two products that are created does not count towards the stop", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = ["A", "B", "C", "D", "E", "F"].map((id) => toAdd(id));
    liveStore([], {
      onWrite: (sku) => (["B", "C", "E", "F"].includes(sku) ? jsonResponse({}, 400) : "ok"),
    });
    expect(await createSupplierProductsBatch(batch)).toMatchObject({
      attempted: 6,
      created: 2,
      refused: 4,
      stopKind: null,
    });
  });

  it("a duplicate name is the store's refusal, and nothing of ours is claimed", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A")];
    const products = [inStore(1, "OTHER-SKU", { name: "Product A" })];
    const calls = liveStore(products);
    expect(await createSupplierProductsBatch(batch)).toMatchObject({ created: 0, refused: 1 });
    expect(posts(calls)).toHaveLength(1);
    expect(products).toHaveLength(1);
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_rejected" });
    expect(lineOf("A").sendNote).toBe("store_rejected");
  });

  it("a store that refuses access stops the batch at once and says so", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    for (const status of [401, 403]) {
      db.lines = [toAdd("A"), toAdd("B")];
      db.logs = [];
      const calls = liveStore([], {
        onWrite: () => jsonResponse({ status, title: "You don't have a required scope" }, status),
      });
      const result = await createSupplierProductsBatch(batch);
      expect(result).toMatchObject({ attempted: 1, created: 0, failed: 1, stopKind: "store" });
      expect(result.stopped).toMatch(/may not be allowed to create products/);
      expect(posts(calls)).toHaveLength(1);
      expect(db.logs[0]).toMatchObject({
        status: "failed",
        reason: CREATE_ACCESS_REFUSED,
        responseStatus: String(status),
      });
      expect(lineOf("A")).toMatchObject({ sendStatus: "failed", sendNote: CREATE_ACCESS_REFUSED });
      expect(lineOf("B").sendStatus).toBeNull();
    }
  });

  it("a busy store stops the batch; the line it was on keeps its place or is tried again", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A"), toAdd("B")];
    let calls = liveStore([], { onFind: () => jsonResponse({}, 429) });
    let result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 0, stopKind: "rate_limited" });
    expect(posts(calls)).toHaveLength(0);
    expect(lineOf("A").sendStatus).toBeNull();

    calls = liveStore([], { onWrite: () => jsonResponse({}, 429) });
    result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 1, failed: 1, stopKind: "rate_limited" });
    expect(posts(calls)).toHaveLength(1);
    expect(lineOf("A")).toMatchObject({ sendStatus: "failed", sendNote: "store_busy" });
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_busy" });

    // Tried again, after the lines never tried.
    calls = liveStore([]);
    result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 2, created: 2 });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "B",
      "A",
    ]);
  });

  it("a store that cannot be read three times running stops the batch, creating nothing", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = ["A", "B", "C", "D"].map((id) => toAdd(id));
    const calls = liveStore([], { onFind: () => jsonResponse({}, 500) });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, created: 0, failed: 3, stopKind: "store" });
    expect(posts(calls)).toHaveLength(0);
    expect(lineOf("A")).toMatchObject({ sendStatus: "failed", sendNote: "read_failed" });
    expect(lineOf("D").sendStatus).toBeNull();
  });

  it("an unsettled line that cannot be read stays unsettled, and nothing is created for it", async () => {
    const { createSupplierProductsBatch } = await import("./create");
    db.lines = [toAdd("A", { sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON }), toAdd("B")];
    db.logs = [attempt("log1", "A")];
    const products = [inStore(9, "A", { is_visible: false, availability: "disabled" })];
    const calls = liveStore(products, { onRead: () => jsonResponse({}, 503) });
    const result = await createSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 2, created: 1, failed: 1 });
    expect(lineOf("A")).toMatchObject({ sendStatus: "queued", sendNote: CREATE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued" });
    expect(posts(calls).map((call) => (JSON.parse(String(call.init?.body)) as Row).sku)).toEqual([
      "B",
    ]);
  });
});

describe("approval to create", () => {
  it("is asked for once, for an approved update with products to add, while the switch is on", async () => {
    const { requestCreateApproval, getCreateApproval, approvedCreateApprovalId } =
      await import("./approval");
    db.approvals = [];
    db.lines = [toAdd("A"), toAdd("B"), toAdd("X", { kind: "not_on_list" })];
    const asked = await requestCreateApproval({ updateId: "u1", actorUserId: "user1" });
    expect(db.approvals).toHaveLength(1);
    expect(db.approvals[0]).toMatchObject({
      id: asked.approvalId,
      approvalType: "supplier_product_create",
      relatedEntityType: "SupplierPriceUpdate",
      relatedEntityId: "u1",
      status: "pending",
      requestedById: "user1",
    });
    expect(String(db.approvals[0]!.requestSummary)).toMatch(
      /creating 2 new products on Test Store .* hidden from shoppers and not purchasable/,
    );
    // An approver is told what the request carries, the description included.
    expect(String(db.approvals[0]!.requestSummary)).toContain(
      "is filed under the store category that best matches the supplier's",
    );
    expect(await approvedCreateApprovalId("u1")).toBeNull();
    expect(await getCreateApproval("u1")).toMatchObject({ status: "pending" });
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /already been asked for/,
    );
    db.approvals[0]!.status = "approved";
    expect(await approvedCreateApprovalId("u1")).toBe(asked.approvalId);
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /already been approved/,
    );
    expect(db.audits.map((audit) => audit.action)).toContain(
      "pricing.supplier_product_create_approval_requested",
    );
  });

  it("is refused while the switch is off, for an unapproved update, and with nothing to add", async () => {
    const { requestCreateApproval } = await import("./approval");
    db.approvals = [];
    db.lines = [toAdd("A")];
    db.flagsOff = ["pricing.supplier_product_create"];
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /switched off/,
    );
    db.flagsOff = [];
    db.update = { ...approvedUpdate(), status: "draft", approvedAt: null };
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /only for an approved update/,
    );
    // Cancelled between the read and the lock: nothing is asked for.
    db.update = approvedUpdate();
    const { prisma } = await import("@/server/db/client");
    vi.mocked(prisma.supplierPriceUpdate.updateMany).mockResolvedValueOnce({ count: 0 });
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /no longer approved/,
    );
    db.lines = [toAdd("A", { status: "needs_review" }), toAdd("P", { kind: "price_update" })];
    await expect(requestCreateApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /no new products marked to add/,
    );
    expect(db.approvals).toHaveLength(0);
  });
});

describe("deciding lines an approved update left undecided (2026-12-28)", () => {
  const waiting = (id: string, overrides: Row = {}): Row =>
    toAdd(id, { status: "needs_review", reason: "new_product", ...overrides });
  const decide = async (input: Row) => {
    const { decideApprovedSupplierPriceUpdateItems } =
      await import("../supplier-price-update/service");
    return decideApprovedSupplierPriceUpdateItems({
      actorUserId: "user1",
      actorPermissions: ["admin.manage_roles"],
      updateId: "u1",
      ...input,
    } as unknown as Parameters<typeof decideApprovedSupplierPriceUpdateItems>[0]);
  };

  it("marks waiting new products to add or to ignore, by tick and by group, and nothing else", async () => {
    db.approvals = [];
    db.lines = [
      waiting("A"),
      waiting("B"),
      waiting("C"),
      waiting("D", { reason: "other" }),
      toAdd("R"),
      toAdd("E", { status: "excluded" }),
      waiting("P", { kind: "price_update" }),
      waiting("M", { kind: "not_on_list" }),
      waiting("Z", { supplierPriceUpdateId: "u2" }),
    ];
    expect(await decide({ decision: "include", kind: "new_product", itemIds: ["A"] })).toBe(1);
    expect(await decide({ decision: "exclude", kind: "new_product", itemIds: ["B"] })).toBe(1);
    // Ids of a decided line, a price line, another kind and another update.
    expect(
      await decide({
        decision: "include",
        kind: "new_product",
        itemIds: ["R", "E", "P", "M", "Z"],
      }),
    ).toBe(0);
    expect(await decide({ decision: "include", kind: "new_product", reason: "new_product" })).toBe(
      1,
    );
    const status = Object.fromEntries(db.lines.map((line) => [line.id, line.status]));
    expect(status).toEqual({
      A: "ready",
      B: "excluded",
      C: "ready",
      D: "needs_review",
      R: "ready",
      E: "excluded",
      P: "needs_review",
      M: "needs_review",
      Z: "needs_review",
    });
    expect(db.lines.find((line) => line.id === "A")).toMatchObject({ decidedById: "user1" });
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_update_lines_included",
      afterData: { afterApproval: true, kind: "new_product", lines: 1 },
    });
    // What was marked is what a request to create then covers.
    const { requestCreateApproval } = await import("./approval");
    await requestCreateApproval({ updateId: "u1", actorUserId: "user1" });
    expect(String(db.approvals[0]!.requestSummary)).toMatch(/creating 3 new products/);
  });

  it("never touches a price line, and never puts a decided line back", async () => {
    db.approvals = [];
    db.lines = [waiting("P", { kind: "price_update" }), toAdd("E", { status: "excluded" })];
    await expect(
      decide({ decision: "include", kind: "price_update", itemIds: ["P"] }),
    ).rejects.toThrow(/price lines are fixed/);
    await expect(decide({ decision: "include", kind: null, itemIds: ["P"] })).rejects.toThrow(
      /price lines are fixed/,
    );
    await expect(
      decide({ decision: "restore", kind: "new_product", itemIds: ["E"] }),
    ).rejects.toThrow(/cannot be put back/);
    await expect(decide({ decision: "include", kind: "new_product" })).rejects.toThrow(
      /at least one line/,
    );
    expect(db.lines.map((line) => line.status)).toEqual(["needs_review", "excluded"]);
    expect(db.audits).toHaveLength(0);
  });

  it("is closed once approval to create has been asked for or given, and for an update not approved", async () => {
    db.lines = [waiting("A"), waiting("M", { kind: "not_on_list" })];
    db.approvals = [createApproval({ status: "pending" })];
    await expect(
      decide({ decision: "include", kind: "new_product", itemIds: ["A"] }),
    ).rejects.toThrow(/asked for and is waiting/);
    db.approvals = [createApproval()];
    await expect(
      decide({ decision: "include", kind: "new_product", itemIds: ["A"] }),
    ).rejects.toThrow(/has been given/);
    // The approval to create closes new products only: listings stay open.
    expect(await decide({ decision: "include", kind: "not_on_list", itemIds: ["M"] })).toBe(1);
    const { lateDecisionKindsOpen } = await import("../supplier-price-update/service");
    expect(await lateDecisionKindsOpen("u1")).toEqual(["not_on_list"]);
    // A request to hide listings, waiting or approved, closes those too.
    const archiveApproval = (status: string) =>
      createApproval({ approvalType: "supplier_listing_archive", status });
    db.lines.push(waiting("N", { kind: "not_on_list" }));
    for (const state of ["pending", "approved"]) {
      db.approvals = [archiveApproval(state)];
      await expect(
        decide({ decision: "include", kind: "not_on_list", itemIds: ["N"] }),
      ).rejects.toThrow(/hide its listings/);
      expect(await lateDecisionKindsOpen("u1")).toEqual(["new_product"]);
    }
    // A request that was refused or withdrawn closes nothing.
    db.approvals = [createApproval({ status: "withdrawn" }), archiveApproval("withdrawn")];
    expect(await lateDecisionKindsOpen("u1")).toEqual(["new_product", "not_on_list"]);
    db.approvals = [createApproval({ status: "rejected" })];
    expect(await lateDecisionKindsOpen("u1")).toEqual(["new_product", "not_on_list"]);
    expect(await decide({ decision: "include", kind: "new_product", itemIds: ["A"] })).toBe(1);

    db.lines = [waiting("A")];
    db.approvals = [];
    for (const state of ["draft", "cancelled"]) {
      db.update = { ...approvedUpdate(), status: state };
      await expect(
        decide({ decision: "include", kind: "new_product", itemIds: ["A"] }),
      ).rejects.toThrow(new RegExp(`is ${state}; .* only on an approved update`));
    }
    expect(db.lines[0]!.status).toBe("needs_review");
  });

  it("takes the update's row lock, as a request for approval does, before reading either", () => {
    const strip = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
    const service = strip(
      readFileSync("src/server/services/pricing/supplier-price-update/service.ts", "utf8"),
    );
    const start = service.indexOf("export async function decideApprovedSupplierPriceUpdateItems(");
    const body = service.slice(start, service.indexOf("\nexport ", start + 1));
    const lock = body.indexOf('where: { id: args.updateId, status: "approved" }');
    expect(lock).toBeGreaterThan(body.indexOf("prisma.$transaction("));
    expect(lock).toBeLessThan(body.indexOf("tx.approval.findFirst("));
    expect(body.indexOf("tx.approval.findFirst(")).toBeLessThan(
      body.indexOf("tx.supplierPriceUpdateItem.updateMany("),
    );
    expect(body).not.toContain("prisma.supplierPriceUpdateItem.");
    for (const file of [
      "src/server/services/pricing/supplier-product-create/approval.ts",
      "src/server/services/pricing/supplier-listing-archive/approval.ts",
    ]) {
      const code = strip(readFileSync(file, "utf8"));
      const taken = code.indexOf('where: { id: update.id, status: "approved" }');
      expect(taken, file).toBeGreaterThan(code.indexOf("prisma.$transaction("));
      expect(taken, file).toBeLessThan(code.indexOf("tx.supplierPriceUpdateItem.count("));
      expect(code.indexOf("tx.supplierPriceUpdateItem.count("), file).toBeLessThan(
        code.indexOf("tx.approval.create("),
      );
    }
    // The page offers these decisions only to a person who may also approve.
    const action = readFileSync(
      "src/app/(dashboard)/products/pricing/supplier-updates/actions.ts",
      "utf8",
    );
    expect(action).toContain(
      "late && !userHasPermission(user, PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS)",
    );
  });
});

describe("the counts the page shows", () => {
  it("count the lines marked to add by where each stands", async () => {
    const { getSupplierProductCreateSummary, supplierMarkerToWrite } =
      await import("./create-read");
    db.lines = [
      toAdd("A"),
      toAdd("B"),
      toAdd("C", { sendStatus: "sent" }),
      toAdd("D", { sendStatus: "refused" }),
      toAdd("E", { sendStatus: "failed" }),
      toAdd("F", { sendStatus: "queued" }),
      toAdd("G", { status: "excluded", sendStatus: "sent" }),
      toAdd("H", { kind: "price_update", sendStatus: "sent" }),
    ];
    expect(await getSupplierProductCreateSummary("u1")).toMatchObject({
      total: 6,
      waiting: 4,
      counts: { sent: 1, refused: 1, failed: 1, queued: 1 },
    });
    expect(await supplierMarkerToWrite({ storeId: "store1", supplierMarkers: "bbm, bb" })).toBe(
      "BBM01",
    );
    expect(await supplierMarkerToWrite({ storeId: "store1", supplierMarkers: null })).toBeNull();
  });
});

// --------------------------------------------------------------- guards ----

describe("the create path stays narrow", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..", "..");
  const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir)).flatMap((entry) => {
      const path = `${dir}/${entry}`;
      return statSync(join(ROOT, path)).isDirectory()
        ? walk(path)
        : /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry)
          ? [path]
          : [];
    });
  const source = [...walk("src"), ...walk("scripts")].filter((file) => !/\.test\.tsx?$/.test(file));
  const naming = (pattern: RegExp) =>
    source.filter((file) => pattern.test(stripComments(read(file)))).sort();

  const WRITER = "src/server/integrations/bigcommerce/product-create-write.ts";
  const READER = "src/server/integrations/bigcommerce/new-listing-read.ts";
  const DIR = "src/server/services/pricing/supplier-product-create";
  const SERVICE = `${DIR}/create.ts`;
  const READ_ONLY = `${DIR}/create-read.ts`;
  const APPROVAL = `${DIR}/approval.ts`;
  const RULES = `${DIR}/rules.ts`;
  const ACTIONS = "src/app/(dashboard)/products/pricing/supplier-new-products/actions.ts";
  const FORMS = "src/app/(dashboard)/products/pricing/supplier-new-products/forms.tsx";
  const PAGE = "src/app/(dashboard)/products/pricing/supplier-new-products/[id]/page.tsx";

  it("the writer can only create, only hidden, and only the fixed fields", () => {
    const code = stripComments(read(WRITER));
    expect(code.match(/JSON\.stringify\(/g)).toHaveLength(1);
    expect(code).toContain("body: JSON.stringify(bodyOf(args.draft))");
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "POST"']));
    // One request, to the product collection: no path that names a product.
    expect(code.match(/fetch\(/g)).toHaveLength(1);
    expect(code).toContain('const PRODUCTS_PATH = "/v3/catalog/products";');
    expect(code).not.toMatch(/\/catalog\/products\/|productId|encodeURIComponent\(args\.draft/);
    expect(code).not.toMatch(
      /DELETE|PUT|PATCH|Object\.assign|as any|as unknown as|\.\.\.args|\.\.\.draft\b/,
    );
    // The fields that keep a new product from shoppers are constants.
    const flat = code.replace(/\s+/g, " ");
    expect(flat).toContain("is_visible: false as const,");
    expect(flat).toContain('availability: "disabled" as const,');
    expect(flat).toContain('type: "physical" as const,');
    // Every key the body can carry, and no other.
    const body = flat.slice(flat.indexOf("const bodyOf"), flat.indexOf("export function build"));
    expect([...body.matchAll(/(\w+):/g)].map((match) => match[1]).sort()).toEqual(
      [
        "availability",
        "bin_picking_number",
        "categories",
        "cost_price",
        "description",
        "draft",
        "is_visible",
        "name",
        "price",
        "sku",
        "type",
        "upc",
        "weight",
      ].sort(),
    );
    // The description is built here from plain lines, escaped: never passed in whole.
    expect(flat).toContain("description: descriptionHtmlOf(draft.descriptionLines),");
    // One category, the id it was given, and nothing a caller could widen.
    expect(flat.match(/categories/g)).toHaveLength(1);
    expect(flat).toContain(
      "...(draft.categoryId === null ? {} : { categories: [draft.categoryId] }),",
    );
    for (const forbidden of [
      "images",
      "custom_url",
      "custom_fields",
      "inventory",
      // Written in two halves: a canary elsewhere counts files that name it.
      "sale" + "_price",
      "brand",
      "variants",
    ]) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it("the reader only reads", () => {
    const code = stripComments(read(READER));
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "GET"']));
    expect(code).not.toMatch(/\b(POST|PUT|DELETE|PATCH)\b|JSON\.stringify/);
  });

  it("only the create service names the writer and the reader; only the actions name the service", () => {
    expect(naming(/createBigCommerceDraftProduct|buildProductCreateRequestPayload/)).toEqual(
      [WRITER, SERVICE].sort(),
    );
    expect(naming(/product-create-write/)).toEqual([SERVICE]);
    // The reader is also used by the step that files created products under
    // a category, which reads each product before it writes (its own guards
    // are in supplier-product-filing.test.ts).
    expect(naming(/new-listing-read/)).toEqual(
      [
        SERVICE,
        "src/server/services/pricing/supplier-product-filing/file.ts",
        // The repair of the first live update's duplicates reads a draft and
        // its twin before it deletes (supplier-duplicate-drafts.test.ts).
        "src/server/services/pricing/supplier-duplicate-drafts/remove.ts",
      ].sort(),
    );
    expect(naming(/createSupplierProductsBatch\b/)).toEqual([SERVICE, ACTIONS].sort());
    expect(naming(/supplier-product-create\/create["'`]/)).toEqual([ACTIONS]);
    // The page's forms reach the service only through the actions.
    expect(stripComments(read(FORMS))).not.toMatch(/@\/server\//);
  });

  it("no background function, script or schedule can create a product", () => {
    for (const file of source) {
      if (!/^src\/server\/inngest\/|^scripts\/|^src\/worker\.ts$|^src\/instrumentation/.test(file))
        continue;
      expect(stripComments(read(file)), file).not.toMatch(
        /supplier-product-create|SupplierProductsBatch|product-create-write/,
      );
    }
  });

  it("the page, the read module, the approval and the rules have no route to a store", () => {
    for (const file of [READ_ONLY, APPROVAL, RULES, PAGE]) {
      const code = stripComments(read(file));
      expect(code, file).not.toMatch(/integrations\/bigcommerce|fetch\(|\/create["'`]/);
    }
    // The service asks before its one write, writes its row before the
    // request, and names no writer that changes a listing the store has.
    const service = stripComments(read(SERVICE));
    // Once at the top of every line, to keep the lease, and once more just
    // before the request.
    expect(service.match(/await stillAllowed\(/g)).toHaveLength(2);
    expect(service.lastIndexOf("await stillAllowed(")).toBeLessThan(
      service.indexOf("supplierProductCreateLog.create"),
    );
    expect(service.match(/createBigCommerceDraftProduct\(/g)).toHaveLength(1);
    expect(service).not.toMatch(
      /\.delete\(|deleteMany|regular-price-write|price-writeback|listing-visibility-write|catalog-publish/,
    );
    expect(service.indexOf("supplierProductCreateLog.create")).toBeLessThan(
      service.indexOf("createBigCommerceDraftProduct({"),
    );
    expect(service.indexOf("await stillAllowed(")).toBeLessThan(
      service.indexOf("supplierProductCreateLog.create"),
    );
    // The store is asked about the SKU before a draft is even built.
    expect(service.indexOf("await lookForSku(opened.credentials, line.sku")).toBeLessThan(
      service.indexOf("const built = buildDraft("),
    );
  });

  it("each action checks the permission and creating needs a ticked box", () => {
    const actions = stripComments(read(ACTIONS));
    // Creating, asking for approval, and filing created products.
    expect(actions.match(/export async function \w+Action/g)).toHaveLength(3);
    expect(
      actions.match(/requirePermission\(PERMISSIONS\.PRICING_WRITEBACK_BIGCOMMERCE\)/g),
    ).toHaveLength(3);
    // The two that write to the store need the box ticked.
    expect(actions.match(/formData\.get\("confirm"\) !== "on"/g)).toHaveLength(2);
  });

  it("the switch is off by default, in the kill-switch set, and probed by health", () => {
    expect(read("src/server/services/feature-flags/kill-switch.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRODUCT_CREATE",
    );
    expect(read("src/app/api/health/route.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRODUCT_CREATE",
    );
    // Nothing in the repository turns it on: no seed, script or migration names the key.
    const key = '"pricing.supplier_product_create"';
    // Every file under prisma is read, the migrations' SQL included, with or without quotes.
    const everyFile = (dir: string): string[] =>
      readdirSync(join(ROOT, dir)).flatMap((entry) =>
        statSync(join(ROOT, `${dir}/${entry}`)).isDirectory()
          ? everyFile(`${dir}/${entry}`)
          : [`${dir}/${entry}`],
      );
    const prismaFiles = everyFile("prisma");
    expect(prismaFiles.some((file) => file.endsWith("migration.sql"))).toBe(true);
    for (const file of prismaFiles) {
      expect(read(file), file).not.toContain("pricing.supplier_product_create");
    }
    const mentions = [...walk("src"), ...walk("scripts")].filter((file) =>
      read(file).includes(key),
    );
    expect(mentions.filter((file) => !/\.test\.tsx?$/.test(file))).toEqual([
      "src/lib/feature-flags.ts",
    ]);
  });
});
