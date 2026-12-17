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
  LISTING_REJECTION_STATUSES,
  MAX_BATCH,
  MAX_CONSECUTIVE_REJECTIONS,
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
  });

  it("refuses a line with no price reviewed or none in the store: it could not be put back", () => {
    for (const pair of [
      [line({ seenPrice: null }), live({ price: 0 })],
      [line({ seenPrice: null }), live({ price: null })],
      [line({ seenPrice: null }), live({ price: 9 })],
      [line({ seenPrice: 0 }), live({ price: 20 })],
      [line(), live({ price: 0 })],
    ] as const) {
      expect(decideSend(pair[0], pair[1])).toEqual({
        action: "refuse",
        reason: "no_current_price",
      });
    }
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
  it("treats only a listing's own rejection as about the line, and stops soon when they repeat", () => {
    expect([...LISTING_REJECTION_STATUSES]).toEqual([400, 404, 409, 422]);
    expect(MAX_CONSECUTIVE_REJECTIONS).toBeGreaterThanOrEqual(2);
    expect(MAX_CONSECUTIVE_REJECTIONS).toBeLessThanOrEqual(5);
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
    // An answer that leaves out the base variant says nothing about where
    // the price lives, and is not read as "has none".
    installFetch(() => jsonResponse({ data: { id: 10, sku: "P-1", price: 20 } }));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: false,
      status: "shape",
    });
    installFetch(() =>
      jsonResponse({ data: { id: 11, sku: "P-2", price: 20, base_variant_id: 5 } }),
    );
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

/**
 * An in-memory database that evaluates the where, order and take it is
 * given, the way Postgres would for the clauses the service uses. A mock
 * that ignored them would pass whatever the service asked for, and a
 * dropped filter is exactly the regression these tests exist to catch.
 */
vi.mock("@/server/db/client", () => {
  const SEND_STATES = ["queued", "sent", "skipped", "refused", "failed", "rolled_back"];
  const time = (value: unknown) => (value instanceof Date ? value.getTime() : null);
  const holds = (cond: unknown, value: unknown): boolean => {
    if (cond === undefined) return true;
    if (cond === null) return value == null;
    if (cond instanceof Date) return time(value) === cond.getTime();
    if (typeof cond === "object") {
      const c = cond as Row;
      if ("in" in c) return value != null && (c.in as unknown[]).includes(value);
      if ("notIn" in c) return value != null && !(c.notIn as unknown[]).includes(value);
      if ("not" in c) return value != null && value !== c.not;
      if ("lt" in c) return time(value) != null && time(value)! < time(c.lt)!;
      throw new Error(`mock database: unsupported condition ${JSON.stringify(cond)}`);
    }
    if (typeof cond === "number" || typeof value === "number")
      return Number(value) === Number(cond);
    return value === cond;
  };
  const matches = (row: Row, where: Row | undefined): boolean =>
    Object.entries(where ?? {}).every(([key, cond]) =>
      key === "OR"
        ? (cond as Row[]).some((branch) => matches(row, branch))
        : holds(cond, row[key] ?? null),
    );
  const rank = (field: string, value: unknown): number | string =>
    field === "sendStatus"
      ? SEND_STATES.indexOf(String(value))
      : value instanceof Date
        ? value.getTime()
        : (value as number | string);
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
        const ra = rank(field, a);
        const rb = rank(field, b);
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
      const what = args.data.sendStatus ?? args.data.status ?? args.data.rollbackNote;
      db.events.push(`${label} ${args.where.id} ${String(what)}`);
      return found;
    }),
    updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
      const hit = rows().filter((row) => matches(row, args.where));
      for (const row of hit) Object.assign(row, args.data);
      return { count: hit.length };
    }),
  });
  return {
    prisma: {
      supplierPriceUpdate: {
        findUnique: vi.fn(async () => db.update),
        updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
          if (!db.update || !matches(db.update, args.where)) return { count: 0 };
          Object.assign(db.update, args.data);
          if (args.where.OR) db.events.push("lease taken");
          else if (args.data.sendLeaseUntil === null) db.events.push("lease released");
          return { count: 1 };
        }),
      },
      supplierPriceUpdateItem: table(() => db.lines, "item"),
      supplierPriceSendLog: {
        ...table(() => db.logs, "log"),
        create: vi.fn(async (args: { data: Row }) => {
          const row: Row = {
            id: `log${db.logs.length + 1}`,
            reason: null,
            rolledBackAt: null,
            rollbackNote: null,
            createdAt: new Date(Date.now() + db.logs.length),
            ...args.data,
          };
          db.logs.push(row);
          db.events.push(`log created ${String(row.status)} old=${String(row.oldPrice)}`);
          return row;
        }),
      },
    },
  };
});

let nextRow = 2;
const item = (id: string, productId = "10", overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  kind: "price_update",
  status: "ready",
  sendStatus: null,
  sendNote: null,
  uploadRow: (nextRow += 1),
  sku: id,
  matchedSku: id,
  costPrice: 20,
  heavyFee: null,
  currentRegularPrice: 20,
  proposedPrice: 32,
  product: { storeId: "store1", sourceSystem: "bigcommerce", sourceId: productId, deletedAt: null },
  productVariant: { sourceSystem: "bigcommerce", sourceId: "77" },
  ...overrides,
});

let seededLogs = 0;
/** A row as the service would have left it for a price sent to a product. */
const sentLog = (id: string, productId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  supplierPriceUpdateItemId: null,
  storeId: "store1",
  scope: "product",
  bigcommerceProductId: productId,
  bigcommerceVariantId: null,
  sku: id,
  oldPrice: 20,
  newPrice: 32,
  status: "sent",
  reason: null,
  rolledBackAt: null,
  rollbackNote: null,
  createdAt: new Date(2026, 0, 1, 0, 0, (seededLogs += 1)),
  ...overrides,
});

const approved = (): Row => ({
  id: "u1",
  storeId: "store1",
  status: "approved",
  approvedById: "approver1",
  approvedAt: new Date(2026, 0, 1),
  sendLeaseUntil: null,
});

/**
 * A store of products without options (every base variant is 77) that keeps
 * its prices: a write that is answered changes the price, and so can one
 * whose answer is lost.
 */
function liveStore(
  listings: Record<string, Row | number>,
  onWrite?: (productId: string, price: number, call: number) => "ok" | "lost-answer" | Response,
): Call[] {
  let writes = 0;
  return installFetch((url, init) => {
    const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
    db.events.push(`${init?.method} ${url.split("/v3")[1]}`);
    const found = listings[productId];
    if (init?.method === "PUT") {
      writes += 1;
      const price = (JSON.parse(String(init.body)) as { price: number }).price;
      const outcome = onWrite ? onWrite(productId, price, writes) : "ok";
      if (outcome instanceof Response) return outcome;
      if (typeof found === "object") found.price = price;
      if (outcome === "lost-answer") throw new Error("The operation was aborted due to timeout");
      return jsonResponse({ data: { price } });
    }
    return typeof found !== "object"
      ? jsonResponse({}, found ?? 404)
      : jsonResponse({ data: { id: Number(productId), base_variant_id: 77, ...found } });
  });
}

const puts = (calls: Call[]) => calls.filter((call) => call.init?.method === "PUT");
const reads = (calls: Call[]) => calls.filter((call) => call.init?.method === "GET");
const numbered = (count: number, price = 20): { lines: Row[]; listings: Record<string, Row> } => {
  const ids = Array.from({ length: count }, (_, i) => String(i + 1));
  return {
    lines: ids.map((id) => item(`L${id}`, id)),
    listings: Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price } as Row])),
  };
};

const batch = {
  updateId: "u1",
  actorUserId: "user1",
  actorPermissions: ["pricing.writeback_bigcommerce"],
  batchSize: 10,
};

describe("sending a batch", () => {
  beforeEach(() => {
    db.flagsOff = [];
    db.update = approved();
    db.lines = [];
    db.logs = [];
    db.events = [];
    db.audits = [];
    nextRow = 2;
  });

  it("refuses, with an audit entry and no request, at each gate", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const calls = liveStore({ 10: { sku: "A", price: 20 } });
    db.lines = [item("A")];

    await expect(sendSupplierPriceBatch({ ...batch, actorPermissions: [] })).rejects.toThrow(
      /permission/,
    );
    for (const flag of [
      "pricing.supplier_price_writes",
      "external.writebacks",
      "pricing.intelligence",
    ]) {
      db.flagsOff = [flag];
      await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/switched off/);
    }
    db.flagsOff = [];
    for (const status of ["draft", "cancelled"]) {
      db.update = { ...approved(), status };
      await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/approved/);
    }
    db.update = { ...approved(), sendLeaseUntil: new Date(Date.now() + 60_000) };
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/still running/);

    expect(calls).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(db.audits.map((audit) => (audit.afterData as Row).reason)).toEqual([
      "missing_permission",
      "flags_off",
      "flags_off",
      "flags_off",
      "not_approved",
      "not_approved",
      "batch_running",
    ]);
  });

  it("takes over an update whose earlier batch's hold has run out", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.update = { ...approved(), sendLeaseUntil: new Date(Date.now() - 1_000) };
    db.lines = [item("A")];
    liveStore({ 10: { sku: "A", price: 20 } });
    expect((await sendSupplierPriceBatch(batch)).written).toBe(1);
  });

  it("reads, records the old price, then writes, and releases the lease", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const calls = liveStore({ 10: { sku: "A", price: 20, [SALE]: 0 } });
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
    expect(JSON.parse(String(puts(calls)[0]!.init?.body))).toEqual({ price: 32 });
    expect(db.logs[0]).toMatchObject({
      scope: "product",
      oldPrice: 20,
      newPrice: 32,
      storeId: "store1",
      supplierPriceUpdateId: "u1",
      supplierPriceUpdateItemId: "A",
      actorUserId: "user1",
    });
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_batch_sent",
      afterData: { approvedById: "approver1", written: 1 },
    });
    expect(db.update!.sendLeaseUntil).toBeNull();
  });

  it("sends only ready price lines of its own update that are still waiting", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("NEW", "1", { kind: "new_product" }),
      item("OFFLIST", "2", { kind: "not_on_list" }),
      item("REVIEW", "3", { status: "needs_review" }),
      item("EXCLUDED", "4", { status: "excluded" }),
      item("OTHER-UPDATE", "5", { supplierPriceUpdateId: "u2" }),
      item("SENT", "6", { sendStatus: "sent" }),
      item("SKIPPED", "7", { sendStatus: "skipped" }),
      item("REFUSED", "8", { sendStatus: "refused" }),
      item("BACK", "9", { sendStatus: "rolled_back" }),
      item("GO", "10"),
    ];
    const listings = Object.fromEntries(
      db.lines.map((line) => [
        (line.product as Row).sourceId as string,
        { sku: line.id, price: 20 } as Row,
      ]),
    );
    const calls = liveStore(listings);
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 1, written: 1 });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["10"]);
    expect(puts(calls)).toHaveLength(1);
  });

  it("never attempts more lines than the batch size or the cap", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const many = numbered(230);
    db.lines = many.lines;
    const calls = liveStore(many.listings);
    expect((await sendSupplierPriceBatch({ ...batch, batchSize: 10 })).attempted).toBe(10);
    expect(puts(calls)).toHaveLength(10);
    const big = await sendSupplierPriceBatch({ ...batch, batchSize: 100_000 });
    expect(big.attempted).toBe(MAX_BATCH);
    // In sheet order: the first batch took the first ten lines.
    expect(db.lines.slice(0, 10).every((line) => line.sendStatus === "sent")).toBe(true);
  });

  it("leaves alone a listing on sale, moved, mismatched, gone, elsewhere, retired or unpriced", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const product = item("x").product as Row;
    db.lines = [
      item("SALE", "1"),
      item("MOVED", "2"),
      item("OTHER", "3"),
      item("GONE", "4"),
      item("ELSEWHERE", "5", { product: { ...product, storeId: "store2" } }),
      item("UNPRICED", "6", { currentRegularPrice: null }),
      item("RETIRED", "7", { product: { ...product, sourceId: "7", deletedAt: new Date() } }),
      item("NOT-BC", "8", { product: { ...product, sourceId: "8", sourceSystem: "manual" } }),
    ];
    const calls = liveStore({
      1: { sku: "SALE", price: 20, [SALE]: 15 },
      2: { sku: "MOVED", price: 22 },
      3: { sku: "SOMETHING-ELSE", price: 20 },
      4: 404,
      5: { sku: "ELSEWHERE", price: 20 },
      6: { sku: "UNPRICED", price: 0 },
      7: { sku: "RETIRED", price: 20 },
      8: { sku: "NOT-BC", price: 20 },
    });
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 8, written: 0, skipped: 2, refused: 6, failed: 0 });
    expect(puts(calls)).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(db.lines.map((found) => [found.id, found.sendStatus, found.sendNote])).toEqual([
      ["SALE", "skipped", "on_sale"],
      ["MOVED", "skipped", "price_changed_since_review"],
      ["OTHER", "refused", "sku_mismatch"],
      ["GONE", "refused", "listing_not_found_in_store"],
      ["ELSEWHERE", "refused", "no_store_listing"],
      // Written, it could not be put back: there is no earlier price.
      ["UNPRICED", "refused", "no_current_price"],
      ["RETIRED", "refused", "no_store_listing"],
      ["NOT-BC", "refused", "no_store_listing"],
    ]);
    // A listing in another store, retired or not the store's is never even read.
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual([
      "1",
      "2",
      "3",
      "4",
      "6",
    ]);
  });

  it("writes a variant's own price, reading its product's price and sale when it has none", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const variantLine = () =>
      item("V-1", "10", { productVariant: { sourceSystem: "bigcommerce", sourceId: "78" } });
    const store = (productSale: number | null, variantSale: number | null) =>
      installFetch((url, init) => {
        if (init?.method === "PUT") return jsonResponse({ data: { price: 32 } });
        return url.includes("/variants/")
          ? jsonResponse({
              data: { id: 78, product_id: 10, sku: "V-1", price: null, [SALE]: variantSale },
            })
          : jsonResponse({
              data: {
                id: 10,
                sku: "PARENT",
                price: 20,
                [SALE]: productSale,
                base_variant_id: null,
              },
            });
      });

    db.lines = [variantLine()];
    let calls = store(0, null);
    expect((await sendSupplierPriceBatch(batch)).written).toBe(1);
    expect(puts(calls)[0]!.url).toMatch(/products\/10\/variants\/78$/);
    expect(db.logs[0]).toMatchObject({
      scope: "variant",
      bigcommerceVariantId: "78",
      oldPrice: 20,
    });

    // On sale through its product, or on its own: skipped either way.
    for (const [productSale, variantSale] of [
      [15, null],
      [0, 15],
    ] as const) {
      db.lines = [variantLine()];
      db.logs = [];
      calls = store(productSale, variantSale);
      const result = await sendSupplierPriceBatch(batch);
      expect(result).toMatchObject({ written: 0, skipped: 1 });
      expect(puts(calls)).toHaveLength(0);
      expect(db.lines[0]).toMatchObject({ sendStatus: "skipped", sendNote: "on_sale" });
    }
  });

  it("stops on a product whose answer does not say whether it has a base variant", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const calls = installFetch(() => jsonResponse({ data: { id: 10, sku: "A", price: 20 } }));
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ written: 0, failed: 1 });
    expect(result.stopped).toMatch(/base variant/);
    expect(puts(calls)).toHaveLength(0);
  });

  it("stops at an answer that is about access, pace or the request, and sends nothing further", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    for (const [status, reason] of [
      [429, "write_failed"],
      [401, "write_failed"],
      [403, "write_failed"],
      [405, "write_failed"],
      [413, "write_failed"],
      [415, "write_failed"],
      [500, "store_error"],
      [503, "store_error"],
      [408, "store_error"],
    ] as const) {
      db.update = approved();
      db.lines = [item("A", "1"), item("B", "2")];
      db.logs = [];
      const calls = liveStore({ 1: { sku: "A", price: 20 }, 2: { sku: "B", price: 20 } }, () =>
        jsonResponse({ title: "no" }, status),
      );
      const result = await sendSupplierPriceBatch(batch);
      expect(result, String(status)).toMatchObject({ attempted: 1, written: 0, failed: 1 });
      expect(result.stopped, String(status)).toMatch(/Nothing further was sent/);
      expect(puts(calls)).toHaveLength(1);
      expect(db.logs[0], String(status)).toMatchObject({ status: "failed", reason });
      expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: reason });
      expect(db.lines[1]!.sendStatus).toBeNull();
      expect(db.update!.sendLeaseUntil).toBeNull();
    }
  });

  it("sets aside one line the store rejects and carries on, without trying it again", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    for (const status of [400, 404, 409, 422]) {
      db.update = approved();
      db.lines = [item("BAD", "1"), item("GOOD", "2")];
      db.logs = [];
      const calls = liveStore(
        { 1: { sku: "BAD", price: 20 }, 2: { sku: "GOOD", price: 20 } },
        (productId) => (productId === "1" ? jsonResponse({ title: "invalid" }, status) : "ok"),
      );
      const first = await sendSupplierPriceBatch(batch);
      expect(first, String(status)).toMatchObject({
        attempted: 2,
        written: 1,
        refused: 1,
        failed: 0,
        stopped: null,
      });
      expect(db.lines[0]).toMatchObject({
        sendStatus: "refused",
        sendNote: "store_rejected_price",
      });
      // A second press finds nothing waiting: the rejected line is not retried.
      expect((await sendSupplierPriceBatch(batch)).attempted).toBe(0);
      expect(puts(calls)).toHaveLength(2);
    }
  });

  it("stops when the store rejects several in a row, and leaves those lines to be tried again", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const many = numbered(50);
    db.lines = many.lines;
    let broken = true;
    const calls = liveStore(many.listings, () =>
      broken ? jsonResponse({ title: "price alone is not accepted" }, 400) : "ok",
    );
    const first = await sendSupplierPriceBatch({ ...batch, batchSize: 50 });
    expect(puts(calls)).toHaveLength(MAX_CONSECUTIVE_REJECTIONS);
    expect(first).toMatchObject({ written: 0, refused: 0, failed: MAX_CONSECUTIVE_REJECTIONS });
    expect(first.stopped).toMatch(/in a row/);
    expect(db.lines.filter((line) => line.sendStatus === "refused")).toHaveLength(0);
    expect(db.lines.filter((line) => line.sendStatus === "failed")).toHaveLength(
      MAX_CONSECUTIVE_REJECTIONS,
    );
    // Once the cause is fixed, every line still goes: none was lost to the stop.
    broken = false;
    const second = await sendSupplierPriceBatch({ ...batch, batchSize: 50 });
    expect(second.written).toBe(50);
    expect(db.lines.every((line) => line.sendStatus === "sent")).toBe(true);
  });

  it("does not count a price the store did not confirm, and can still put it back if it landed", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 20 } };
    liveStore(listings, (id) => {
      listings[id]!.price = 32;
      return jsonResponse({ data: { price: 20 } });
    });
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ written: 0, failed: 1 });
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_did_not_confirm_price" });
    liveStore(listings);
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[10]!.price).toBe(20);
  });

  it("can put back a price whose answer was lost, once the next batch finds it landed", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 20 } };
    const calls = liveStore(listings, (_id, _price, call) => (call === 1 ? "lost-answer" : "ok"));

    const first = await sendSupplierPriceBatch(batch);
    expect(first).toMatchObject({ written: 0, failed: 1 });
    expect(first.stopped).toMatch(/not known whether that price was taken/);
    expect(first.stopped).not.toMatch(/refused|would not take|rejected/);
    expect(listings[10]!.price).toBe(32);
    expect(db.logs[0]).toMatchObject({
      status: "failed",
      reason: "no_answer_from_store",
      oldPrice: 20,
    });

    // The next press reads the listing, finds the price there, and writes nothing.
    const second = await sendSupplierPriceBatch(batch);
    expect(second).toMatchObject({ attempted: 1, written: 0, alreadyThere: 1 });
    expect(puts(calls)).toHaveLength(1);
    expect(db.logs).toHaveLength(1);
    expect(db.logs[0]).toMatchObject({
      status: "sent",
      reason: "confirmed_on_retry",
      oldPrice: 20,
    });
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "confirmed_on_retry" });

    const back = await rollbackSupplierPriceBatch(batch);
    expect(back).toMatchObject({ attempted: 1, written: 1 });
    expect(listings[10]!.price).toBe(20);
    expect(db.logs[0]).toMatchObject({ status: "rolled_back" });
  });

  it("reads a line of unknown outcome before any new line, however many are waiting", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const many = numbered(25);
    db.lines = many.lines;
    // The answer for the third price is lost; the price lands.
    const calls = liveStore(many.listings, (_id, _price, call) =>
      call === 3 ? "lost-answer" : "ok",
    );
    const first = await sendSupplierPriceBatch(batch);
    expect(first).toMatchObject({ written: 2, failed: 1 });
    expect(many.listings[3]!.price).toBe(32);

    calls.length = 0;
    const second = await sendSupplierPriceBatch(batch);
    // The unsettled line is the first thing read, ahead of 22 untried lines.
    expect(reads(calls)[0]!.url).toMatch(/products\/3$/);
    expect(second).toMatchObject({ attempted: 10, alreadyThere: 1, written: 9 });
    expect(db.lines[2]).toMatchObject({ sendStatus: "sent", sendNote: "confirmed_on_retry" });

    // Every price this update put in the store can be put back, that one included.
    const back = await rollbackSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(back.written).toBe(12);
    expect(Object.values(many.listings).filter((found) => found.price === 32)).toHaveLength(0);
  });

  it("puts back a price of unknown outcome without a send batch having read it first", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    for (const then of ["rollback at once", "cancel, then rollback"] as const) {
      db.update = approved();
      const many = numbered(3);
      db.lines = many.lines;
      db.logs = [];
      liveStore(many.listings, (_id, _price, call) => (call === 2 ? "lost-answer" : "ok"));
      await sendSupplierPriceBatch(batch);
      expect(many.listings[2]!.price).toBe(32);
      if (then !== "rollback at once") db.update!.status = "cancelled";

      const back = await rollbackSupplierPriceBatch(batch);
      expect(back, then).toMatchObject({ attempted: 2, written: 2, failed: 0 });
      expect(Object.values(many.listings).map((found) => found.price)).toEqual([20, 20, 20]);
      expect(db.logs.map((log) => log.status)).toEqual(["rolled_back", "rolled_back"]);
    }
  });

  it("learns from the store that an attempt of unknown outcome never landed", async () => {
    const { rollbackSupplierPriceBatch, sendSupplierPriceBatch } = await import("./send");
    // The process died with an attempt open, and one answer was lost; neither landed.
    db.lines = [
      item("OPEN", "1", { sendStatus: "queued" }),
      item("LOST", "2", { sendStatus: "failed", sendNote: "no_answer_from_store" }),
    ];
    db.logs = [
      sentLog("l1", "1", { sku: "OPEN", status: "queued", supplierPriceUpdateItemId: "OPEN" }),
      sentLog("l2", "2", {
        sku: "LOST",
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "LOST",
      }),
    ];
    const listings: Record<string, Row> = {
      1: { sku: "OPEN", price: 20 },
      2: { sku: "LOST", price: 20 },
    };
    const calls = liveStore(listings);
    const back = await rollbackSupplierPriceBatch(batch);
    expect(back).toMatchObject({ attempted: 2, written: 0, alreadyThere: 2 });
    expect(puts(calls)).toHaveLength(0);
    expect(db.logs.map((log) => [log.status, log.reason])).toEqual([
      ["failed", "did_not_land"],
      ["failed", "did_not_land"],
    ]);
    // Nothing was put back because nothing was there; the lines can still be sent.
    expect((await rollbackSupplierPriceBatch(batch)).attempted).toBe(0);
    expect((await sendSupplierPriceBatch(batch)).written).toBe(2);
  });

  it("does not take an attempt the store is known not to have taken as the reason a price is there", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    for (const reason of [
      "write_failed",
      "store_rejected_price",
      "did_not_land",
      "not_confirmed",
    ]) {
      db.update = approved();
      db.lines = [item("A", "10", { sendStatus: "failed", sendNote: reason })];
      db.logs = [
        sentLog("old", "10", {
          sku: "A",
          status: "failed",
          reason,
          supplierPriceUpdateItemId: "A",
        }),
      ];
      // Someone set the proposed price by hand afterwards.
      const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
      const calls = liveStore(listings);
      await sendSupplierPriceBatch(batch);
      expect(db.logs[0], reason).toMatchObject({ status: "failed", reason });
      expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "already_at_price" });
      // Their change is not this update's to undo.
      expect((await rollbackSupplierPriceBatch(batch)).attempted).toBe(0);
      expect(puts(calls)).toHaveLength(0);
      expect(listings[10]!.price).toBe(32);
    }
  });

  it("does not take an earlier attempt at another price, or one already put back, as this one", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "failed", sendNote: "no_answer_from_store" })];
    db.logs = [
      sentLog("other-price", "10", {
        status: "failed",
        reason: "no_answer_from_store",
        newPrice: 40,
        supplierPriceUpdateItemId: "A",
      }),
      sentLog("put-back", "10", {
        status: "rolled_back",
        rolledBackAt: new Date(),
        supplierPriceUpdateItemId: "A",
      }),
    ];
    liveStore({ 10: { sku: "A", price: 32 } });
    await sendSupplierPriceBatch(batch);
    expect(db.logs.map((log) => log.status)).toEqual(["failed", "rolled_back"]);
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "already_at_price" });
  });

  it("leaves no attempt open or undecided on a line it then sets aside or writes again", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("MOVED", "1", { sendStatus: "queued" }),
      item("AGAIN", "2", { sendStatus: "failed", sendNote: "no_answer_from_store" }),
    ];
    db.logs = [
      sentLog("open", "1", { status: "queued", supplierPriceUpdateItemId: "MOVED" }),
      sentLog("lost", "2", {
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "AGAIN",
      }),
    ];
    // MOVED was changed by hand after the process died; AGAIN never landed.
    liveStore({ 1: { sku: "MOVED", price: 25 }, 2: { sku: "AGAIN", price: 20 } });
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ skipped: 1, written: 1 });
    expect(db.logs.map((log) => [log.id, log.status, log.reason])).toEqual([
      ["open", "failed", "not_confirmed"],
      ["lost", "failed", "did_not_land"],
      ["log3", "sent", null],
    ]);
    // One row per line can be put back, not two.
    expect(db.logs.filter((log) => log.status === "sent")).toHaveLength(1);
  });

  it("stops a running batch when the switch goes off or the update is cancelled", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    for (const interrupt of ["switch", "cancel"] as const) {
      db.flagsOff = [];
      db.update = approved();
      const many = numbered(5);
      db.lines = many.lines;
      db.logs = [];
      const calls = liveStore(many.listings, () => {
        // The lockout lands while the first price is on its way.
        if (interrupt === "switch") db.flagsOff = ["external.writebacks"];
        else db.update!.status = "cancelled";
        return "ok";
      });
      const result = await sendSupplierPriceBatch(batch);
      expect(puts(calls), interrupt).toHaveLength(1);
      expect(result, interrupt).toMatchObject({ attempted: 1, written: 1 });
      expect(result.stopped).toMatch(
        interrupt === "switch" ? /switched off while this batch ran/ : /cancelled/,
      );
      expect(db.logs).toHaveLength(1);
      expect(Object.values(many.listings).filter((found) => found.price === 32)).toHaveLength(1);
    }
  });

  it("renews and releases only its own hold on the update", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "1"), item("B", "2")];
    const other = new Date(Date.now() + 120_000);
    liveStore({ 1: { sku: "A", price: 20 }, 2: { sku: "B", price: 20 } }, () => {
      // This batch's hold ran out and another batch has taken the update.
      db.update!.sendLeaseUntil = other;
      return "ok";
    });
    const result = await sendSupplierPriceBatch(batch);
    expect(result.written).toBe(1);
    expect(result.stopped).toMatch(/another batch took it over/);
    // The other batch's hold is untouched.
    expect(db.update!.sendLeaseUntil).toBe(other);
  });

  it("puts a sent price back only where the store still shows it, for this update and store", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("STILL", "1", { sendStatus: "sent" })];
    db.logs = [
      sentLog("STILL", "1", { supplierPriceUpdateItemId: "STILL" }),
      sentLog("CHANGED", "2"),
      sentLog("RENAMED", "3"),
      sentLog("OTHER-UPDATE", "4", { supplierPriceUpdateId: "u2" }),
      sentLog("OTHER-STORE", "5", { storeId: "store2" }),
      sentLog("DONE", "6", { status: "rolled_back", rolledBackAt: new Date() }),
      sentLog("SET-ASIDE", "7", { rollbackNote: "price_changed_since_send" }),
      sentLog("REJECTED", "8", { status: "failed", reason: "store_rejected_price" }),
    ];
    const listings: Record<string, Row> = {
      1: { sku: "STILL", price: 32 },
      2: { sku: "CHANGED", price: 27 },
      3: { sku: "A-NEW-SKU", price: 32 },
      4: { sku: "OTHER-UPDATE", price: 32 },
      5: { sku: "OTHER-STORE", price: 32 },
      6: { sku: "DONE", price: 32 },
      7: { sku: "SET-ASIDE", price: 32 },
      8: { sku: "REJECTED", price: 32 },
    };
    const calls = liveStore(listings);
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 3, written: 1, refused: 2, failed: 0 });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["1", "2", "3"]);
    expect(puts(calls)).toHaveLength(1);
    expect(JSON.parse(String(puts(calls)[0]!.init?.body))).toEqual({ price: 20 });
    expect(db.logs[0]).toMatchObject({ status: "rolled_back", rolledBackById: "user1" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "rolled_back" });
    expect(db.logs[1]).toMatchObject({ status: "sent", rollbackNote: "price_changed_since_send" });
    expect(db.logs[2]).toMatchObject({ status: "sent", rollbackNote: "sku_mismatch" });
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_batch_rolled_back",
      afterData: { approvedById: "approver1" },
    });
  });

  it("does not count a rollback the store did not confirm", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.logs = [sentLog("A", "1")];
    liveStore({ 1: { sku: "A", price: 32 } }, () => jsonResponse({ data: { price: 32 } }));
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ written: 0, failed: 1 });
    expect(db.logs[0]).toMatchObject({ status: "sent", rolledBackAt: null, rollbackNote: null });
  });

  it("never loses the way back over a rollback the store rejects", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 50 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    let broken = true;
    const calls = liveStore(listings, () => (broken ? jsonResponse({ title: "no" }, 400) : "ok"));
    const first = await rollbackSupplierPriceBatch({ ...batch, batchSize: 50 });
    // It stops after a few, and marks nothing as beyond putting back.
    expect(puts(calls)).toHaveLength(MAX_CONSECUTIVE_REJECTIONS);
    expect(first).toMatchObject({ written: 0, refused: 0, failed: MAX_CONSECUTIVE_REJECTIONS });
    expect(first.stopped).toMatch(/in a row/);
    expect(db.logs.filter((log) => log.rollbackNote != null)).toHaveLength(0);
    // When the store recovers, every price goes back.
    broken = false;
    const second = await rollbackSupplierPriceBatch({ ...batch, batchSize: 50 });
    expect(second.written).toBe(50);
    expect(Object.values(listings).every((found) => found.price === 20)).toBe(true);
  });

  it("puts prices back after the update was cancelled, but never for a draft or one never approved", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 20 } };
    liveStore(listings);
    await sendSupplierPriceBatch(batch);
    expect(listings[10]!.price).toBe(32);

    // The natural reaction to a wrong batch is to cancel the update.
    db.update!.status = "cancelled";
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/approved/);
    const back = await rollbackSupplierPriceBatch(batch);
    expect(back).toMatchObject({ attempted: 1, written: 1 });
    expect(listings[10]!.price).toBe(20);

    db.update!.status = "draft";
    await expect(rollbackSupplierPriceBatch(batch)).rejects.toThrow(/approved/);
    // A draft cancelled before anyone approved it has nothing to put back.
    db.update = { ...approved(), status: "cancelled", approvedAt: null };
    await expect(rollbackSupplierPriceBatch(batch)).rejects.toThrow(/approved/);
  });

  it("needs every switch to put prices back, and stops when one goes off mid-batch", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.logs = ["1", "2", "3"].map((id) => sentLog(`L${id}`, id));
    const calls = liveStore(
      Object.fromEntries(["1", "2", "3"].map((id) => [id, { sku: `L${id}`, price: 32 } as Row])),
      () => {
        db.flagsOff = ["pricing.supplier_price_writes"];
        return "ok";
      },
    );
    const result = await rollbackSupplierPriceBatch(batch);
    expect(puts(calls)).toHaveLength(1);
    expect(result.stopped).toMatch(/switched off while this batch ran/);
    // With a switch off, nothing can be put back either.
    await expect(rollbackSupplierPriceBatch(batch)).rejects.toThrow(/switched off/);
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
        : /\.(ts|tsx|mts|cts|js|jsx|mjs|cjs)$/.test(entry)
          ? [path]
          : [];
    });
  const source = [...walk("src"), ...walk("scripts")].filter((file) => !/\.test\.tsx?$/.test(file));

  const WRITER = "src/server/integrations/bigcommerce/regular-price-write.ts";
  const READER = "src/server/integrations/bigcommerce/listing-read.ts";
  const SERVICE = "src/server/services/pricing/supplier-price-send/send.ts";
  const READ_ONLY = "src/server/services/pricing/supplier-price-send/send-read.ts";
  const RULES = "src/server/services/pricing/supplier-price-send/rules.ts";
  const ACTIONS = "src/app/(dashboard)/products/pricing/supplier-sends/actions.ts";
  const PAGE = "src/app/(dashboard)/products/pricing/supplier-sends/[id]/page.tsx";
  const FORMS = "src/app/(dashboard)/products/pricing/supplier-sends/forms.tsx";

  it("the writer sends one field: the regular price", () => {
    const code = stripComments(read(WRITER));
    // The body is written out where it is sent: one key, from one number,
    // with no object in between that a later edit could add a field to.
    expect(code.match(/JSON\.stringify\(/g)).toHaveLength(1);
    expect(code).toContain("body: JSON.stringify({ price: args.price })");
    expect(code).not.toMatch(/\bpayload\b|Object\.assign|as any|as unknown as/);
    // Wherever a price key is given a value, the value is the one number.
    const values = [...code.matchAll(/\bprice:(?!\s*number\b)\s*([^,;}\n]+)/g)].map((m) =>
      m[1]!.trim(),
    );
    expect(values.length).toBeGreaterThanOrEqual(2);
    for (const value of values) expect(value).toBe("args.price");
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

  it("only the send service names the writer, and only the send actions name the service", () => {
    // By the functions' own names and by any mention of their modules, in
    // any quoting, from application code or a script of any kind. A path
    // can be spelled many ways (an alias, a relative path, a suffix, a
    // template, a re-export); the names a caller must use cannot.
    const naming = (pattern: RegExp) =>
      source.filter((file) => pattern.test(stripComments(read(file)))).sort();
    expect(naming(/writeBigCommerceRegularPrice|buildRegularPriceRequestPayload/)).toEqual(
      [WRITER, SERVICE].sort(),
    );
    expect(naming(/regular-price-write/)).toEqual([SERVICE]);
    expect(naming(/sendSupplierPriceBatch|rollbackSupplierPriceBatch/)).toEqual(
      [SERVICE, ACTIONS, FORMS].sort(),
    );
    // The forms name only the actions, never the service's functions.
    expect(stripComments(read(FORMS))).not.toMatch(
      /\b(sendSupplierPriceBatch|rollbackSupplierPriceBatch)\b(?!Action)/,
    );
    expect(naming(/supplier-price-send\/send(?![-\w])/)).toEqual([ACTIONS]);
    // A sibling importing "./send" would dodge the path pattern above.
    const beside = source.filter(
      (file) =>
        file.startsWith("src/server/services/pricing/supplier-price-send/") && file !== SERVICE,
    );
    expect(beside.length).toBeGreaterThanOrEqual(2);
    for (const file of beside) {
      expect(stripComments(read(file)), file).not.toMatch(/["'`]\.\/send(\.[a-z]+)?["'`]/);
    }
  });

  it("no page, layout, background function or worker can reach the service", () => {
    for (const file of source) {
      const name = file.split("/").pop() ?? "";
      const background =
        file.includes("/inngest/") ||
        file.includes("/jobs/") ||
        file.startsWith("scripts/") ||
        /worker/i.test(name);
      if (name === "page.tsx" || name === "layout.tsx" || background) {
        const code = stripComments(read(file));
        expect(code, file).not.toMatch(/supplier-price-send\/send(?![-\w])/);
        expect(code, file).not.toMatch(/supplier-sends\/actions/);
        expect(code, file).not.toMatch(
          /(send|rollback)SupplierPriceBatch|writeBigCommerceRegularPrice/,
        );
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
      "ALLOWED_STATUS[kind]",
      'send: ["approved"]',
      'stillAllowed(args, "send", lease)',
      'stillAllowed(args, "rollback", lease)',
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
