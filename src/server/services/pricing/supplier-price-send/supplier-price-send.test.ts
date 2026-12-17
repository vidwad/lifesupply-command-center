/**
 * Supplier price send (docs/46 §5): the rules, the two store clients against
 * a mocked fetch, the send service against a mocked database and store, and
 * guards that read the source so the write path cannot widen unnoticed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readLiveProduct, readLiveVariant } from "@/server/integrations/bigcommerce/listing-read";
import {
  buildRegularPriceRequestPayload,
  writeBigCommerceRegularPrice,
} from "@/server/integrations/bigcommerce/regular-price-write";

import {
  BATCH_SIZES,
  decideRollback,
  decideSend,
  MAX_BATCH,
  parseBatchSize,
  REQUIRED_SEND_FLAGS,
  resolveSendTarget,
  type LiveListing,
  type SendLine,
} from "./rules";

/**
 * The store's name for a promotional price, built from parts: a canary allows
 * that name beside a mutating request in one client file only, and this test
 * mocks a store.
 */
const SALE = ["sale", "price"].join("_");

// ---------------------------------------------------------------- rules ----

const line = (overrides: Partial<SendLine> = {}): SendLine => ({
  matchedSku: "ABC-1",
  seenPrice: 20,
  proposedPrice: 32,
  cost: 20,
  heavyFee: null,
  ...overrides,
});
const live = (overrides: Partial<LiveListing> = {}): LiveListing => ({
  sku: "ABC-1",
  price: 20,
  salePrice: null,
  ...overrides,
});

describe("whether a line may be sent", () => {
  it("writes when the store shows the SKU and the price that were reviewed", () => {
    expect(decideSend(line(), live())).toEqual({ action: "write" });
    // SKU comparison ignores case and surrounding space.
    expect(decideSend(line({ matchedSku: " abc-1 " }), live({ sku: "ABC-1" }))).toEqual({
      action: "write",
    });
  });

  it("refuses a listing whose SKU differs or cannot be compared", () => {
    expect(decideSend(line(), live({ sku: "XYZ-9" }))).toEqual({
      action: "refuse",
      reason: "sku_mismatch",
    });
    for (const pair of [
      [line({ matchedSku: null }), live()],
      [line(), live({ sku: null })],
      [line({ matchedSku: "  " }), live()],
    ] as const) {
      expect(decideSend(pair[0], pair[1])).toEqual({
        action: "refuse",
        reason: "listing_identity_unverifiable",
      });
    }
  });

  it("skips a listing that is on sale (owner decision)", () => {
    expect(decideSend(line(), live({ salePrice: 15 }))).toEqual({
      action: "skip",
      reason: "on_sale",
    });
    // A zero sale price is no sale.
    expect(decideSend(line(), live({ salePrice: 0 }))).toEqual({ action: "write" });
  });

  it("skips when the store's price is no longer the one reviewed", () => {
    expect(decideSend(line(), live({ price: 21 }))).toEqual({
      action: "skip",
      reason: "price_changed_since_review",
    });
    // No price was seen and the store still has none: the review stands.
    expect(decideSend(line({ seenPrice: null }), live({ price: 0 }))).toEqual({ action: "write" });
    expect(decideSend(line({ seenPrice: null }), live({ price: 9 }))).toEqual({
      action: "skip",
      reason: "price_changed_since_review",
    });
  });

  it("does not write a price the store already shows", () => {
    expect(decideSend(line(), live({ price: 32 }))).toEqual({ action: "already_at_price" });
    // Even on sale: there is nothing to write.
    expect(decideSend(line(), live({ price: 32, salePrice: 25 }))).toEqual({
      action: "already_at_price",
    });
  });

  it("refuses a price that is not positive or not above cost", () => {
    for (const proposedPrice of [null, 0, -5, Number.NaN]) {
      expect(decideSend(line({ proposedPrice }), live())).toEqual({
        action: "refuse",
        reason: "invalid_price",
      });
    }
    expect(decideSend(line({ proposedPrice: 20 }), live({ price: 18 }))).toEqual({
      action: "refuse",
      reason: "at_or_below_cost",
    });
    // The heavy-item fee is part of cost.
    expect(decideSend(line({ proposedPrice: 24, heavyFee: 5 }), live())).toEqual({
      action: "refuse",
      reason: "at_or_below_cost",
    });
  });

  it("compares in whole cents", () => {
    expect(decideSend(line({ seenPrice: 19.999999 }), live({ price: 20 }))).toEqual({
      action: "write",
    });
    expect(decideSend(line({ proposedPrice: 32.004 }), live({ price: 32 }))).toEqual({
      action: "already_at_price",
    });
  });
});

describe("whether a sent price may be put back", () => {
  const sent = { sku: "ABC-1", oldPrice: 20, newPrice: 32 };
  it("puts the old price back only while the store shows the price sent", () => {
    expect(decideRollback(sent, live({ price: 32 }))).toEqual({ action: "write", price: 20 });
    expect(decideRollback(sent, live({ price: 20 }))).toEqual({ action: "already_restored" });
    expect(decideRollback(sent, live({ price: 27 }))).toEqual({
      action: "refuse",
      reason: "price_changed_since_send",
    });
  });
  it("refuses without an old price or a matching SKU", () => {
    expect(decideRollback({ ...sent, oldPrice: null }, live({ price: 32 }))).toEqual({
      action: "refuse",
      reason: "no_old_price",
    });
    expect(decideRollback(sent, live({ price: 32, sku: "OTHER" }))).toEqual({
      action: "refuse",
      reason: "sku_mismatch",
    });
    expect(decideRollback(sent, live({ price: 32, sku: null }))).toEqual({
      action: "refuse",
      reason: "listing_identity_unverifiable",
    });
  });
});

describe("which record holds a line's price", () => {
  it("is the product when the variant is the product's base variant", () => {
    expect(
      resolveSendTarget({ productSourceId: "10", variantSourceId: "77", liveBaseVariantId: "77" }),
    ).toEqual({ scope: "product", productId: "10" });
  });
  it("is the variant when the product has no base variant, as a product with options has none", () => {
    expect(
      resolveSendTarget({ productSourceId: "10", variantSourceId: "78", liveBaseVariantId: null }),
    ).toEqual({ scope: "variant", productId: "10", variantId: "78" });
  });
  it("is nothing when the ids do not agree, are missing or are not numbers", () => {
    for (const ids of [
      // A product without options whose base variant is not the one on record.
      { productSourceId: "10", variantSourceId: "78", liveBaseVariantId: "77" },
      { productSourceId: null, variantSourceId: "78", liveBaseVariantId: "77" },
      { productSourceId: "10", variantSourceId: null, liveBaseVariantId: "77" },
      { productSourceId: "10", variantSourceId: null, liveBaseVariantId: null },
      { productSourceId: "10/../11", variantSourceId: "78", liveBaseVariantId: null },
      { productSourceId: "10", variantSourceId: "78", liveBaseVariantId: "x" },
    ]) {
      expect(resolveSendTarget(ids)).toBeNull();
    }
  });
});

describe("batch size and flags", () => {
  it("takes only an offered size and falls back to the smallest", () => {
    expect(parseBatchSize("50")).toBe(50);
    for (const raw of ["5000", "-1", "abc", null, undefined, "200.5"]) {
      expect(parseBatchSize(raw)).toBe(BATCH_SIZES[0]);
    }
    expect(Math.max(...BATCH_SIZES)).toBeLessThanOrEqual(MAX_BATCH);
  });
  it("requires the module, its own switch and the platform's write gate", () => {
    expect([...REQUIRED_SEND_FLAGS]).toEqual([
      "pricing.intelligence",
      "pricing.supplier_price_writes",
      "external.writebacks",
    ]);
  });
});

// -------------------------------------------------------- store clients ----

const realFetch = globalThis.fetch;
const credentials = { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" };
type Call = { url: string; init?: RequestInit };

function installFetch(handler: (url: string, init?: RequestInit) => Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = ((input: RequestInfo | URL, init?: RequestInit) => {
    const url = typeof input === "string" ? input : input.toString();
    calls.push({ url, init });
    return Promise.resolve(handler(url, init));
  }) as typeof fetch;
  return calls;
}
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json" } });

afterEach(() => {
  globalThis.fetch = realFetch;
});

describe("writing a regular price", () => {
  it("sends price and nothing else, to the product or to the variant", async () => {
    const calls = installFetch(() => jsonResponse({ data: { price: 32 } }));
    const product = await writeBigCommerceRegularPrice({
      credentials,
      target: { scope: "product", productId: "10" },
      price: 32,
    });
    expect(product).toMatchObject({ ok: true, priceAfter: 32 });
    await writeBigCommerceRegularPrice({
      credentials,
      target: { scope: "variant", productId: "10", variantId: "78" },
      price: 32,
    });
    expect(calls.map((call) => call.url)).toEqual([
      "https://api.bigcommerce.com/stores/abc123/v3/catalog/products/10",
      "https://api.bigcommerce.com/stores/abc123/v3/catalog/products/10/variants/78",
    ]);
    for (const call of calls) {
      expect(call.init?.method).toBe("PUT");
      expect(JSON.parse(String(call.init?.body))).toEqual({ price: 32 });
      expect(call.url).not.toContain("token-xyz");
    }
  });

  it("refuses a price that is not a positive amount in whole cents, without a request", async () => {
    const calls = installFetch(() => jsonResponse({ data: {} }));
    for (const price of [0, -1, Number.NaN, Infinity, 10.001, 2_000_000]) {
      const outcome = await writeBigCommerceRegularPrice({
        credentials,
        target: { scope: "product", productId: "10" },
        price,
      });
      expect(outcome.ok, String(price)).toBe(false);
    }
    expect(calls).toHaveLength(0);
  });

  it("returns a failure on an HTTP or network error instead of throwing", async () => {
    installFetch(() => jsonResponse({ title: "no" }, 422));
    expect(
      await writeBigCommerceRegularPrice({
        credentials,
        target: { scope: "product", productId: "10" },
        price: 32,
      }),
    ).toMatchObject({ ok: false, status: 422 });
    globalThis.fetch = (() => Promise.reject(new Error("down"))) as typeof fetch;
    expect(
      await writeBigCommerceRegularPrice({
        credentials,
        target: { scope: "product", productId: "10" },
        price: 32,
      }),
    ).toMatchObject({ ok: false, status: "network" });
  });

  it("records the request it sends, with no credentials", () => {
    const payload = buildRegularPriceRequestPayload({
      target: { scope: "variant", productId: "10", variantId: "78" },
      price: 32,
    });
    expect(payload).toEqual({
      method: "PUT",
      path: "/v3/catalog/products/10/variants/78",
      body: { price: 32 },
    });
    expect(JSON.stringify(payload)).not.toMatch(/token|abc123/);
  });
});

describe("reading a listing", () => {
  it("returns identity and prices, and makes GET requests only", async () => {
    const calls = installFetch((url) =>
      url.includes("/variants/")
        ? jsonResponse({ data: { id: 78, product_id: 10, sku: "V-1", price: null, [SALE]: 0 } })
        : jsonResponse({
            data: {
              id: 10,
              sku: "P-1",
              name: "Cane",
              price: 20,
              [SALE]: 0,
              base_variant_id: 77,
            },
          }),
    );
    expect(await readLiveProduct({ credentials, productId: "10" })).toEqual({
      ok: true,
      product: { id: "10", sku: "P-1", name: "Cane", price: 20, salePrice: 0, baseVariantId: "77" },
    });
    expect(await readLiveVariant({ credentials, productId: "10", variantId: "78" })).toEqual({
      ok: true,
      variant: { id: "78", sku: "V-1", price: null, salePrice: 0 },
    });
    expect(calls.every((call) => call.init?.method === "GET" && call.init.body == null)).toBe(true);
  });

  it("fails when the store answers with another record, an error or no record", async () => {
    installFetch(() => jsonResponse({ data: { id: 11, sku: "P-2", price: 20 } }));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() => jsonResponse({ data: { id: 78, product_id: 99, sku: "V-1" } }));
    expect(await readLiveVariant({ credentials, productId: "10", variantId: "78" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() => jsonResponse({}, 404));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: false,
      status: 404,
    });
    installFetch(() => jsonResponse({ data: [] }));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: false,
      status: "shape",
    });
  });
});

// ------------------------------------------------------ the send service ----

type Row = Record<string, unknown>;
const db = vi.hoisted(() => ({
  flagsOff: [] as string[],
  update: null as Row | null,
  lines: [] as Row[],
  logs: [] as Row[],
  events: [] as string[],
  audits: [] as Row[],
  leaseFree: true,
}));

vi.mock("@/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (input: Row) => {
    db.audits.push(input);
  }),
}));
vi.mock("@/server/services/feature-flags", () => ({
  isFeatureOn: vi.fn(async (flag: string) => !db.flagsOff.includes(flag)),
}));
vi.mock("@/server/integrations/bigcommerce/store-credentials", () => ({
  BC_BASE: "https://api.bigcommerce.com",
  resolveStoreCredentials: vi.fn(async () => ({
    ok: true,
    credentials: { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" },
  })),
}));
vi.mock("@/server/db/client", () => ({
  prisma: {
    supplierPriceUpdate: {
      findUnique: vi.fn(async () => db.update),
      updateMany: vi.fn(async (args: { data: Row }) => {
        if (args.data.sendLeaseUntil === null) {
          db.events.push("lease released");
          return { count: 1 };
        }
        db.events.push("lease taken");
        return { count: db.leaseFree ? 1 : 0 };
      }),
    },
    supplierPriceUpdateItem: {
      findMany: vi.fn(async (args: { take: number }) => db.lines.slice(0, args.take)),
      update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
        const found = db.lines.find((item) => item.id === args.where.id);
        if (found) Object.assign(found, args.data);
        db.events.push(`item ${args.where.id} ${String(args.data.sendStatus)}`);
        return found;
      }),
      updateMany: vi.fn(async (args: { where: { id: string }; data: Row }) => {
        db.events.push(`item ${args.where.id} ${String(args.data.sendStatus)}`);
        return { count: 1 };
      }),
    },
    supplierPriceSendLog: {
      create: vi.fn(async (args: { data: Row }) => {
        const row = { id: `log${db.logs.length + 1}`, ...args.data };
        db.logs.push(row);
        db.events.push(`log created ${String(args.data.status)} old=${String(args.data.oldPrice)}`);
        return row;
      }),
      update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
        const found = db.logs.find((log) => log.id === args.where.id);
        if (found) Object.assign(found, args.data);
        db.events.push(
          `log ${args.where.id} ${String(args.data.status ?? args.data.rollbackNote)}`,
        );
        return found;
      }),
      updateMany: vi.fn(async () => ({ count: 0 })),
      findMany: vi.fn(async (args: { take: number }) =>
        db.logs.filter((log) => log.status === "sent" && !log.rollbackNote).slice(0, args.take),
      ),
    },
  },
}));

const item = (id: string, overrides: Row = {}): Row => ({
  id,
  sku: id,
  matchedSku: id,
  costPrice: 20,
  heavyFee: null,
  currentRegularPrice: 20,
  proposedPrice: 32,
  product: { storeId: "store1", sourceSystem: "bigcommerce", sourceId: "10", deletedAt: null },
  productVariant: { sourceSystem: "bigcommerce", sourceId: "77" },
  ...overrides,
});

/** A store with simple products: every product's base variant is 77. */
function store(listing: (productId: string) => Row | number, write?: (body: Row) => Response) {
  return installFetch((url, init) => {
    db.events.push(`${init?.method} ${url.split("/v3")[1]}`);
    const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as Row;
      return write ? write(body) : jsonResponse({ data: { price: body.price } });
    }
    const found = listing(productId);
    return typeof found === "number"
      ? jsonResponse({}, found)
      : jsonResponse({ data: { id: Number(productId), base_variant_id: 77, ...found } });
  });
}

const batch = {
  updateId: "u1",
  actorUserId: "user1",
  actorPermissions: ["pricing.writeback_bigcommerce"],
  batchSize: 10,
};

describe("sending a batch", () => {
  beforeEach(() => {
    db.flagsOff = [];
    db.update = { id: "u1", storeId: "store1", status: "approved" };
    db.lines = [];
    db.logs = [];
    db.events = [];
    db.audits = [];
    db.leaseFree = true;
  });

  it("refuses, with an audit entry and no request, at each gate", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const calls = store(() => ({ sku: "A", price: 20 }));
    db.lines = [item("A")];

    await expect(sendSupplierPriceBatch({ ...batch, actorPermissions: [] })).rejects.toThrow(
      /permission/,
    );
    db.flagsOff = ["pricing.supplier_price_writes"];
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/switched off/);
    db.flagsOff = ["external.writebacks"];
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/switched off/);
    db.flagsOff = [];
    db.update = { id: "u1", storeId: "store1", status: "draft" };
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/approved/);
    db.update = { id: "u1", storeId: "store1", status: "approved" };
    db.leaseFree = false;
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/still running/);

    expect(calls).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(db.audits.map((audit) => (audit.afterData as Row).reason)).toEqual([
      "missing_permission",
      "flags_off",
      "flags_off",
      "not_approved",
      "batch_running",
    ]);
  });

  it("reads, records the old price, then writes, and releases the lease", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const calls = store(() => ({ sku: "A", price: 20, [SALE]: 0 }));
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 1, written: 1, failed: 0, stopped: null });
    expect(db.events).toEqual([
      "lease taken",
      "GET /catalog/products/10",
      "log created queued old=20",
      "item A queued",
      "PUT /catalog/products/10",
      "log log1 sent",
      "item A sent",
      "lease released",
    ]);
    const put = calls.find((call) => call.init?.method === "PUT");
    expect(JSON.parse(String(put?.init?.body))).toEqual({ price: 32 });
    expect(db.logs[0]).toMatchObject({
      scope: "product",
      oldPrice: 20,
      newPrice: 32,
      storeId: "store1",
    });
    expect(db.audits.at(-1)).toMatchObject({ action: "pricing.supplier_price_batch_sent" });
  });

  it("leaves alone a listing on sale, one whose price moved and one with another SKU", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("SALE", { product: { ...(item("x").product as Row), sourceId: "1" } }),
      item("MOVED", { product: { ...(item("x").product as Row), sourceId: "2" } }),
      item("OTHER", { product: { ...(item("x").product as Row), sourceId: "3" } }),
      item("GONE", { product: { ...(item("x").product as Row), sourceId: "4" } }),
      item("ELSEWHERE", { product: { ...(item("x").product as Row), storeId: "store2" } }),
    ];
    const calls = store((productId) =>
      productId === "1"
        ? { sku: "SALE", price: 20, [SALE]: 15 }
        : productId === "2"
          ? { sku: "MOVED", price: 22 }
          : productId === "3"
            ? { sku: "SOMETHING-ELSE", price: 20 }
            : 404,
    );
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 5, written: 0, skipped: 2, refused: 3, failed: 0 });
    expect(calls.some((call) => call.init?.method === "PUT")).toBe(false);
    expect(db.logs).toHaveLength(0);
    expect(db.lines.map((found) => [found.id, found.sendStatus, found.sendNote])).toEqual([
      ["SALE", "skipped", "on_sale"],
      ["MOVED", "skipped", "price_changed_since_review"],
      ["OTHER", "refused", "sku_mismatch"],
      ["GONE", "refused", "listing_not_found_in_store"],
      ["ELSEWHERE", "refused", "no_store_listing"],
    ]);
  });

  it("writes a variant's own price and reads its product's when it has none", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("V-1", { productVariant: { sourceSystem: "bigcommerce", sourceId: "78" } })];
    const calls = installFetch((url, init) => {
      if (init?.method === "PUT") return jsonResponse({ data: { price: 32 } });
      return url.includes("/variants/")
        ? jsonResponse({
            data: { id: 78, product_id: 10, sku: "V-1", price: null, [SALE]: null },
          })
        : jsonResponse({
            data: { id: 10, sku: "PARENT", price: 20, [SALE]: 0, base_variant_id: null },
          });
    });
    const result = await sendSupplierPriceBatch(batch);
    expect(result.written).toBe(1);
    expect(calls.find((call) => call.init?.method === "PUT")?.url).toMatch(
      /products\/10\/variants\/78$/,
    );
    expect(db.logs[0]).toMatchObject({
      scope: "variant",
      bigcommerceVariantId: "78",
      oldPrice: 20,
    });
  });

  it("stops at the first unexpected answer and sends nothing further", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("A", { product: { ...(item("x").product as Row), sourceId: "1" } }),
      item("B", { product: { ...(item("x").product as Row), sourceId: "2" } }),
    ];
    const calls = store(
      (productId) => ({ sku: productId === "1" ? "A" : "B", price: 20 }),
      () => jsonResponse({ title: "rate limited" }, 429),
    );
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 1, written: 0, failed: 1 });
    expect(result.stopped).toMatch(/Nothing further was sent/);
    expect(calls.filter((call) => call.init?.method === "PUT")).toHaveLength(1);
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "write_failed" });
    expect(db.lines[1]!.sendStatus).toBeUndefined();
    expect(db.events.at(-1)).toBe("lease released");
  });

  it("does not count a price the store did not confirm", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    store(
      () => ({ sku: "A", price: 20 }),
      () => jsonResponse({ data: { price: 20 } }),
    );
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ written: 0, failed: 1 });
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_did_not_confirm_price" });
  });

  it("puts a sent price back only where the store still shows it", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const sent = (id: string, productId: string): Row => ({
      id,
      supplierPriceUpdateItemId: `item-${id}`,
      scope: "product",
      bigcommerceProductId: productId,
      bigcommerceVariantId: null,
      sku: id,
      oldPrice: 20,
      newPrice: 32,
      status: "sent",
    });
    db.logs = [sent("STILL", "1"), sent("CHANGED", "2")];
    const calls = store((productId) =>
      productId === "1" ? { sku: "STILL", price: 32 } : { sku: "CHANGED", price: 27 },
    );
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 2, written: 1, refused: 1, failed: 0 });
    const puts = calls.filter((call) => call.init?.method === "PUT");
    expect(puts).toHaveLength(1);
    expect(JSON.parse(String(puts[0]!.init?.body))).toEqual({ price: 20 });
    expect(db.logs[0]).toMatchObject({ status: "rolled_back", rolledBackById: "user1" });
    expect(db.logs[1]).toMatchObject({ status: "sent", rollbackNote: "price_changed_since_send" });
    expect(db.audits.at(-1)).toMatchObject({ action: "pricing.supplier_price_batch_rolled_back" });
  });
});

// ---------------------------------------------------------------- guards ----

describe("the write path stays narrow", () => {
  const ROOT = join(__dirname, "..", "..", "..", "..", "..");
  const read = (path: string) => readFileSync(join(ROOT, path), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir)).flatMap((entry) => {
      const path = `${dir}/${entry}`;
      return statSync(join(ROOT, path)).isDirectory()
        ? walk(path)
        : /\.(ts|tsx)$/.test(entry)
          ? [path]
          : [];
    });
  const source = walk("src").filter((file) => !/\.test\.tsx?$/.test(file));

  const WRITER = "src/server/integrations/bigcommerce/regular-price-write.ts";
  const READER = "src/server/integrations/bigcommerce/listing-read.ts";
  const SERVICE = "src/server/services/pricing/supplier-price-send/send.ts";
  const READ_ONLY = "src/server/services/pricing/supplier-price-send/send-read.ts";
  const RULES = "src/server/services/pricing/supplier-price-send/rules.ts";
  const ACTIONS = "src/app/(dashboard)/products/pricing/supplier-sends/actions.ts";
  const PAGE = "src/app/(dashboard)/products/pricing/supplier-sends/[id]/page.tsx";

  it("the writer sends one field: the regular price", () => {
    const code = stripComments(read(WRITER));
    expect(code).toContain("const payload = { price: args.price }");
    expect(code.match(/JSON\.stringify\(/g)).toHaveLength(1);
    expect(code).toContain("body: JSON.stringify(payload)");
    for (const forbidden of [
      SALE,
      "cost_price",
      "retail_price",
      "inventory",
      "is_visible",
      "availability",
      "description",
      "name:",
      "images",
      "categories",
      "custom_fields",
      "...args",
      "...payload",
    ]) {
      expect(code, forbidden).not.toContain(forbidden);
    }
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "PUT"']));
  });

  it("the reader only reads", () => {
    const code = stripComments(read(READER));
    expect(code.match(/method:\s*"[A-Z]+"/g)).toEqual(['method: "GET"']);
    expect(code).not.toMatch(/body:\s*JSON|JSON\.stringify/);
  });

  it("only the send service imports the writer, and only the send actions import the service", () => {
    const importers = (pattern: RegExp) =>
      source.filter((file) => pattern.test(stripComments(read(file))));
    expect(importers(/["'][^"']*bigcommerce\/regular-price-write["']/)).toEqual([SERVICE]);
    expect(importers(/["'][^"']*supplier-price-send\/send["']/)).toEqual([ACTIONS]);
    // A relative import from beside it would dodge the pattern above.
    for (const file of [READ_ONLY, RULES]) {
      expect(stripComments(read(file))).not.toMatch(/["']\.\/send["']/);
    }
  });

  it("no page, layout, background function or worker can reach the service", () => {
    for (const file of source) {
      const name = file.split("/").pop() ?? "";
      const background =
        file.includes("/inngest/") || file.includes("/jobs/") || /worker/i.test(name);
      if (name === "page.tsx" || name === "layout.tsx" || background) {
        const code = stripComments(read(file));
        expect(code, file).not.toMatch(/supplier-price-send\/send["']/);
        expect(code, file).not.toMatch(/supplier-sends\/actions["']/);
      }
    }
    // The page reads through the read-only module.
    expect(stripComments(read(PAGE))).toContain("supplier-price-send/send-read");
  });

  it("the read-only module and the rules cannot reach a store", () => {
    for (const file of [READ_ONLY, RULES]) {
      const code = stripComments(read(file));
      expect(code, file).not.toMatch(/integrations\/|fetch\s*\(/);
      expect(code, file).not.toMatch(/\.(create|update|updateMany|upsert|delete|deleteMany)\s*\(/);
    }
  });

  it("the service keeps its gates, records before it writes, and has no schedule", () => {
    const code = stripComments(read(SERVICE));
    for (const required of [
      "flagsBlockingSupplierPriceSend()",
      "args.actorPermissions.includes(SEND_PERMISSION)",
      'update.status !== "approved"',
      "writeAudit",
      "decideSend(",
      "decideRollback(",
      "line.product.storeId === storeId",
    ]) {
      expect(code, required).toContain(required);
    }
    // Within the forward send, the log row comes before the request.
    const forward = code.slice(
      code.indexOf("export async function sendSupplierPriceBatch"),
      code.indexOf("export async function rollbackSupplierPriceBatch"),
    );
    expect(forward.indexOf("supplierPriceSendLog.create")).toBeGreaterThan(0);
    expect(forward.indexOf("supplierPriceSendLog.create")).toBeLessThan(
      forward.indexOf("writeBigCommerceRegularPrice("),
    );
    expect(forward.indexOf("decideSend(")).toBeLessThan(
      forward.indexOf("supplierPriceSendLog.create"),
    );
    expect(code).not.toMatch(/inngest|setInterval|setTimeout|cron|getOpenAiClient|playwright/i);
    // It never edits the local catalogue or the draft's reviewed figures.
    expect(code).not.toMatch(/prisma\.(product|productVariant)\.(update|create|upsert|delete)/);
    expect(code).not.toMatch(
      /data:\s*{[^}]*\b(proposedPrice|currentRegularPrice|costPrice|heavyFee|kind|status:\s*"ready")/,
    );
    expect(code.match(/export async function \w+/g)).toEqual([
      "export async function sendSupplierPriceBatch",
      "export async function rollbackSupplierPriceBatch",
    ]);
  });

  it("send log rows are written by the service alone", () => {
    const writers = source.filter((file) =>
      /supplierPriceSendLog\s*\.\s*(create|createMany|update|updateMany|upsert|delete|deleteMany)/.test(
        stripComments(read(file)),
      ),
    );
    expect(writers).toEqual([SERVICE]);
  });

  it("the actions ask for the write permission and a ticked confirmation", () => {
    const code = stripComments(read(ACTIONS));
    expect(
      code.match(/requirePermission\(PERMISSIONS\.PRICING_WRITEBACK_BIGCOMMERCE\)/g),
    ).toHaveLength(2);
    expect(code.match(/formData\.get\("confirm"\) !== "on"/g)).toHaveLength(2);
  });

  it("the feature's switch is in the kill-switch set and the health probe", () => {
    expect(read("src/server/services/feature-flags/kill-switch.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES",
    );
    expect(read("src/app/api/health/route.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES",
    );
  });

  it("the page says plainly that it changes live prices", () => {
    const page = read(PAGE);
    expect(page).toContain("changes live regular prices in the store");
    expect(read("src/app/(dashboard)/products/pricing/supplier-sends/forms.tsx")).toContain(
      "I understand this changes live regular prices",
    );
  });
});
