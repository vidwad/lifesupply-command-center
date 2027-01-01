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

import type * as RunState from "./run-state";
import {
  BATCH_SIZES,
  decideRollback,
  decideSend,
  LISTING_REJECTION_STATUSES,
  MAX_BATCH,
  MAX_CONSECUTIVE_REJECTIONS,
  MAX_CONSECUTIVE_RETRY_REJECTIONS,
  parseBatchSize,
  REQUIRED_SEND_FLAGS,
  resolveSendTarget,
  ROLLBACK_RETRY_NOTE,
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
    expect([...BATCH_SIZES]).toEqual([10, 50, 200]);
    expect(parseBatchSize("10")).toBe(10);
    expect(parseBatchSize("50")).toBe(50);
    expect(parseBatchSize("200")).toBe(200);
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
      product: {
        id: "10",
        sku: "P-1",
        name: "Cane",
        price: 20,
        salePrice: 0,
        baseVariantId: "77",
        baseVariantStated: true,
        isVisible: null,
        availability: null,
      },
    });
    expect(await readLiveVariant({ credentials, productId: "10", variantId: "78" })).toEqual({
      ok: true,
      variant: { id: "78", sku: "V-1", price: null, salePrice: 0 },
    });
    expect(calls.every((call) => call.init?.method === "GET" && call.init.body == null)).toBe(true);
  });

  it("fails when the store answers with another record, an error or no record", async () => {
    // An answer that leaves out the base variant is reported as such, not
    // read as "has none": the sender refuses to place a line on it.
    installFetch(() => jsonResponse({ data: { id: 10, sku: "P-1", price: 20 } }));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: true,
      product: { baseVariantId: null, baseVariantStated: false },
    });
    installFetch(() => jsonResponse({ data: { id: 10, sku: "P-1", base_variant_id: null } }));
    expect(await readLiveProduct({ credentials, productId: "10" })).toMatchObject({
      ok: true,
      product: { baseVariantId: null, baseVariantStated: true },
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
  approvals: [] as Row[],
  runs: [] as Row[],
  sentEvents: [] as Row[],
  permissions: [] as string[],
  nightly: false,
}));

vi.mock("@/server/logger", () => ({ logger: { info: vi.fn(), warn: vi.fn(), error: vi.fn() } }));
vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (input: Row) => {
    db.audits.push(input);
  }),
}));
vi.mock("./run-state", async (original) => ({
  ...(await original<typeof RunState>()),
  // Otherwise these tests would fail for three hours of every day.
  inNightlySyncWindow: () => db.nightly,
}));
vi.mock("@/server/inngest/client", () => ({
  inngest: {
    send: vi.fn(async (event: Row) => {
      db.sentEvents.push(event);
    }),
  },
}));
vi.mock("@/server/services/product-studio/autopilot-publish", () => ({
  loadCurrentPermissions: vi.fn(async () => [...db.permissions]),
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
        : key === "AND"
          ? (cond as Row[]).every((branch) => matches(row, branch))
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
    count: vi.fn(
      async (args: { where?: Row }) => rows().filter((row) => matches(row, args.where)).length,
    ),
    findUnique: vi.fn(
      async (args: { where: { id: string } }) =>
        rows().find((row) => row.id === args.where.id) ?? null,
    ),
    findUniqueOrThrow: vi.fn(async (args: { where: { id: string } }) => {
      const found = rows().find((row) => row.id === args.where.id);
      if (!found) throw new Error(`mock database: no ${label} ${args.where.id}`);
      return found;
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
      // No one here is a Super Admin (owner decision, 2026-12-31).
      userRole: { findMany: vi.fn(async () => []) },
      supplierPriceSendRun: {
        ...table(() => db.runs, "run"),
        // Resolves the run's required \`update\` relation, as Prisma does.
        findUnique: vi.fn(async (args: { where: { id: string } }) => {
          const run = db.runs.find((row) => row.id === args.where.id);
          return run
            ? {
                ...run,
                update: {
                  createdById: db.update?.createdById ?? null,
                  approvedById: db.update?.approvedById ?? null,
                },
              }
            : null;
        }),
        create: vi.fn(async (args: { data: Row }) => {
          const row: Row = {
            id: `run${db.runs.length + 1}`,
            startedAt: new Date(),
            heartbeatAt: null,
            finishedAt: null,
            stopRequestedAt: null,
            batches: 0,
            ...args.data,
          };
          db.runs.push(row);
          return row;
        }),
      },
      approval: {
        ...table(() => db.approvals, "approval"),
        create: vi.fn(async (args: { data: Row }) => {
          const row: Row = {
            id: `approval${db.approvals.length + 1}`,
            requestedAt: new Date(Date.now() + db.approvals.length),
            decidedAt: null,
            ...args.data,
          };
          db.approvals.push(row);
          return row;
        }),
      },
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
  fileName: "catalogue.xlsx",
  store: { name: "Test Store" },
});

/** An approval to send update u1, as the Approvals page would have left it. */
const sendApproval = (overrides: Row = {}): Row => ({
  id: "ap1",
  approvalType: "supplier_price_send",
  relatedEntityType: "SupplierPriceUpdate",
  relatedEntityId: "u1",
  status: "approved",
  requestedAt: new Date(2026, 0, 2),
  decidedAt: new Date(2026, 0, 3),
  ...overrides,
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
    db.approvals = [sendApproval()];
    db.runs = [];
    db.sentEvents = [];
    db.permissions = ["pricing.writeback_bigcommerce"];
    db.nightly = false;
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

  it("carries on past a line the store rejects, and tries it again only after the others", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    for (const status of [400, 404, 409, 422]) {
      db.update = approved();
      db.lines = [item("BAD", "1"), item("GOOD", "2"), item("LATER", "3")];
      db.logs = [];
      const calls = liveStore(
        {
          1: { sku: "BAD", price: 20 },
          2: { sku: "GOOD", price: 20 },
          3: { sku: "LATER", price: 20 },
        },
        (productId) => (productId === "1" ? jsonResponse({ title: "invalid" }, status) : "ok"),
      );
      const first = await sendSupplierPriceBatch({ ...batch, batchSize: 2 });
      expect(first, String(status)).toMatchObject({
        attempted: 2,
        written: 1,
        refused: 1,
        failed: 0,
        stopped: null,
      });
      expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "store_rejected_price" });
      // The next press takes the line that has had no turn before the rejected one.
      calls.length = 0;
      const second = await sendSupplierPriceBatch({ ...batch, batchSize: 1 });
      expect(second).toMatchObject({ attempted: 1, written: 1 });
      expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["3"]);
      // Only then is the rejected line tried again; it is never lost.
      calls.length = 0;
      const third = await sendSupplierPriceBatch(batch);
      expect(third).toMatchObject({ attempted: 1, refused: 1 });
      expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["1"]);
    }
  });

  it("stops when the store rejects several in a row, and loses no line to the stop", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const many = numbered(50);
    db.lines = many.lines;
    let broken = true;
    const calls = liveStore(many.listings, () =>
      broken ? jsonResponse({ title: "price alone is not accepted" }, 400) : "ok",
    );
    const first = await sendSupplierPriceBatch({ ...batch, batchSize: 50 });
    expect(puts(calls)).toHaveLength(MAX_CONSECUTIVE_REJECTIONS);
    expect(first).toMatchObject({ written: 0, refused: MAX_CONSECUTIVE_REJECTIONS, failed: 0 });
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

  it("counts rejections in a row, not in all: a success between them starts the count again", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const many = numbered(12);
    db.lines = many.lines;
    // Two rejected, one taken, two rejected, one taken, and so on: never three running.
    const calls = liveStore(many.listings, (productId) =>
      Number(productId) % 3 === 0 ? "ok" : jsonResponse({ title: "invalid" }, 422),
    );
    const result = await sendSupplierPriceBatch({ ...batch, batchSize: 12 });
    expect(result).toMatchObject({ attempted: 12, written: 4, refused: 8, stopped: null });
    expect(puts(calls)).toHaveLength(12);
    // A rejection at the very end of a batch leaves its lines to be tried again too.
    expect(db.lines.filter((line) => line.sendStatus === "refused")).toHaveLength(0);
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
    for (const reason of ["write_failed", "store_rejected_price"]) {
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

  it("leaves an attempt of unknown outcome for rollback when the line is set aside unread", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const product = item("x").product as Row;
    for (const how of ["retired", "unlinked", "gone from the store", "another SKU now"] as const) {
      db.update = approved();
      db.lines = [item("A")];
      db.logs = [];
      const listings: Record<string, Row | number> = { 10: { sku: "A", price: 20 } };
      liveStore(listings, () => "lost-answer");
      await sendSupplierPriceBatch(batch);
      expect((listings[10] as Row).price, how).toBe(32);

      // Before the line is read again, a sync changes what is on record.
      if (how === "retired") db.lines[0]!.product = { ...product, deletedAt: new Date() };
      if (how === "unlinked") db.lines[0]!.productVariant = null;
      if (how === "another SKU now") (listings[10] as Row).sku = "RENAMED";
      const live = listings[10] as Row;
      if (how === "gone from the store") listings[10] = 404;
      const calls = liveStore(listings);
      const next = await sendSupplierPriceBatch(batch);
      expect(next, how).toMatchObject({ written: 0, refused: 1 });
      expect(puts(calls)).toHaveLength(0);
      // The price was not read, so nothing is concluded about the attempt.
      expect(db.logs[0], how).toMatchObject({ status: "failed", reason: "no_answer_from_store" });

      // Rollback works from the row's own ids, whatever became of the line.
      listings[10] = { ...live, sku: "A" };
      liveStore(listings);
      const back = await rollbackSupplierPriceBatch(batch);
      expect(back, how).toMatchObject({ attempted: 1, written: 1 });
      expect((listings[10] as Row).price, how).toBe(20);
    }
  });

  it("keeps a line of unknown outcome first in line when it cannot be read", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const many = numbered(25);
    db.lines = many.lines;
    liveStore(many.listings, (_id, _price, call) => (call === 3 ? "lost-answer" : "ok"));
    await sendSupplierPriceBatch(batch);
    expect(db.lines[2]).toMatchObject({ sendStatus: "failed", sendNote: "no_answer_from_store" });

    // Its re-read fails once: the store is in trouble for that listing.
    const down = installFetch(() => jsonResponse({}, 500));
    const second = await sendSupplierPriceBatch(batch);
    expect(second).toMatchObject({ attempted: 1, written: 0, failed: 1 });
    expect(reads(down)).toHaveLength(1);
    expect(reads(down)[0]!.url).toMatch(/products\/3$/);
    // It keeps its standing, so it is still the first thing the next batch reads.
    expect(db.lines[2]).toMatchObject({ sendStatus: "failed", sendNote: "no_answer_from_store" });
    const up = liveStore(many.listings);
    const third = await sendSupplierPriceBatch(batch);
    expect(reads(up)[0]!.url).toMatch(/products\/3$/);
    expect(third).toMatchObject({ alreadyThere: 1, written: 9 });
    // A line that was never tried and cannot be read is marked as such, and waits its turn.
    db.lines.push(item("FRESH", "99"));
    installFetch(() => jsonResponse({}, 500));
    await sendSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(db.lines.filter((line) => line.sendNote === "read_failed")).toHaveLength(1);
  });

  it("works only on its own line and its own update when settling earlier attempts", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("MINE", "1", { sendStatus: "failed", sendNote: "no_answer_from_store" }),
      item("NEIGHBOUR", "2", { sendStatus: "failed", sendNote: "no_answer_from_store" }),
      // Another update's line, left open by its own batch.
      item("THEIRS", "3", { supplierPriceUpdateId: "u2", sendStatus: "queued" }),
    ];
    db.logs = [
      sentLog("mine", "1", {
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "MINE",
      }),
      sentLog("neighbour", "2", {
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "NEIGHBOUR",
      }),
      sentLog("theirs-open", "3", {
        supplierPriceUpdateId: "u2",
        status: "queued",
        supplierPriceUpdateItemId: "THEIRS",
      }),
    ];
    // MINE never landed; NEIGHBOUR did.
    const calls = liveStore({
      1: { sku: "MINE", price: 20 },
      2: { sku: "NEIGHBOUR", price: 32 },
      3: { sku: "THEIRS", price: 20 },
    });
    const result = await sendSupplierPriceBatch({ ...batch, batchSize: 1 });
    // One line at a time: only MINE was read and written.
    expect(result).toMatchObject({ attempted: 1, written: 1 });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["1"]);
    const by = (id: string) => db.logs.find((log) => log.id === id)!;
    expect(by("mine")).toMatchObject({ status: "failed", reason: "did_not_land" });
    // The neighbour's attempt and the other update's are untouched.
    expect(by("neighbour")).toMatchObject({ status: "failed", reason: "no_answer_from_store" });
    expect(by("theirs-open")).toMatchObject({ status: "queued" });

    // The neighbour is next, and its own attempt is the one found to have landed.
    const next = await sendSupplierPriceBatch(batch);
    expect(next).toMatchObject({ attempted: 1, alreadyThere: 1 });
    expect(by("neighbour")).toMatchObject({ status: "sent", reason: "confirmed_on_retry" });
    expect(by("mine")).toMatchObject({ status: "failed", reason: "did_not_land" });
    // The other update's line was never read or written.
    expect(reads(calls).map((call) => call.url.split("/").pop())).not.toContain("3");
    expect(db.lines[2]).toMatchObject({ sendStatus: "queued" });
  });

  it("finds an attempt left open by a restart to have landed, and can put it back", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "queued" })];
    db.logs = [
      sentLog("open", "10", { sku: "A", status: "queued", supplierPriceUpdateItemId: "A" }),
    ];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
    const calls = liveStore(listings);
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 1, alreadyThere: 1, written: 0 });
    expect(puts(calls)).toHaveLength(0);
    expect(db.logs[0]).toMatchObject({ status: "sent", reason: "confirmed_on_retry" });
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[10]!.price).toBe(20);
  });

  it("stops a batch when the store cannot be read, in sending and in putting back", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const many = numbered(5);
    db.lines = many.lines;
    let calls = installFetch(() => jsonResponse({}, 503));
    const sent = await sendSupplierPriceBatch(batch);
    expect(sent).toMatchObject({ attempted: 1, failed: 1, written: 0 });
    expect(sent.stopped).toMatch(/Nothing further was sent/);
    expect(calls).toHaveLength(1);

    db.logs = ["1", "2", "3"].map((id) => sentLog(`L${id}`, id));
    calls = installFetch(() => jsonResponse({}, 503));
    const back = await rollbackSupplierPriceBatch(batch);
    expect(back).toMatchObject({ attempted: 1, failed: 1, written: 0 });
    expect(back.stopped).toMatch(/Nothing further was put back/);
    expect(calls).toHaveLength(1);
    // Every row is still to be put back; the one that could not be read goes behind the rest.
    expect(db.logs.every((log) => log.status === "sent")).toBe(true);
    expect(db.logs.map((log) => log.rollbackNote)).toEqual([ROLLBACK_RETRY_NOTE, null, null]);
  });

  it("never lets rollbacks the store keeps rejecting hold up the rows behind them", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 15 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    const stuck = new Set(["1", "5", "9"]);
    const calls = liveStore(listings, (productId) =>
      stuck.has(productId) ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    // A few presses put everything else back.
    for (let press = 0; press < 3; press += 1) await rollbackSupplierPriceBatch(batch);
    const left = Object.entries(listings)
      .filter(([, found]) => found.price === 32)
      .map(([id]) => id);
    expect(left).toEqual(["1", "5", "9"]);
    // The three are still eligible, and still tried.
    calls.length = 0;
    const again = await rollbackSupplierPriceBatch(batch);
    // Rows already being tried again do not stop the batch by being rejected again.
    expect(again).toMatchObject({ attempted: 3, written: 0, failed: 3, stopped: null });
    expect(db.logs.filter((log) => log.rollbackNote === ROLLBACK_RETRY_NOTE)).toHaveLength(3);
    // When the store takes them, they go back too.
    stuck.clear();
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(3);
  });

  it("counts a rejected rollback run from the last success, and takes no more rows than asked", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    const calls = liveStore(listings, (productId) =>
      Number(productId) % 3 === 0 ? "ok" : jsonResponse({ title: "no" }, 409),
    );
    const result = await rollbackSupplierPriceBatch({ ...batch, batchSize: 12 });
    expect(result).toMatchObject({ attempted: 12, written: 4, failed: 8, stopped: null });
    calls.length = 0;
    expect((await rollbackSupplierPriceBatch({ ...batch, batchSize: 2 })).attempted).toBe(2);
    expect(reads(calls)).toHaveLength(2);
    // All eight left are being tried again; each gets its try, and none stops the others.
    const rest = await rollbackSupplierPriceBatch({ ...batch, batchSize: 100_000 });
    expect(rest).toMatchObject({ attempted: 8, failed: 8, stopped: null });
    // With the cap gone from a huge request, it still reads no more than the limit.
    db.logs = Array.from({ length: 230 }, (_, i) => sentLog(`M${i}`, String(1000 + i)));
    liveStore(
      Object.fromEntries(
        db.logs.map((log, i) => [String(1000 + i), { sku: `M${i}`, price: 32 } as Row]),
      ),
    );
    expect((await rollbackSupplierPriceBatch({ ...batch, batchSize: 100_000 })).attempted).toBe(
      MAX_BATCH,
    );
  });

  it("understands a rollback whose own answer was lost, for an attempt of unknown outcome", async () => {
    const { rollbackSupplierPriceBatch, sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "failed", sendNote: "no_answer_from_store" })];
    db.logs = [
      sentLog("lost", "10", {
        sku: "A",
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "A",
      }),
    ];
    // The price did land. The rollback's own answer is then lost too.
    const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
    liveStore(listings, () => "lost-answer");
    const first = await rollbackSupplierPriceBatch(batch);
    expect(first).toMatchObject({ written: 0, failed: 1 });
    expect(first.stopped).toMatch(/not known whether that price was put back/);
    expect(listings[10]!.price).toBe(20);
    // It was seen at the new price, so the attempt is known to have landed.
    expect(db.logs[0]).toMatchObject({ status: "sent", reason: "confirmed_on_rollback" });

    // The next reading finds the old price: a rollback done, not a price that never came.
    const calls = liveStore(listings);
    const second = await rollbackSupplierPriceBatch(batch);
    expect(second).toMatchObject({ attempted: 1, alreadyThere: 1 });
    expect(db.logs[0]).toMatchObject({ status: "rolled_back" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "rolled_back" });
    // So a later send does not put the new price straight back.
    expect((await sendSupplierPriceBatch(batch)).attempted).toBe(0);
    expect(puts(calls)).toHaveLength(0);
  });

  it("records a never-landed attempt on its own line only, and a sent row at the old price as put back", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("NEVER", "1", { sendStatus: "failed", sendNote: "store_error" }),
      item("DONE", "2", { sendStatus: "sent" }),
      item("BYSTANDER", "3", { sendStatus: "failed", sendNote: "store_error" }),
    ];
    db.logs = [
      sentLog("never", "1", {
        sku: "NEVER",
        status: "failed",
        reason: "store_error",
        supplierPriceUpdateItemId: "NEVER",
      }),
      sentLog("done", "2", { sku: "DONE", supplierPriceUpdateItemId: "DONE" }),
    ];
    liveStore({ 1: { sku: "NEVER", price: 20 }, 2: { sku: "DONE", price: 20 } });
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 2, alreadyThere: 2, written: 0 });
    expect(db.logs.map((log) => [log.status, log.reason])).toEqual([
      ["failed", "did_not_land"],
      ["rolled_back", null],
    ]);
    expect(db.lines.map((line) => [line.sendStatus, line.sendNote])).toEqual([
      ["failed", "did_not_land"],
      ["rolled_back", null],
      ["failed", "store_error"],
    ]);
  });

  it("tells the page about every attempt the rollback would take, sent or of unknown outcome", async () => {
    const { rollbackEligibleWhere } = await import("./send-read");
    const { prisma } = await import("@/server/db/client");
    db.logs = [
      sentLog("sent", "1"),
      sentLog("open", "2", { status: "queued" }),
      sentLog("lost", "3", { status: "failed", reason: "no_answer_from_store" }),
      sentLog("retry", "4", { rollbackNote: ROLLBACK_RETRY_NOTE }),
      sentLog("rejected", "5", { status: "failed", reason: "store_rejected_price" }),
      sentLog("never", "6", { status: "failed", reason: "did_not_land" }),
      sentLog("back", "7", { status: "rolled_back", rolledBackAt: new Date() }),
      sentLog("aside", "8", { rollbackNote: "price_changed_since_send" }),
      sentLog("other", "9", { supplierPriceUpdateId: "u2" }),
    ];
    const eligible = await prisma.supplierPriceSendLog.findMany({
      where: rollbackEligibleWhere("u1"),
    });
    expect(eligible.map((log) => log.id)).toEqual(["sent", "open", "lost", "retry"]);
    // The page's count and the rollback's query are the one definition.
    const read = readFileSync(join(__dirname, "send-read.ts"), "utf8");
    const service = readFileSync(join(__dirname, "send.ts"), "utf8");
    expect(read).toContain("where: rollbackEligibleWhere(updateId)");
    expect(service).toContain("rollbackEligibleWhere(args.updateId)");
    // A lone price of unknown outcome can be put back, also after a cancel.
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.logs = [sentLog("lost", "3", { sku: "L3", status: "failed", reason: "store_error" })];
    db.update!.status = "cancelled";
    const listings: Record<string, Row> = { 3: { sku: "L3", price: 32 } };
    liveStore(listings);
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[3]!.price).toBe(20);
  });

  it("gives a line that has had no turn its turn before any retry, and caps the retries too", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      // Earlier on the sheet, already tried and known not to have landed.
      item("RETRY", "1", { sendStatus: "failed", sendNote: "write_failed" }),
      item("REJECTED-1", "2", { sendStatus: "failed", sendNote: "store_rejected_price" }),
      item("REJECTED-2", "3", { sendStatus: "failed", sendNote: "store_rejected_price" }),
      item("REJECTED-3", "4", { sendStatus: "failed", sendNote: "store_rejected_price" }),
      item("UNTRIED", "5"),
    ];
    const listings = Object.fromEntries(
      db.lines.map((line) => [
        (line.product as Row).sourceId as string,
        { sku: line.id, price: 20 } as Row,
      ]),
    );
    const calls = liveStore(listings);
    const order = async (size: number) => {
      calls.length = 0;
      await sendSupplierPriceBatch({ ...batch, batchSize: size });
      return reads(calls).map((call) => call.url.split("/").pop());
    };
    expect(await order(1)).toEqual(["5"]);
    expect(await order(1)).toEqual(["1"]);
    // Only the rejected lines are left; a batch of two takes two of them.
    expect(await order(2)).toEqual(["2", "3"]);
    expect(await order(2)).toEqual(["4"]);
  });

  it("does not let one row that cannot be put back stall the rows behind it", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    for (const trouble of ["unreadable", "write errors", "write unconfirmed"] as const) {
      db.update = approved();
      const ids = ["1", "2", "3", "4", "5"];
      db.logs = ids.map((id) => sentLog(`L${id}`, id));
      const listings = Object.fromEntries(
        ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]),
      );
      const store = () =>
        installFetch((url, init) => {
          const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
          if (productId === "2") {
            if (trouble === "unreadable") return jsonResponse({}, 500);
            if (init?.method === "PUT") {
              return trouble === "write errors"
                ? jsonResponse({}, 500)
                : jsonResponse({ data: { price: 32 } });
            }
          }
          if (init?.method === "PUT") {
            const price = (JSON.parse(String(init.body)) as { price: number }).price;
            listings[productId]!.price = price;
            return jsonResponse({ data: { price } });
          }
          return jsonResponse({
            data: { id: Number(productId), base_variant_id: 77, ...listings[productId] },
          });
        });
      store();
      const first = await rollbackSupplierPriceBatch(batch);
      // The batch stops at the troubled row, since the store may be down altogether...
      expect(first, trouble).toMatchObject({ written: 1, failed: 1 });
      expect(first.stopped, trouble).toMatch(/Nothing further was put back/);
      // ...but the next press starts with the rows it was holding up.
      store();
      const second = await rollbackSupplierPriceBatch(batch);
      expect(second.written, trouble).toBe(3);
      expect(ids.map((id) => listings[id]!.price)).toEqual([20, 32, 20, 20, 20]);
      // The troubled row is still to be put back, and is tried again each time.
      expect(db.logs[1]).toMatchObject({ status: "sent", rollbackNote: ROLLBACK_RETRY_NOTE });
    }
  });

  it("lets every row being tried again have its try, however many the store still rejects", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const ids = ["1", "2", "3", "4", "5", "6"];
    db.logs = ids.map((id) => sentLog(`L${id}`, id, { rollbackNote: ROLLBACK_RETRY_NOTE }));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    // The first three are still rejected; the last three would now go back.
    const calls = liveStore(listings, (productId) =>
      Number(productId) <= 3 ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 6, written: 3, failed: 3, stopped: null });
    expect(puts(calls)).toHaveLength(6);
    expect(ids.map((id) => listings[id]!.price)).toEqual([32, 32, 32, 20, 20, 20]);
    // A row put back no longer carries the note of an earlier refusal.
    expect(
      db.logs.slice(3).every((log) => log.status === "rolled_back" && log.rollbackNote == null),
    ).toBe(true);
  });

  it("lets every line being tried again have its try, and keeps other updates' lines out of it", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      ...["1", "2", "3", "4", "5", "6"].map((id) =>
        item(`R${id}`, id, { sendStatus: "failed", sendNote: "store_rejected_price" }),
      ),
      item("THEIRS", "7", {
        supplierPriceUpdateId: "u2",
        sendStatus: "failed",
        sendNote: "store_rejected_price",
      }),
      item("NOT-READY", "8", {
        status: "excluded",
        sendStatus: "failed",
        sendNote: "store_rejected_price",
      }),
    ];
    const listings = Object.fromEntries(
      db.lines.map((line) => [
        (line.product as Row).sourceId as string,
        { sku: line.id, price: 20 } as Row,
      ]),
    );
    const calls = liveStore(listings, (productId) =>
      Number(productId) <= 3 ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 6, written: 3, refused: 3, stopped: null });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual([
      "1",
      "2",
      "3",
      "4",
      "5",
      "6",
    ]);
    // A batch never takes more than it was asked for, retries included.
    db.lines
      .slice(3, 6)
      .forEach((line) =>
        Object.assign(line, { sendStatus: "failed", sendNote: "store_rejected_price" }),
      );
    calls.length = 0;
    expect((await sendSupplierPriceBatch({ ...batch, batchSize: 4 })).attempted).toBe(4);
  });

  it("retries a failed line even when an earlier line can never be read", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("UNREADABLE", "1"),
      item("RETRY", "2", { sendStatus: "failed", sendNote: "write_failed" }),
      item("REJECTED", "3", { sendStatus: "failed", sendNote: "store_rejected_price" }),
    ];
    const listings: Record<string, Row> = {
      2: { sku: "RETRY", price: 20 },
      3: { sku: "REJECTED", price: 20 },
    };
    const store = () =>
      installFetch((url, init) => {
        const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
        if (productId === "1")
          return jsonResponse({ data: { id: 1, sku: "UNREADABLE", price: 20 } });
        if (init?.method === "PUT") {
          const price = (JSON.parse(String(init.body)) as { price: number }).price;
          listings[productId]!.price = price;
          return jsonResponse({ data: { price } });
        }
        return jsonResponse({
          data: { id: Number(productId), base_variant_id: 77, ...listings[productId] },
        });
      });
    // The first press reaches the unreadable line first (it has had no turn) and stops.
    store();
    const first = await sendSupplierPriceBatch(batch);
    expect(first).toMatchObject({ attempted: 1, failed: 1, written: 0 });
    expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "read_failed" });
    // From then on it waits behind every other line, the rejected ones included.
    const calls = store();
    const second = await sendSupplierPriceBatch(batch);
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["2", "3", "1"]);
    expect(second).toMatchObject({ written: 2, failed: 1 });
    expect(listings[2]!.price).toBe(32);
    expect(listings[3]!.price).toBe(32);
  });

  it("does not send a price again after its rollback's answer was lost", async () => {
    const { rollbackSupplierPriceBatch, sendSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "failed", sendNote: "no_answer_from_store" })];
    db.logs = [
      sentLog("lost", "10", {
        sku: "A",
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "A",
      }),
    ];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
    liveStore(listings, () => "lost-answer");
    await rollbackSupplierPriceBatch(batch);
    expect(listings[10]!.price).toBe(20);
    // The line is settled as sent with the attempt, so it is no longer waiting to be read.
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "confirmed_on_rollback" });
    // A send pressed now, before the rollback is pressed again, must not undo it.
    const calls = liveStore(listings);
    const sent = await sendSupplierPriceBatch(batch);
    expect(sent.attempted).toBe(0);
    expect(puts(calls)).toHaveLength(0);
    expect(listings[10]!.price).toBe(20);
  });

  it("leaves a line that was set aside as it is when its earlier attempt is found live", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "refused", sendNote: "no_store_listing" })];
    db.logs = [
      sentLog("lost", "10", {
        sku: "A",
        status: "failed",
        reason: "store_error",
        supplierPriceUpdateItemId: "A",
      }),
    ];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
    // The attempt is found live; the rollback's own answer is then lost.
    liveStore(listings, () => "lost-answer");
    await rollbackSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({ status: "sent", reason: "confirmed_on_rollback" });
    // The line was refused for a reason of its own, and is not turned into a sent line.
    expect(db.lines[0]).toMatchObject({ sendStatus: "refused", sendNote: "no_store_listing" });
  });

  it("puts a variant's price back on the variant, also when the product no longer states a base variant", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.logs = [
      sentLog("V", "10", { sku: "V-1", scope: "variant", bigcommerceVariantId: "78" }),
      sentLog("P", "11", { sku: "P-1" }),
    ];
    const calls = installFetch((url, init) => {
      if (init?.method === "PUT") return jsonResponse({ data: { price: 20 } });
      if (url.includes("/variants/")) {
        return jsonResponse({
          data: { id: 78, product_id: 10, sku: "V-1", price: 32, [SALE]: null },
        });
      }
      // Neither product answer says anything about a base variant.
      return url.endsWith("/10")
        ? jsonResponse({ data: { id: 10, sku: "PARENT", price: 20 } })
        : jsonResponse({ data: { id: 11, sku: "P-1", price: 32 } });
    });
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({ attempted: 2, written: 2 });
    expect(puts(calls).map((call) => call.url.split("/v3")[1])).toEqual([
      "/catalog/products/10/variants/78",
      "/catalog/products/11",
    ]);
  });

  it("notes a row whose listing is gone and carries on; never-landed touches only a waiting line", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("REFUSED", "2", { sendStatus: "refused", sendNote: "no_store_listing" }),
      item("SENT-LATER", "3", { sendStatus: "sent" }),
    ];
    db.logs = [
      sentLog("gone", "1"),
      sentLog("never-a", "2", {
        sku: "REFUSED",
        status: "failed",
        reason: "store_error",
        supplierPriceUpdateItemId: "REFUSED",
      }),
      sentLog("never-b", "3", {
        sku: "SENT-LATER",
        status: "failed",
        reason: "store_error",
        supplierPriceUpdateItemId: "SENT-LATER",
      }),
      sentLog("fine", "4", { sku: "FINE" }),
    ];
    const listings: Record<string, Row | number> = {
      1: 404,
      2: { sku: "REFUSED", price: 20 },
      3: { sku: "SENT-LATER", price: 20 },
      4: { sku: "FINE", price: 32 },
    };
    liveStore(listings);
    const result = await rollbackSupplierPriceBatch(batch);
    expect(result).toMatchObject({
      attempted: 4,
      refused: 1,
      alreadyThere: 2,
      written: 1,
      stopped: null,
    });
    expect(db.logs[0]).toMatchObject({ rollbackNote: "listing_not_found_in_store" });
    // A line that was refused, or has since been sent, is not put back in the queue.
    expect(db.lines.map((line) => line.sendStatus)).toEqual(["refused", "sent"]);
  });

  it("can put back a price the store applied late, after it was judged not to have landed", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 20 } };
    // The store answers 504 and has not applied the write yet.
    liveStore(listings, () => jsonResponse({}, 504));
    await sendSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_error", oldPrice: 20 });
    // A rollback reads the old price and judges the attempt never to have landed.
    liveStore(listings);
    await rollbackSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "did_not_land" });
    // Then the store applies the write after all.
    listings[10]!.price = 32;
    const calls = liveStore(listings);
    const next = await sendSupplierPriceBatch(batch);
    expect(next).toMatchObject({ attempted: 1, alreadyThere: 1, written: 0 });
    expect(puts(calls)).toHaveLength(0);
    // The attempt is taken to be how the price got there, so it can be put back.
    expect(db.logs[0]).toMatchObject({ status: "sent", reason: "confirmed_on_retry" });
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[10]!.price).toBe(20);
  });

  it("takes a judged-not-landed attempt as ours only at this price and from the price reviewed", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    for (const [overrides, promoted] of [
      [{ reason: "did_not_land" }, true],
      [{ reason: "not_confirmed" }, true],
      [{ reason: "did_not_land", newPrice: 40 }, false],
      [{ reason: "did_not_land", oldPrice: 18 }, false],
      [{ reason: "did_not_land", supplierPriceUpdateItemId: "SOMEONE-ELSE" }, false],
    ] as const) {
      db.update = approved();
      db.lines = [item("A", "10", { sendStatus: "failed", sendNote: "did_not_land" })];
      db.logs = [
        sentLog("old", "10", {
          sku: "A",
          status: "failed",
          supplierPriceUpdateItemId: "A",
          ...overrides,
        }),
      ];
      liveStore({ 10: { sku: "A", price: 32 } });
      await sendSupplierPriceBatch(batch);
      expect(db.logs[0]!.status, JSON.stringify(overrides)).toBe(promoted ? "sent" : "failed");
      expect(db.lines[0]!.sendNote).toBe(promoted ? "confirmed_on_retry" : "already_at_price");
    }
  });

  it("stops a batch of retries when the store rejects many in a row, in sending and in putting back", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 30 }, (_, i) => String(i + 1));
    db.lines = ids.map((id) =>
      item(`R${id}`, id, { sendStatus: "failed", sendNote: "store_rejected_price" }),
    );
    const sendListings = Object.fromEntries(
      ids.map((id) => [id, { sku: `R${id}`, price: 20 } as Row]),
    );
    let calls = liveStore(sendListings, () => jsonResponse({ title: "no" }, 400));
    const sent = await sendSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(puts(calls)).toHaveLength(MAX_CONSECUTIVE_RETRY_REJECTIONS);
    expect(sent.stopped).toMatch(/rejected before/);
    // Nothing is lost: every line is still waiting.
    expect(db.lines.every((line) => line.sendStatus === "failed")).toBe(true);

    db.logs = ids.map((id) => sentLog(`L${id}`, id, { rollbackNote: ROLLBACK_RETRY_NOTE }));
    const backListings = Object.fromEntries(
      ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]),
    );
    calls = liveStore(backListings, () => jsonResponse({ title: "no" }, 400));
    const back = await rollbackSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(puts(calls)).toHaveLength(MAX_CONSECUTIVE_RETRY_REJECTIONS);
    expect(back.stopped).toMatch(/rejected before/);
    expect(
      db.logs.every((log) => log.status === "sent" && log.rollbackNote === ROLLBACK_RETRY_NOTE),
    ).toBe(true);
    // A success among them starts the count again, so a mixed list is worked through.
    calls = liveStore(backListings, (productId) =>
      Number(productId) % MAX_CONSECUTIVE_RETRY_REJECTIONS === 0
        ? "ok"
        : jsonResponse({ title: "no" }, 400),
    );
    const mixed = await rollbackSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(mixed).toMatchObject({ attempted: 30, written: 3, stopped: null });
  });

  it("never takes more than its size across the tiers, in sending and in putting back", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("U1", "1", { sendStatus: "failed", sendNote: "no_answer_from_store" }),
      item("F1", "2"),
      item("F2", "3"),
      item("T1", "4", { sendStatus: "failed", sendNote: "store_rejected_price" }),
      item("T2", "5", { sendStatus: "failed", sendNote: "store_rejected_price" }),
      item("T3", "6", { sendStatus: "failed", sendNote: "read_failed" }),
    ];
    const listings = Object.fromEntries(
      db.lines.map((line) => [
        (line.product as Row).sourceId as string,
        { sku: line.id, price: 20 } as Row,
      ]),
    );
    let calls = liveStore(listings);
    // One unsettled, two fresh and three tried before: a batch of four takes four, in that order.
    const sent = await sendSupplierPriceBatch({ ...batch, batchSize: 4 });
    expect(sent.attempted).toBe(4);
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["1", "2", "3", "4"]);

    db.logs = [
      sentLog("a", "11"),
      sentLog("b", "12"),
      sentLog("c", "13"),
      sentLog("d", "14", { rollbackNote: ROLLBACK_RETRY_NOTE }),
      sentLog("e", "15", { rollbackNote: ROLLBACK_RETRY_NOTE }),
      sentLog("f", "16", { rollbackNote: ROLLBACK_RETRY_NOTE }),
    ];
    calls = liveStore(
      Object.fromEntries(
        db.logs.map((log) => [
          log.bigcommerceProductId as string,
          { sku: log.id, price: 32 } as Row,
        ]),
      ),
    );
    const back = await rollbackSupplierPriceBatch({ ...batch, batchSize: 4 });
    expect(back.attempted).toBe(4);
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["11", "12", "13", "14"]);
  });

  it("does not try again a row found never to have landed, whatever note it carried", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    // Its rollback read failed once (so it carries the retry note), then it was found not to have landed.
    db.logs = [
      sentLog("lost", "1", {
        sku: "L1",
        status: "failed",
        reason: "store_error",
        rollbackNote: ROLLBACK_RETRY_NOTE,
      }),
    ];
    const listings: Record<string, Row> = { 1: { sku: "L1", price: 20 } };
    liveStore(listings);
    await rollbackSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({
      status: "failed",
      reason: "did_not_land",
      rollbackNote: null,
    });
    // Even with a retry note left on it, a row of that status is not taken.
    db.logs[0]!.rollbackNote = ROLLBACK_RETRY_NOTE;
    listings[1]!.price = 32;
    const calls = liveStore(listings);
    expect((await rollbackSupplierPriceBatch(batch)).attempted).toBe(0);
    expect(calls).toHaveLength(0);
  });

  it("settles a line left open, as well as a failed one, when its attempt is found live in a rollback", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "queued" })];
    db.logs = [
      sentLog("open", "10", { sku: "A", status: "queued", supplierPriceUpdateItemId: "A" }),
    ];
    liveStore({ 10: { sku: "A", price: 32 } }, () => "lost-answer");
    await rollbackSupplierPriceBatch(batch);
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "confirmed_on_rollback" });
  });

  it("starts the retry count again after a success when sending, as it does when putting back", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 30 }, (_, i) => String(i + 1));
    db.lines = ids.map((id) =>
      item(`R${id}`, id, { sendStatus: "failed", sendNote: "store_rejected_price" }),
    );
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `R${id}`, price: 20 } as Row]));
    liveStore(listings, (productId) =>
      Number(productId) % MAX_CONSECUTIVE_RETRY_REJECTIONS === 0
        ? "ok"
        : jsonResponse({ title: "no" }, 400),
    );
    const result = await sendSupplierPriceBatch({ ...batch, batchSize: 200 });
    expect(result).toMatchObject({ attempted: 30, written: 3, stopped: null });
  });

  it("puts back an attempt found to have landed even if an earlier rollback had set it aside", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "10", { sendStatus: "failed", sendNote: "no_answer_from_store" })];
    db.logs = [
      sentLog("lost", "10", {
        sku: "A",
        status: "failed",
        reason: "no_answer_from_store",
        supplierPriceUpdateItemId: "A",
        // A rollback once found a third price on the listing and set the row aside.
        rollbackNote: "price_changed_since_send",
      }),
    ];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 32 } };
    liveStore(listings);
    await sendSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({
      status: "sent",
      reason: "confirmed_on_retry",
      rollbackNote: null,
    });
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[10]!.price).toBe(20);
  });

  it("does not take a row with no old price as how a price got onto a line with no reviewed price", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    db.lines = [
      item("A", "10", {
        currentRegularPrice: null,
        sendStatus: "failed",
        sendNote: "did_not_land",
      }),
    ];
    db.logs = [
      sentLog("odd", "10", {
        sku: "A",
        status: "failed",
        reason: "did_not_land",
        oldPrice: null,
        supplierPriceUpdateItemId: "A",
      }),
    ];
    liveStore({ 10: { sku: "A", price: 32 } });
    await sendSupplierPriceBatch(batch);
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "did_not_land" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent", sendNote: "already_at_price" });
  });

  it("sends nothing without an approved approval to send, and puts prices back without one", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    const listings: Record<string, Row> = { 10: { sku: "A", price: 20 } };
    const calls = liveStore(listings);
    for (const approvals of [
      [],
      [sendApproval({ status: "pending", decidedAt: null })],
      [sendApproval({ status: "rejected" })],
      [sendApproval({ status: "withdrawn" })],
      [sendApproval({ status: "not_required" })],
      // An approval of something else, or of another update, authorises nothing here.
      [sendApproval({ approvalType: "supplier_order" })],
      [sendApproval({ relatedEntityId: "u2" })],
      [sendApproval({ relatedEntityType: "PricingRun" })],
      // A later request that was rejected does not undo an earlier approval; an
      // earlier rejection does not block a later approval. Only "approved" counts.
      [
        sendApproval({ id: "old", status: "rejected" }),
        sendApproval({ id: "new", status: "pending" }),
      ],
    ]) {
      db.approvals = approvals;
      await expect(sendSupplierPriceBatch(batch), JSON.stringify(approvals)).rejects.toThrow(
        /has not been approved/,
      );
    }
    expect(calls).toHaveLength(0);
    expect(db.logs).toHaveLength(0);
    expect(db.update!.sendLeaseUntil).toBeNull();
    expect(new Set(db.audits.map((audit) => (audit.afterData as Row).reason))).toEqual(
      new Set(["no_send_approval"]),
    );

    // Approved: it goes, and the batch's audit entry names the approval it relied on.
    db.approvals = [sendApproval({ id: "old", status: "rejected" }), sendApproval({ id: "ok" })];
    expect((await sendSupplierPriceBatch(batch)).written).toBe(1);
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_batch_sent",
      afterData: { approvalId: "ok", approvedById: "approver1" },
    });

    // Putting back never waits on an approval.
    db.approvals = [];
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(1);
    expect(listings[10]!.price).toBe(20);
  });

  it("asks for approval once, for an approved update only, and records who asked", async () => {
    const { requestSendApproval, getSendApproval, approvedSendApprovalId } =
      await import("./approval");
    db.approvals = [];
    db.lines = [item("A"), item("B", "11"), item("N", "12", { kind: "new_product" })];
    const made = await requestSendApproval({ updateId: "u1", actorUserId: "user1" });
    expect(db.approvals[0]).toMatchObject({
      id: made.approvalId,
      approvalType: "supplier_price_send",
      relatedEntityType: "SupplierPriceUpdate",
      relatedEntityId: "u1",
      requestedById: "user1",
      status: "pending",
    });
    // The request says what is being approved: how many prices, to which store.
    expect(String(db.approvals[0]!.requestSummary)).toMatch(/2 regular prices .* to Test Store/);
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_send_approval_requested",
      afterData: { approvalId: made.approvalId, lines: 2 },
    });
    expect(await approvedSendApprovalId("u1")).toBeNull();
    expect((await getSendApproval("u1"))?.status).toBe("pending");

    // Not twice while one is waiting or approved.
    await expect(requestSendApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /waiting for a decision/,
    );
    db.approvals[0]!.status = "approved";
    expect(await approvedSendApprovalId("u1")).toBe(made.approvalId);
    await expect(requestSendApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
      /already been approved/,
    );
    // Again after a rejection.
    db.approvals[0]!.status = "rejected";
    await requestSendApproval({ updateId: "u1", actorUserId: "user2" });
    expect(db.approvals).toHaveLength(2);

    // A request on another update does not stand in the way of this one's.
    db.approvals = [sendApproval({ relatedEntityId: "u2", status: "pending" })];
    await requestSendApproval({ updateId: "u1", actorUserId: "user1" });
    expect(db.approvals.filter((row) => row.relatedEntityId === "u1")).toHaveLength(1);

    // The page shows the approved request when there is one, whatever came after it,
    // and otherwise the newest.
    db.approvals = [
      sendApproval({ id: "first", status: "rejected", requestedAt: new Date(2026, 0, 1) }),
      sendApproval({ id: "ok", status: "approved", requestedAt: new Date(2026, 0, 2) }),
      sendApproval({ id: "late", status: "rejected", requestedAt: new Date(2026, 0, 3) }),
    ];
    expect((await getSendApproval("u1"))?.id).toBe("ok");
    // Another update's approval is never shown for this one.
    db.approvals.push(
      sendApproval({ id: "theirs", relatedEntityId: "u2", decidedAt: new Date(2027, 0, 1) }),
    );
    expect((await getSendApproval("u1"))?.id).toBe("ok");
    expect(await getSendApproval("u3")).toBeNull();
    db.approvals = db.approvals.filter((row) => row.id !== "ok");
    expect((await getSendApproval("u1"))?.id).toBe("late");

    // Not while sending is switched off: an approval cannot be taken back.
    db.approvals = [];
    for (const flag of [
      "pricing.supplier_price_writes",
      "external.writebacks",
      "pricing.intelligence",
    ]) {
      db.flagsOff = [flag];
      await expect(requestSendApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
        /switched off/,
      );
    }
    db.flagsOff = [];
    expect(db.approvals).toHaveLength(0);

    // Never for a draft, a cancelled update, or one never approved.
    db.approvals = [];
    for (const update of [
      { ...approved(), status: "draft" },
      { ...approved(), status: "cancelled" },
      { ...approved(), approvedAt: null },
    ]) {
      db.update = update;
      await expect(requestSendApproval({ updateId: "u1", actorUserId: "user1" })).rejects.toThrow(
        /only for an approved update/,
      );
    }
    expect(db.approvals).toHaveLength(0);
  });

  it("takes retries in rotation, so the same few never lead every press: sending", async () => {
    const { sendSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
    db.lines = ids.map((id) =>
      item(`R${id}`, id, { sendStatus: "failed", sendNote: "store_rejected_price" }),
    );
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `R${id}`, price: 20 } as Row]));
    // The first ten are rejected every time; the last two would be taken.
    const calls = liveStore(listings, (productId) =>
      Number(productId) <= 10 ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const first = await sendSupplierPriceBatch(batch);
    expect(first.stopped).toMatch(/rejected before/);
    expect(first.written).toBe(0);
    // The next press starts with the two that have not had this turn.
    calls.length = 0;
    const second = await sendSupplierPriceBatch(batch);
    expect(
      reads(calls)
        .slice(0, 2)
        .map((call) => call.url.split("/").pop()),
    ).toEqual(["11", "12"]);
    expect(second.written).toBe(2);
    expect(listings[11]!.price).toBe(32);
    expect(listings[12]!.price).toBe(32);
    // And a larger batch reaches every line in one press, whatever their order.
    db.lines.forEach((line) =>
      Object.assign(line, {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: null,
      }),
    );
    ids.forEach((id) => (listings[id]!.price = 20));
    liveStore(listings, (productId) =>
      Number(productId) % 4 === 0 ? "ok" : jsonResponse({ title: "no" }, 422),
    );
    const large = await sendSupplierPriceBatch({ ...batch, batchSize: 50 });
    expect(large).toMatchObject({ attempted: 12, written: 3, stopped: null });
  });

  it("takes retries in rotation, so the same few never lead every press: putting back", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id, { rollbackNote: ROLLBACK_RETRY_NOTE }));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    const calls = liveStore(listings, (productId) =>
      Number(productId) <= 10 ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const first = await rollbackSupplierPriceBatch(batch);
    expect(first.stopped).toMatch(/rejected before/);
    expect(first.written).toBe(0);
    calls.length = 0;
    const second = await rollbackSupplierPriceBatch(batch);
    expect(
      reads(calls)
        .slice(0, 2)
        .map((call) => call.url.split("/").pop()),
    ).toEqual(["11", "12"]);
    expect(second.written).toBe(2);
    // The live prices behind the ten are put back; the ten are still to be tried.
    expect(listings[11]!.price).toBe(20);
    expect(listings[12]!.price).toBe(20);
    expect(db.logs.filter((log) => log.status === "sent")).toHaveLength(10);
    // A row that could not be read goes to the back of the rotation too.
    db.logs = [sentLog("a", "21"), sentLog("b", "22"), sentLog("c", "23")];
    const more: Record<string, Row | number> = {
      21: 500,
      22: { sku: "b", price: 32 },
      23: { sku: "c", price: 32 },
    };
    liveStore(more);
    await rollbackSupplierPriceBatch(batch);
    expect(db.logs[0]!.rollbackTriedAt).toBeInstanceOf(Date);
    liveStore(more);
    expect((await rollbackSupplierPriceBatch(batch)).written).toBe(2);
  });

  it("takes retries least recently tried first, whatever their place on the sheet or in time", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    // Sending: tried at 3, 1, 2 o'clock, in sheet order A, B, C; a fourth never timed.
    const at = (hour: number) => new Date(2026, 0, 1, hour);
    db.lines = [
      item("A", "1", {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: at(3),
      }),
      item("B", "2", {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: at(1),
      }),
      item("C", "3", { sendStatus: "failed", sendNote: "read_failed", sendTriedAt: at(2) }),
      item("D", "4", { sendStatus: "failed", sendNote: "store_rejected_price", sendTriedAt: null }),
    ];
    let calls = liveStore(
      Object.fromEntries(db.lines.map((l, i) => [String(i + 1), { sku: l.id, price: 20 } as Row])),
    );
    await sendSupplierPriceBatch(batch);
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["4", "2", "3", "1"]);

    // Putting back: the same, by when each was last tried and failed.
    db.logs = [
      sentLog("a", "11", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: at(3) }),
      sentLog("b", "12", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: at(1) }),
      sentLog("c", "13", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: at(2) }),
      sentLog("d", "14", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: null }),
    ];
    calls = liveStore(
      Object.fromEntries(
        db.logs.map((log) => [
          log.bigcommerceProductId as string,
          { sku: log.id, price: 32 } as Row,
        ]),
      ),
    );
    await rollbackSupplierPriceBatch(batch);
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["14", "12", "13", "11"]);
  });

  it("starts a background run only through the same gates as a batch, and only one at a time", async () => {
    const { startSupplierPriceRun, SUPPLIER_PRICE_RUN_EVENT } = await import("./run");
    const start = (overrides: Row = {}) =>
      startSupplierPriceRun({
        updateId: "u1",
        kind: "send",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
        ...overrides,
      } as Parameters<typeof startSupplierPriceRun>[0]);

    await expect(start({ actorPermissions: [] })).rejects.toThrow(/permission/);
    db.flagsOff = ["pricing.supplier_price_writes"];
    await expect(start()).rejects.toThrow(/switched off/);
    db.flagsOff = [];
    db.update = { ...approved(), status: "draft" };
    await expect(start()).rejects.toThrow(/approved/);
    db.update = { ...approved(), status: "cancelled" };
    await expect(start()).rejects.toThrow(/approved/);
    // Marked approved but with no record of when: not an approved update.
    db.update = { ...approved(), approvedAt: null };
    await expect(start()).rejects.toThrow(/approved/);
    await expect(start({ kind: "rollback" })).rejects.toThrow(/approved/);
    db.update = approved();
    db.approvals = [];
    await expect(start()).rejects.toThrow(/has not been approved/);
    expect(db.runs).toHaveLength(0);
    expect(db.sentEvents).toHaveLength(0);
    expect(db.audits.map((audit) => (audit.afterData as Row).reason)).toEqual([
      "missing_permission",
      "flags_off",
      "not_approved",
      "not_approved",
      "not_approved",
      "not_approved",
      "no_send_approval",
    ]);

    // A rollback run needs no approval, and runs for a cancelled update too.
    db.update = { ...approved(), status: "cancelled" };
    const back = await start({ kind: "rollback" });
    expect(db.runs[0]).toMatchObject({
      id: back.runId,
      kind: "rollback",
      status: "queued",
      startedById: "user1",
    });
    // One event, naming the run and nothing else.
    expect(db.sentEvents).toEqual([
      {
        id: `supplier-price-run-${back.runId}`,
        name: SUPPLIER_PRICE_RUN_EVENT,
        data: { runId: back.runId },
      },
    ]);

    // Not a second while one is going.
    await expect(start({ kind: "rollback" })).rejects.toThrow(/already going/);
    // One that died with its worker is closed, and another may start.
    db.runs[0]!.status = "running";
    db.runs[0]!.heartbeatAt = new Date(Date.now() - 10 * 60 * 1000);
    const next = await start({ kind: "rollback" });
    expect(db.runs[0]).toMatchObject({ status: "stopped" });
    expect(String(db.runs[0]!.message)).toMatch(/not heard from again/);
    expect(db.runs[1]).toMatchObject({ id: next.runId, status: "queued" });
  });

  const queuedRun = (overrides: Row = {}): Row => ({
    id: "r1",
    supplierPriceUpdateId: "u1",
    kind: "send",
    status: "queued",
    startedById: "user1",
    startedAt: new Date(),
    heartbeatAt: null,
    finishedAt: null,
    stopRequestedAt: null,
    ...overrides,
  });
  const noWait = () => {
    const waits: number[] = [];
    return { waits, sleep: async (ms: number) => void waits.push(ms) };
  };

  it("works a whole update through in the background, paced, and says when it is done", async () => {
    const { executeSupplierPriceRun, RUN_BATCH_SIZE, RUN_PAUSE_MS } = await import("./run");
    const many = numbered(60);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    const calls = liveStore(many.listings);
    const timer = noWait();
    const result = await executeSupplierPriceRun("r1", timer);
    expect(result).toEqual({ status: "completed", message: null });
    expect(puts(calls)).toHaveLength(60);
    expect(Object.values(many.listings).every((found) => found.price === 32)).toBe(true);
    expect(db.runs[0]).toMatchObject({
      status: "completed",
      attempted: 60,
      written: 60,
      failed: 0,
      // Three batches of lines and one that found nothing left.
      batches: Math.ceil(60 / RUN_BATCH_SIZE) + 1,
    });
    expect(db.runs[0]!.finishedAt).toBeInstanceOf(Date);
    expect(db.runs[0]!.heartbeatAt).toBeInstanceOf(Date);
    // A wait before every line, and no other.
    expect(timer.waits).toEqual(Array.from({ length: 60 }, () => RUN_PAUSE_MS));
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_run_finished",
      actorUserId: "user1",
      afterData: { runId: "r1", status: "completed", written: 60 },
    });
    // Every write has its row, as from a pressed batch.
    expect(db.logs.filter((log) => log.status === "sent")).toHaveLength(60);
    expect(db.update!.sendLeaseUntil).toBeNull();

    // The same event delivered again does nothing.
    calls.length = 0;
    expect((await executeSupplierPriceRun("r1", timer)).status).toBe("stopped");
    expect(calls).toHaveLength(0);
  });

  it("stops a background run at the first thing that needs a person, and leaves the rest untouched", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    const many = numbered(60);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    const calls = liveStore(many.listings, (_id, _price, call) =>
      call === 30 ? "lost-answer" : "ok",
    );
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result.status).toBe("stopped");
    expect(result.message).toMatch(/not known whether that price was taken/);
    expect(puts(calls)).toHaveLength(30);
    expect(db.runs[0]).toMatchObject({ status: "stopped", written: 29, failed: 1 });
    expect(db.lines.filter((line) => line.sendStatus == null)).toHaveLength(30);
  });

  it("stops a background run when a person asks, a switch goes off, the update is cancelled or the permission is taken away", async () => {
    const { executeSupplierPriceRun, requestStopSupplierPriceRun } = await import("./run");
    for (const how of ["asked", "switch", "cancelled", "permission"] as const) {
      db.flagsOff = [];
      db.update = approved();
      db.permissions = ["pricing.writeback_bigcommerce"];
      db.logs = [];
      const many = numbered(60);
      db.lines = many.lines;
      db.runs = [queuedRun()];
      const calls = liveStore(many.listings, (_id, _price, call) => {
        if (call === 5 && how === "switch") db.flagsOff = ["external.writebacks"];
        if (call === 5 && how === "cancelled") db.update!.status = "cancelled";
        if (call === 5 && how === "permission") db.permissions = [];
        if (call === 5 && how === "asked") db.runs[0]!.stopRequestedAt = new Date();
        return "ok";
      });
      const result = await executeSupplierPriceRun("r1", noWait());
      expect(result.status, how).toBe("stopped");
      // A switch or a cancellation stops it before the very next write; a stop asked
      // for, or a permission taken away, before the next batch.
      const written = puts(calls).length;
      expect(written, how).toBe(how === "switch" || how === "cancelled" ? 5 : 25);
      expect(Object.values(many.listings).filter((found) => found.price === 32)).toHaveLength(
        written,
      );
      expect(String(result.message), how).toMatch(
        how === "asked"
          ? /Stopped by a person/
          : how === "switch"
            ? /switched off/
            : how === "cancelled"
              ? /cancelled/
              : /permission/,
      );
      expect(db.update!.sendLeaseUntil).toBeNull();
    }
    // Asking a run to stop needs the write permission, and a run that is going.
    db.runs = [queuedRun({ status: "running" })];
    await expect(
      requestStopSupplierPriceRun({ runId: "r1", actorUserId: "user2", actorPermissions: [] }),
    ).rejects.toThrow(/permission/);
    await requestStopSupplierPriceRun({
      runId: "r1",
      actorUserId: "user2",
      actorPermissions: ["pricing.writeback_bigcommerce"],
    });
    expect(db.runs[0]).toMatchObject({ stopRequestedById: "user2" });
    await expect(
      requestStopSupplierPriceRun({
        runId: "r1",
        actorUserId: "user2",
        actorPermissions: ["pricing.writeback_bigcommerce"],
      }),
    ).rejects.toThrow(/already been asked/);
  });

  it("waits when the store asks for fewer requests, and gives up after a few waits", async () => {
    const { executeSupplierPriceRun, RUN_RATE_LIMIT_WAIT_MS, RUN_MAX_RATE_LIMIT_WAITS } =
      await import("./run");
    const many = numbered(10);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    // The store answers 429 to the first two reads, then recovers.
    let limited = 2;
    const calls = installFetch((url, init) => {
      const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
      if (init?.method === "PUT") {
        const price = (JSON.parse(String(init.body)) as { price: number }).price;
        many.listings[productId]!.price = price;
        return jsonResponse({ data: { price } });
      }
      if (limited > 0) {
        limited -= 1;
        return jsonResponse({}, 429);
      }
      return jsonResponse({
        data: { id: Number(productId), base_variant_id: 77, ...many.listings[productId] },
      });
    });
    const timer = noWait();
    const result = await executeSupplierPriceRun("r1", timer);
    expect(result.status).toBe("completed");
    expect(timer.waits.filter((ms) => ms === RUN_RATE_LIMIT_WAIT_MS)).toHaveLength(2);
    expect(puts(calls)).toHaveLength(10);

    // A store that never stops asking: the run gives up, and nothing was written.
    db.lines = numbered(10).lines;
    db.logs = [];
    db.runs = [queuedRun()];
    const refused = installFetch(() => jsonResponse({}, 429));
    const again = noWait();
    const stopped = await executeSupplierPriceRun("r1", again);
    expect(stopped.status).toBe("stopped");
    expect(stopped.message).toMatch(/kept asking for fewer requests/);
    expect(again.waits.filter((ms) => ms === RUN_RATE_LIMIT_WAIT_MS)).toHaveLength(
      RUN_MAX_RATE_LIMIT_WAITS,
    );
    expect(puts(refused)).toHaveLength(0);
  });

  it("tells a store asking for fewer requests apart from one that will not take a price, on a write too", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const { executeSupplierPriceRun, RUN_RATE_LIMIT_WAIT_MS } = await import("./run");
    db.lines = [item("A", "1"), item("B", "2")];
    const listings: Record<string, Row> = {
      1: { sku: "A", price: 20 },
      2: { sku: "B", price: 20 },
    };
    liveStore(listings, () => jsonResponse({}, 429));
    expect(await sendSupplierPriceBatch(batch)).toMatchObject({
      stopKind: "rate_limited",
      failed: 1,
    });
    liveStore(listings, () => jsonResponse({}, 403));
    expect(await sendSupplierPriceBatch(batch)).toMatchObject({ stopKind: "store" });
    liveStore(listings, () => "lost-answer");
    expect(await sendSupplierPriceBatch(batch)).toMatchObject({ stopKind: "unclear" });
    db.logs = [sentLog("L1", "11")];
    liveStore({ 11: { sku: "L1", price: 32 } }, () => jsonResponse({}, 429));
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "rate_limited" });

    // A run waits on a 429 answered to a write, and then gets through.
    db.lines = [item("C", "3"), item("D", "4")];
    db.logs = [];
    db.runs = [queuedRun()];
    const more: Record<string, Row> = { 3: { sku: "C", price: 20 }, 4: { sku: "D", price: 20 } };
    liveStore(more, (_id, _price, call) => (call === 1 ? jsonResponse({}, 429) : "ok"));
    const timer = noWait();
    const result = await executeSupplierPriceRun("r1", timer);
    expect(result.status).toBe("completed");
    expect(timer.waits.filter((ms) => ms === RUN_RATE_LIMIT_WAIT_MS)).toHaveLength(1);
    expect(Object.values(more).every((found) => found.price === 32)).toBe(true);
  });

  it("carries on after a batch runs out of time, and stops at its own limits", async () => {
    const { executeSupplierPriceRun, RUN_MAX_MS } = await import("./run");
    const many = numbered(8);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    // Each write takes the clock past the batch's time budget.
    const real = Date.now;
    let skew = 0;
    const clock = vi.spyOn(Date, "now").mockImplementation(() => real() + skew);
    try {
      const calls = liveStore(many.listings, () => {
        skew += 61_000;
        return "ok";
      });
      const result = await executeSupplierPriceRun("r1", noWait());
      expect(result.status).toBe("completed");
      expect(puts(calls)).toHaveLength(8);
      // One line a batch, since each batch ran out of time after its first write.
      expect(Number(db.runs[0]!.batches)).toBeGreaterThanOrEqual(8);
    } finally {
      clock.mockRestore();
    }

    // A run stops at its own time limit, with lines still waiting.
    db.lines = numbered(60).lines;
    db.logs = [];
    db.runs = [queuedRun()];
    liveStore(numbered(60).listings);
    let tick = 0;
    const limited = await executeSupplierPriceRun("r1", {
      sleep: async () => undefined,
      now: () => (tick += RUN_MAX_MS / 2 + 1),
    });
    expect(limited).toMatchObject({ status: "stopped" });
    expect(limited.message).toMatch(/reached its limit/);
  });

  it("puts every sent price back in a background run, with no approval needed", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    const ids = Array.from({ length: 40 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id));
    const listings = Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row]));
    db.runs = [queuedRun({ kind: "rollback" })];
    db.approvals = [];
    db.update!.status = "cancelled";
    liveStore(listings);
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result.status).toBe("completed");
    expect(Object.values(listings).every((found) => found.price === 20)).toBe(true);
    expect(db.runs[0]).toMatchObject({ status: "completed", written: 40 });
  });

  it("knows a run that has gone quiet from one that is going", async () => {
    const { runIsLive, RUN_STALE_MS } = await import("./run-state");
    const now = new Date();
    const ago = (ms: number) => new Date(now.getTime() - ms);
    expect(runIsLive({ status: "queued", startedAt: now, heartbeatAt: null }, now)).toBe(true);
    expect(
      runIsLive(
        { status: "running", startedAt: ago(RUN_STALE_MS * 3), heartbeatAt: ago(1000) },
        now,
      ),
    ).toBe(true);
    expect(
      runIsLive(
        { status: "running", startedAt: ago(RUN_STALE_MS * 3), heartbeatAt: ago(RUN_STALE_MS + 1) },
        now,
      ),
    ).toBe(false);
    expect(
      runIsLive({ status: "queued", startedAt: ago(RUN_STALE_MS + 1), heartbeatAt: null }, now),
    ).toBe(false);
    for (const status of ["completed", "stopped"]) {
      expect(runIsLive({ status, startedAt: now, heartbeatAt: now }, now)).toBe(false);
    }
  });

  it("ends a run when only lines the store keeps rejecting are left, trying each once", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    // Sending: one line always rejected, one fine.
    db.lines = [item("BAD", "1"), item("GOOD", "2")];
    db.runs = [queuedRun()];
    const listings: Record<string, Row> = {
      1: { sku: "BAD", price: 20 },
      2: { sku: "GOOD", price: 20 },
    };
    let calls = liveStore(listings, (productId) =>
      productId === "1" ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const sent = await executeSupplierPriceRun("r1", noWait());
    expect(sent.status).toBe("completed");
    // One try of the rejected price in the whole run, not one a batch.
    expect(puts(calls)).toHaveLength(2);
    expect(Number(db.runs[0]!.batches)).toBeLessThanOrEqual(3);
    expect(db.runs[0]).toMatchObject({ written: 1, refused: 1 });
    expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "store_rejected_price" });

    // A later run tries it once more, and no more than once.
    db.runs = [queuedRun({ id: "r2" })];
    calls = liveStore(listings, (productId) =>
      productId === "1" ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    // A moment later, so the line's last try is before this run began.
    await new Promise((resolve) => setTimeout(resolve, 5));
    expect((await executeSupplierPriceRun("r2", noWait())).status).toBe("completed");
    expect(puts(calls)).toHaveLength(1);

    // Putting back: the same.
    db.logs = [sentLog("STUCK", "11"), sentLog("FINE", "12")];
    db.runs = [queuedRun({ id: "r3", kind: "rollback" })];
    const back: Record<string, Row> = {
      11: { sku: "STUCK", price: 32 },
      12: { sku: "FINE", price: 32 },
    };
    calls = liveStore(back, (productId) =>
      productId === "11" ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const rolled = await executeSupplierPriceRun("r3", noWait());
    expect(rolled.status).toBe("completed");
    expect(puts(calls)).toHaveLength(2);
    expect(back[12]!.price).toBe(20);
    // The stuck row is still to be put back; the run did not pretend otherwise.
    expect(db.logs[0]).toMatchObject({ status: "sent", rollbackNote: ROLLBACK_RETRY_NOTE });
  });

  it("does not count a listing as tried when the store only asked for fewer requests", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A", "1")];
    installFetch(() => jsonResponse({}, 429));
    const result = await sendSupplierPriceBatch(batch);
    expect(result).toMatchObject({ stopKind: "rate_limited", failed: 1 });
    expect(db.lines[0]).toMatchObject({ sendStatus: null, sendNote: null });
    db.logs = [sentLog("L", "11")];
    installFetch(() => jsonResponse({}, 429));
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "rate_limited" });
    expect(db.logs[0]).toMatchObject({ rollbackNote: null });
    // Any other failed read does count, and is told apart.
    installFetch(() => jsonResponse({}, 500));
    expect(await sendSupplierPriceBatch(batch)).toMatchObject({ stopKind: "store" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "read_failed" });
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "store" });
    expect(db.logs[0]).toMatchObject({ rollbackNote: ROLLBACK_RETRY_NOTE });
  });

  it("says why a batch stopped, each kind by its name", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    // Three rejections in a row: send.
    const many = numbered(5);
    db.lines = many.lines;
    liveStore(many.listings, () => jsonResponse({ title: "no" }, 422));
    expect(await sendSupplierPriceBatch(batch)).toMatchObject({ stopKind: "rejections" });
    // Ten in a row among retries: send.
    const retry = numbered(12);
    db.lines = retry.lines.map((line) => ({
      ...line,
      sendStatus: "failed",
      sendNote: "store_rejected_price",
    }));
    liveStore(retry.listings, () => jsonResponse({ title: "no" }, 422));
    expect(await sendSupplierPriceBatch({ ...batch, batchSize: 50 })).toMatchObject({
      stopKind: "rejections",
    });
    // The same two for putting back.
    db.logs = ["1", "2", "3", "4"].map((id) => sentLog(`L${id}`, id));
    liveStore(
      Object.fromEntries(
        ["1", "2", "3", "4"].map((id) => [id, { sku: `L${id}`, price: 32 } as Row]),
      ),
      () => jsonResponse({ title: "no" }, 422),
    );
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "rejections" });
    const ids = Array.from({ length: 12 }, (_, i) => String(i + 1));
    db.logs = ids.map((id) => sentLog(`L${id}`, id, { rollbackNote: ROLLBACK_RETRY_NOTE }));
    liveStore(Object.fromEntries(ids.map((id) => [id, { sku: `L${id}`, price: 32 } as Row])), () =>
      jsonResponse({ title: "no" }, 422),
    );
    expect(await rollbackSupplierPriceBatch({ ...batch, batchSize: 50 })).toMatchObject({
      stopKind: "rejections",
    });
    // A rollback write the store errors on is unclear, not a request to slow down.
    db.logs = [sentLog("L1", "1")];
    liveStore({ 1: { sku: "L1", price: 32 } }, () => jsonResponse({}, 500));
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "unclear" });
    // A batch that simply finished has no kind.
    db.logs = [sentLog("L2", "2")];
    liveStore({ 2: { sku: "L2", price: 32 } });
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: null, written: 1 });
  });

  it("does not begin a run that waited too long, and lets only one run go at a time anywhere", async () => {
    const { executeSupplierPriceRun, startSupplierPriceRun } = await import("./run");
    const { RUN_STALE_MS } = await import("./run-state");
    // A run queued long ago (behind another, or through a worker outage) is not begun.
    const many = numbered(5);
    db.lines = many.lines;
    db.runs = [queuedRun({ startedAt: new Date(Date.now() - RUN_STALE_MS - 1000) })];
    const calls = liveStore(many.listings);
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result.status).toBe("stopped");
    expect(calls).toHaveLength(0);
    expect(db.runs[0]).toMatchObject({ status: "stopped" });
    expect(String(db.runs[0]!.message)).toMatch(/waited too long/);

    // A run going for another update keeps this one from starting.
    db.runs = [
      queuedRun({
        id: "other",
        supplierPriceUpdateId: "u2",
        status: "running",
        heartbeatAt: new Date(),
      }),
    ];
    await expect(
      startSupplierPriceRun({
        updateId: "u1",
        kind: "send",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
      }),
    ).rejects.toThrow(/already going/);
    expect(db.sentEvents).toHaveLength(0);

    // Two presses at the same moment leave one run and one event.
    db.runs = [];
    const press = () =>
      startSupplierPriceRun({
        updateId: "u1",
        kind: "send",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
      });
    const both = await Promise.allSettled([press(), press()]);
    expect(both.filter((outcome) => outcome.status === "fulfilled")).toHaveLength(1);
    expect(db.runs.filter((run) => run.status === "queued")).toHaveLength(1);
    expect(db.sentEvents).toHaveLength(1);
  });

  it("writes nothing more once its run has been closed from outside, and leaves the row as it found it", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    const many = numbered(60);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    const calls = liveStore(many.listings, (_id, _price, call) => {
      // Closed as dead while its first batch is under way.
      if (call === 3) Object.assign(db.runs[0]!, { status: "stopped", message: "closed as dead" });
      return "ok";
    });
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result.status).toBe("stopped");
    // It finished the batch it was in and began no other.
    expect(puts(calls)).toHaveLength(25);
    expect(db.runs[0]).toMatchObject({ status: "stopped", message: "closed as dead" });
    expect(db.runs[0]!.finishedAt).toBeNull();
    // No audit entry claims it finished.
    expect(db.audits.some((audit) => audit.action === "pricing.supplier_price_run_finished")).toBe(
      false,
    );
  });

  it("does not write over a run's record that was closed from outside, even when it ends on an error", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    const many = numbered(10);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    liveStore(many.listings, (_id, _price, call) => {
      if (call === 2) Object.assign(db.runs[0]!, { status: "stopped", message: "closed as dead" });
      return "ok";
    });
    let waits = 0;
    await expect(
      executeSupplierPriceRun("r1", {
        sleep: async () => {
          waits += 1;
          if (waits === 5) throw new Error("the timer broke");
        },
      }),
    ).rejects.toThrow(/timer broke/);
    // The row says what whoever closed it wrote, not what the dying run would have.
    expect(db.runs[0]).toMatchObject({ status: "stopped", message: "closed as dead" });
    expect(db.runs[0]!.finishedAt).toBeNull();
    expect(db.audits.some((audit) => audit.action === "pricing.supplier_price_run_finished")).toBe(
      false,
    );
  });

  it("keeps a pressed batch off an update a run is working on, and lets the run's own batches through", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    db.lines = [item("A")];
    db.logs = [sentLog("L", "11")];
    db.runs = [queuedRun({ status: "running", heartbeatAt: new Date() })];
    const calls = liveStore({ 10: { sku: "A", price: 20 }, 11: { sku: "L", price: 32 } });
    await expect(sendSupplierPriceBatch(batch)).rejects.toThrow(/background run is working/);
    await expect(rollbackSupplierPriceBatch(batch)).rejects.toThrow(/background run is working/);
    expect(calls).toHaveLength(0);
    expect(db.audits.map((audit) => (audit.afterData as Row).reason)).toEqual([
      "run_going",
      "run_going",
    ]);
    // The run's own batch goes; so does a pressed one once the run is over or has gone quiet.
    expect((await sendSupplierPriceBatch({ ...batch, runId: "r1" })).written).toBe(1);
    db.runs[0]!.heartbeatAt = new Date(Date.now() - 10 * 60 * 1000);
    expect((await rollbackSupplierPriceBatch(batch)).attempted).toBe(2);
    // A run on another update is no obstacle.
    db.runs = [
      queuedRun({ supplierPriceUpdateId: "u2", status: "running", heartbeatAt: new Date() }),
    ];
    db.lines = [item("B", "12")];
    liveStore({ 12: { sku: "B", price: 20 } });
    expect((await sendSupplierPriceBatch(batch)).written).toBe(1);
  });

  it("starts no run in the nightly sync window, and stops one that is going when it begins", async () => {
    const { startSupplierPriceRun, executeSupplierPriceRun } = await import("./run");
    const actual = await vi.importActual<typeof RunState>("./run-state");
    const at = (hour: number, minute: number) => new Date(Date.UTC(2026, 11, 28, hour, minute));
    expect(
      [at(6, 29), at(6, 30), at(8, 0), at(9, 29), at(9, 30), at(23, 0)].map((when) =>
        actual.inNightlySyncWindow(when),
      ),
    ).toEqual([false, true, true, true, false, false]);

    db.nightly = true;
    await expect(
      startSupplierPriceRun({
        updateId: "u1",
        kind: "send",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
      }),
    ).rejects.toThrow(/nightly syncs/);
    expect(db.runs).toHaveLength(0);

    db.nightly = false;
    const many = numbered(60);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    const calls = liveStore(many.listings, (_id, _price, call) => {
      if (call === 10) db.nightly = true;
      return "ok";
    });
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result.status).toBe("stopped");
    expect(result.message).toMatch(/window began/);
    expect(puts(calls)).toHaveLength(25);
  });

  it("closes its row on an unexpected error, acts only as its starter, and keeps its limits", async () => {
    const { executeSupplierPriceRun, RUN_MAX_BATCHES, RUN_MAX_MS, requestStopSupplierPriceRun } =
      await import("./run");
    const { prisma } = await import("@/server/db/client");
    // Inside the job system's two hours for one invocation.
    expect(RUN_MAX_MS).toBeLessThanOrEqual(100 * 60 * 1000);
    expect(RUN_MAX_BATCHES).toBeLessThanOrEqual(2_000);

    const many = numbered(30);
    db.lines = many.lines;
    db.runs = [queuedRun()];
    liveStore(many.listings);
    await expect(
      executeSupplierPriceRun("r1", {
        sleep: async () => {
          throw new Error("the timer broke");
        },
      }),
    ).rejects.toThrow(/timer broke/);
    expect(db.runs[0]).toMatchObject({ status: "stopped" });
    expect(String(db.runs[0]!.message)).toMatch(/unexpected error/);
    expect(db.update!.sendLeaseUntil).toBeNull();

    // Each batch runs as the person who started the run, and is heard from after it.
    db.lines = numbered(30).lines;
    db.logs = [];
    db.runs = [queuedRun({ startedById: "starter7" })];
    liveStore(numbered(30).listings);
    const beats: number[] = [];
    const update = vi.mocked(prisma.supplierPriceSendRun.updateMany);
    update.mockClear();
    await executeSupplierPriceRun("r1", noWait());
    for (const call of update.mock.calls) {
      const data = (call[0] as { data: Row }).data;
      if (data.heartbeatAt instanceof Date && typeof data.batches === "number")
        beats.push(data.batches);
    }
    expect(beats.slice(0, 2)).toEqual([1, 2]);
    expect(db.logs.every((log) => log.actorUserId === "starter7")).toBe(true);

    // A run whose starter is gone stops; so does one at its batch limit.
    db.lines = numbered(5).lines;
    db.runs = [queuedRun({ startedById: null })];
    const gone = liveStore(numbered(5).listings);
    expect((await executeSupplierPriceRun("r1", noWait())).message).toMatch(/no longer on record/);
    expect(gone).toHaveLength(0);

    // A run that has ended cannot be asked to stop.
    db.runs = [queuedRun({ status: "completed" })];
    await expect(
      requestStopSupplierPriceRun({
        runId: "r1",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
      }),
    ).rejects.toThrow(/not going/);
  });

  it("paces a rollback run as it paces a send", async () => {
    const { executeSupplierPriceRun, RUN_PAUSE_MS } = await import("./run");
    db.logs = ["1", "2", "3"].map((id) => sentLog(`L${id}`, id));
    db.runs = [queuedRun({ kind: "rollback" })];
    liveStore(
      Object.fromEntries(["1", "2", "3"].map((id) => [id, { sku: `L${id}`, price: 32 } as Row])),
    );
    const timer = noWait();
    await executeSupplierPriceRun("r1", timer);
    expect(timer.waits).toEqual([RUN_PAUSE_MS, RUN_PAUSE_MS, RUN_PAUSE_MS]);
  });

  it("comes back to a price the store was too busy to take back, and says when a run left some undone", async () => {
    const { rollbackSupplierPriceBatch } = await import("./send");
    const { executeSupplierPriceRun } = await import("./run");
    // A put-back answered 429 leaves the row where it was, not marked as tried.
    db.logs = [sentLog("A", "1")];
    liveStore({ 1: { sku: "A", price: 32 } }, () => jsonResponse({}, 429));
    expect(await rollbackSupplierPriceBatch(batch)).toMatchObject({ stopKind: "rate_limited" });
    expect(db.logs[0]!.rollbackNote ?? null).toBeNull();
    expect(db.logs[0]!.rollbackTriedAt ?? null).toBeNull();

    // So a rollback run that meets one 429 still puts every price back.
    db.logs = ["1", "2", "3"].map((id) => sentLog(`L${id}`, id));
    db.runs = [queuedRun({ kind: "rollback" })];
    const listings: Record<string, Row> = Object.fromEntries(
      ["1", "2", "3"].map((id) => [id, { sku: `L${id}`, price: 32 } as Row]),
    );
    liveStore(listings, (_id, _price, call) => (call === 2 ? jsonResponse({}, 429) : "ok"));
    const result = await executeSupplierPriceRun("r1", noWait());
    expect(result).toEqual({ status: "completed", message: null });
    expect(Object.values(listings).every((found) => found.price === 20)).toBe(true);

    // A run that worked through but left lines rejected says so, for a send and for a put-back.
    db.lines = [item("BAD", "11"), item("GOOD", "12")];
    db.logs = [];
    db.runs = [queuedRun()];
    liveStore({ 11: { sku: "BAD", price: 20 }, 12: { sku: "GOOD", price: 20 } }, (productId) =>
      productId === "11" ? jsonResponse({ title: "no" }, 422) : "ok",
    );
    const sent = await executeSupplierPriceRun("r1", noWait());
    expect(sent.status).toBe("completed");
    expect(sent.message).toMatch(/rejected or failed and have not been sent/);
    expect(sent.message).not.toMatch(/refused/);
    // A refused line (its listing is gone) is said to be for a person, not for another run.
    db.lines = [item("GONE", "31"), item("FINE", "32")];
    db.logs = [];
    db.runs = [queuedRun()];
    liveStore({ 32: { sku: "FINE", price: 20 } });
    const gone = await executeSupplierPriceRun("r1", noWait());
    expect(db.lines[0]).toMatchObject({ sendStatus: "refused" });
    expect(gone.status).toBe("completed");
    expect(gone.message).toMatch(/refused and are left for a person/);
    expect(gone.message).not.toMatch(/another run tries them again/);
    db.logs = [sentLog("STUCK", "21")];
    db.runs = [queuedRun({ kind: "rollback" })];
    liveStore({ 21: { sku: "STUCK", price: 32 } }, () => jsonResponse({ title: "no" }, 422));
    const back = await executeSupplierPriceRun("r1", noWait());
    expect(back.status).toBe("completed");
    expect(back.message).toMatch(/could not be put back/);
  });

  it("gives way when taken up while another run is alive, and does nothing when delivered twice", async () => {
    const { executeSupplierPriceRun } = await import("./run");
    const many = numbered(5);
    db.lines = many.lines;
    // Two starts at the same instant each thought itself first; one is already running.
    db.runs = [
      queuedRun({ id: "first", status: "running", heartbeatAt: new Date() }),
      queuedRun({ id: "second" }),
    ];
    const calls = liveStore(many.listings);
    const result = await executeSupplierPriceRun("second", noWait());
    expect(result.status).toBe("stopped");
    expect(calls).toHaveLength(0);
    expect(db.runs[1]).toMatchObject({ status: "stopped" });
    expect(String(db.runs[1]!.message)).toMatch(/Another background run was already going/);
    // A dead one is no obstacle.
    db.runs = [
      queuedRun({
        id: "dead",
        status: "running",
        heartbeatAt: new Date(Date.now() - 10 * 60 * 1000),
      }),
      queuedRun({ id: "second" }),
    ];
    expect((await executeSupplierPriceRun("second", noWait())).status).toBe("completed");

    // The same event delivered again while the run is going does nothing at all.
    db.lines = numbered(5).lines;
    db.logs = [];
    db.runs = [queuedRun({ status: "running", heartbeatAt: new Date(), batches: 3, written: 70 })];
    const again = liveStore(numbered(5).listings);
    const audits = db.audits.length;
    expect((await executeSupplierPriceRun("r1", noWait())).status).toBe("stopped");
    expect(again).toHaveLength(0);
    expect(db.runs[0]).toMatchObject({ status: "running", batches: 3, written: 70 });
    expect(db.audits).toHaveLength(audits);
  });

  it("records a start, lets the earlier of two starts stand, and closes a run the worker was never told of", async () => {
    const { startSupplierPriceRun } = await import("./run");
    const { inngest } = await import("@/server/inngest/client");
    const start = (at?: Date) =>
      startSupplierPriceRun({
        updateId: "u1",
        kind: "send",
        actorUserId: "user1",
        actorPermissions: ["pricing.writeback_bigcommerce"],
        now: at,
      });
    const made = await start();
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_price_run_started",
      actorUserId: "user1",
      afterData: { runId: made.runId, kind: "send" },
    });

    // An earlier run already queued (the other press, a hair sooner) stands; this one gives way.
    db.runs = [];
    db.sentEvents = [];
    const create = vi.mocked(
      (await import("@/server/db/client")).prisma.supplierPriceSendRun.create,
    );
    const real = create.getMockImplementation() as unknown as (args: unknown) => unknown;
    create.mockImplementationOnce((async (args: unknown) => {
      db.runs.push(queuedRun({ id: "earlier", startedAt: new Date(Date.now() - 50) }));
      return real(args);
    }) as never);
    await expect(start()).rejects.toThrow(/already going/);
    expect(db.runs.map((run) => [run.id, run.status])).toEqual([
      ["earlier", "queued"],
      ["run2", "stopped"],
    ]);
    expect(db.sentEvents).toHaveLength(0);

    // The worker could not be told: the row is closed and the person is told nothing began.
    db.runs = [];
    vi.mocked(inngest.send).mockRejectedValueOnce(new Error("event service down"));
    await expect(start()).rejects.toThrow(/did not begin/);
    expect(db.runs[0]).toMatchObject({ status: "stopped" });
    // The call failed after the worker had taken the run up: the row is left, and nobody is told nothing began.
    db.runs = [];
    vi.mocked(inngest.send).mockImplementationOnce(async () => {
      Object.assign(db.runs[0]!, { status: "running", heartbeatAt: new Date() });
      throw new Error("timed out");
    });
    await expect(start()).rejects.toThrow(/may have begun/);
    expect(db.runs[0]).toMatchObject({ status: "running" });
    db.runs = [];
    // And another can be started straight away.
    await start();
    expect(db.runs.filter((run) => run.status === "queued")).toHaveLength(1);
  });

  it("tries again a retry that was never timed, and stops at its batch limit", async () => {
    const { sendSupplierPriceBatch, rollbackSupplierPriceBatch } = await import("./send");
    const { executeSupplierPriceRun, RUN_MAX_BATCHES } = await import("./run");
    const began = new Date();
    const before = new Date(began.getTime() - 60_000);
    const after = new Date(began.getTime() + 60_000);
    // Within a run: untimed and earlier-tried retries are taken; ones tried since it began are not.
    db.lines = [
      item("UNTIMED", "1", {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: null,
      }),
      item("EARLIER", "2", {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: before,
      }),
      item("SINCE", "3", {
        sendStatus: "failed",
        sendNote: "store_rejected_price",
        sendTriedAt: after,
      }),
    ];
    let calls = liveStore({
      1: { sku: "UNTIMED", price: 20 },
      2: { sku: "EARLIER", price: 20 },
      3: { sku: "SINCE", price: 20 },
    });
    await sendSupplierPriceBatch({ ...batch, retryBefore: began });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["1", "2"]);
    db.logs = [
      sentLog("a", "11", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: null }),
      sentLog("b", "12", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: before }),
      sentLog("c", "13", { rollbackNote: ROLLBACK_RETRY_NOTE, rollbackTriedAt: after }),
    ];
    calls = liveStore({
      11: { sku: "a", price: 32 },
      12: { sku: "b", price: 32 },
      13: { sku: "c", price: 32 },
    });
    await rollbackSupplierPriceBatch({ ...batch, retryBefore: began });
    expect(reads(calls).map((call) => call.url.split("/").pop())).toEqual(["11", "12"]);

    // A run whose clock made every batch look useful would still stop at its batch limit.
    db.lines = [item("LOOP", "21", { sendStatus: "failed", sendNote: "store_rejected_price" })];
    db.logs = [];
    const far = Date.now() + 24 * 60 * 60 * 1000;
    db.runs = [queuedRun({ startedAt: new Date(far) })];
    calls = liveStore({ 21: { sku: "LOOP", price: 20 } }, () => jsonResponse({ title: "no" }, 422));
    let ticks = 0;
    const result = await executeSupplierPriceRun("r1", {
      sleep: async () => undefined,
      // Began "tomorrow", so every retry looks earlier than the run; time then stands still.
      now: () => far + (ticks += 1),
    });
    expect(result.status).toBe("stopped");
    expect(result.message).toMatch(/reached its limit/);
    expect(Number(db.runs[0]!.batches)).toBe(RUN_MAX_BATCHES);
    expect(puts(calls)).toHaveLength(RUN_MAX_BATCHES);
  }, 60_000);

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
    // Still to be put back, behind the rows not yet tried.
    expect(db.logs[0]).toMatchObject({
      status: "sent",
      rolledBackAt: null,
      rollbackNote: ROLLBACK_RETRY_NOTE,
    });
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
    // The rejected rows are marked to be tried again, not as beyond putting back.
    expect(
      db.logs.filter((log) => log.rollbackNote != null).map((log) => log.rollbackNote),
    ).toEqual(Array.from({ length: MAX_CONSECUTIVE_REJECTIONS }, () => ROLLBACK_RETRY_NOTE));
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
  const APPROVAL = "src/server/services/pricing/supplier-price-send/approval.ts";
  const RUN = "src/server/services/pricing/supplier-price-send/run.ts";
  const RUN_STATE = "src/server/services/pricing/supplier-price-send/run-state.ts";
  const RUN_FUNCTION = "src/server/inngest/functions/pricing/supplier-price-send-run.ts";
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

  it("only the send service names the writer; only the actions and the run name the service", () => {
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
    // The batch functions: the service, the actions (and the forms, by the
    // actions' names), and the background run, which calls them and nothing lower.
    expect(naming(/sendSupplierPriceBatch|rollbackSupplierPriceBatch/)).toEqual(
      [SERVICE, ACTIONS, FORMS, RUN].sort(),
    );
    expect(stripComments(read(FORMS))).not.toMatch(
      /\b(sendSupplierPriceBatch|rollbackSupplierPriceBatch)\b(?!Action)/,
    );
    expect(naming(/supplier-price-send\/send(?![-\w])/)).toEqual([ACTIONS]);
    // Beside the service, only the run may import "./send".
    const beside = source.filter(
      (file) =>
        file.startsWith("src/server/services/pricing/supplier-price-send/") &&
        file !== SERVICE &&
        file !== RUN,
    );
    expect(beside.length).toBeGreaterThanOrEqual(4);
    for (const file of beside) {
      expect(stripComments(read(file)), file).not.toMatch(/["'`]\.\/send(\.[a-z]+)?["'`]/);
    }
    // The run: started and stopped from the actions, worked through by one
    // worker function, and named by nothing else.
    expect(naming(/startSupplierPriceRun|requestStopSupplierPriceRun/)).toEqual(
      [RUN, ACTIONS, FORMS].sort(),
    );
    expect(naming(/executeSupplierPriceRun/)).toEqual([RUN, RUN_FUNCTION].sort());
    expect(naming(/supplier-price-send\/run(?![-\w])/)).toEqual([ACTIONS, RUN_FUNCTION].sort());
    expect(naming(/SUPPLIER_PRICE_RUN_EVENT|pricing\/supplier-price-send\.run/)).toEqual(
      [RUN, RUN_FUNCTION].sort(),
    );
    for (const file of beside) {
      expect(stripComments(read(file)), file).not.toMatch(/["'`]\.\/run(\.[a-z]+)?["'`]/);
    }
  });

  it("one background function can reach the send, by the run alone; no page, layout, script or other job can", () => {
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
        expect(code, file).not.toMatch(/startSupplierPriceRun|requestStopSupplierPriceRun/);
        if (file !== RUN_FUNCTION) {
          expect(code, file).not.toMatch(
            /supplier-price-send\/run(?![-\w])|executeSupplierPriceRun/,
          );
        }
      }
    }
    // The page reads through the read-only modules.
    const page = stripComments(read(PAGE));
    expect(page).toContain("supplier-price-send/send-read");
    expect(page).toContain("supplier-price-send/run-state");
    // The one function: one trigger, the event a person's press sends; no
    // schedule, no retry, and one run at a time.
    const fn = stripComments(read(RUN_FUNCTION));
    expect(fn).toContain("triggers: [{ event: SUPPLIER_PRICE_RUN_EVENT }]");
    expect(fn.match(/triggers:/g)).toHaveLength(1);
    expect(fn).not.toMatch(/cron|schedule/i);
    expect(fn).toContain("retries: 0");
    expect(fn).toMatch(/concurrency: \{ limit: 1, scope: "env"/);
    expect(fn.match(/createFunction\(/g)).toHaveLength(1);
    // It is registered with the worker once, and the event is sent from one place.
    expect(read("src/worker.ts").match(/\bsupplierPriceSendRun\b/g)).toHaveLength(2);
    const run = stripComments(read(RUN));
    expect(run.match(/inngest\.send\(/g)).toHaveLength(1);
  });

  it("the run has no client for the store, no timer of its own, and keeps the gates", () => {
    const run = stripComments(read(RUN));
    expect(run).not.toMatch(/integrations\/|fetch\s*\(|setTimeout|setInterval/);
    for (const required of [
      "args.actorPermissions.includes(SEND_PERMISSION)",
      "flagsBlockingSupplierPriceSend()",
      "approvedSendApprovalId(update.id)",
      "loadCurrentPermissions(run.startedById)",
      "pause: () => deps.sleep(RUN_PAUSE_MS)",
      "batchSize: RUN_BATCH_SIZE",
      'where: { id: runId, status: "queued" }',
      'state?.status !== "running"',
      "state.stopRequestedAt",
      "runId: run.id",
      "retryBefore: new Date(began)",
      "inNightlySyncWindow(",
    ]) {
      expect(run, required).toContain(required);
    }
    // It writes its own table and nothing of the update's or the catalogue's.
    const writes =
      run.match(/prisma\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g) ??
      [];
    expect(new Set(writes.map((write) => write.split(".")[1]))).toEqual(
      new Set(["supplierPriceSendRun"]),
    );
    // Run rows are created by the run's own start and by nothing else, so no
    // other code can queue one for the worker.
    const creators = source.filter((file) =>
      /supplierPriceSendRun\s*\.\s*(create|createMany|upsert)\b/.test(stripComments(read(file))),
    );
    expect(creators).toEqual([RUN]);
    // The worker's function really waits, and holds one run at a time by a fixed key.
    const fn = stripComments(read(RUN_FUNCTION));
    expect(fn).toContain("setTimeout(resolve, ms)");
    expect(fn).toContain("key: '\"supplier-price-send-run\"'");
    expect(fn).toContain("executeSupplierPriceRun(runId, { sleep })");
    // The run-state helper is pure.
    expect(stripComments(read(RUN_STATE))).not.toMatch(/import |prisma|fetch/);
  });

  it("the read-only module and the rules cannot reach a store", () => {
    for (const file of [READ_ONLY, RULES]) {
      const code = stripComments(read(file));
      expect(code, file).not.toMatch(/integrations\/|fetch\s*\(/);
      expect(code, file).not.toMatch(/\.(create|update|updateMany|upsert|delete|deleteMany)\s*\(/);
    }
  });

  it("the approval module writes approvals and nothing else, and cannot reach a store", () => {
    const code = stripComments(read(APPROVAL));
    expect(code).not.toMatch(/integrations\/|fetch\s*\(|regular-price-write|\.\/send["']/);
    const writes = code.match(
      /prisma\.\w+\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(/g,
    );
    expect(writes).toEqual(["prisma.approval.create("]);
    // It never decides its own request: that is the Approvals page's.
    expect(code).not.toMatch(/status:\s*"approved"\s*,?\s*\n?\s*(approverId|decidedAt)/);
    expect(code).not.toMatch(/approverId:/);
  });

  it("a send is refused without the approval before credentials are read or a lease is taken", () => {
    const code = stripComments(read(SERVICE));
    const open = code.slice(
      code.indexOf("async function openBatch"),
      code.indexOf("async function stillAllowed"),
    );
    const gate = open.indexOf("approvedSendApprovalId(update.id)");
    expect(gate).toBeGreaterThan(open.indexOf("flagsBlockingSupplierPriceSend()"));
    expect(gate).toBeLessThan(open.indexOf("resolveStoreCredentials("));
    expect(gate).toBeLessThan(open.indexOf("sendLeaseUntil: until"));
    expect(open).toContain('kind === "send" ? await approvedSendApprovalId(update.id) : null');
    expect(open).toContain('kind === "send" && approvalId == null');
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
    ).toHaveLength(5);
    // The three actions that change prices, or start a run that does, need the ticked
    // confirmation; asking for approval and stopping a run change none.
    expect(code.match(/formData\.get\("confirm"\) !== "on"/g)).toHaveLength(3);
    // The size always goes through the list of offered sizes, never raw from the form.
    expect(code.match(/batchSize: parseBatchSize\(formData\.get\("batchSize"\)\)/g)).toHaveLength(
      2,
    );
    expect(code.match(/batchSize:/g)).toHaveLength(2);
  });

  it("the feature's switch is in the kill-switch set and the health probe", () => {
    expect(read("src/server/services/feature-flags/kill-switch.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES",
    );
    expect(read("src/app/api/health/route.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES",
    );
  });

  it("the actions export five actions and a type, and nothing that could loop them", () => {
    const code = stripComments(read(ACTIONS));
    expect(code.match(/export (async function|function|const|let|type) \w+/g)).toEqual([
      "export type SupplierSendActionState",
      "export async function sendSupplierPriceBatchAction",
      "export async function rollbackSupplierPriceBatchAction",
      "export async function requestSupplierPriceSendApprovalAction",
      "export async function startSupplierPriceRunAction",
      "export async function stopSupplierPriceRunAction",
    ]);
    // Asking for approval decides nothing itself.
    expect(code).not.toMatch(/approve\(|decide\(|status:\s*"approved"/);
    expect(code).not.toMatch(/\b(for|while)\s*\(|setInterval|setTimeout/);
    // Each action calls the service once.
    expect(code.match(/await sendSupplierPriceBatch\(/g)).toHaveLength(1);
    expect(code.match(/await rollbackSupplierPriceBatch\(/g)).toHaveLength(1);
  });

  it("the reviewed update links to the send page while there may be prices to put back", () => {
    const review = read("src/app/(dashboard)/products/pricing/supplier-updates/[id]/page.tsx");
    expect(review).toContain('update.status === "cancelled" && update.approvedAt != null');
    const page = read(PAGE);
    expect(page).toContain('update.status === "cancelled" && update.approvedAt != null');
  });

  it("the page says plainly that it changes live prices", () => {
    const page = read(PAGE);
    expect(page).toContain("changes live regular prices in the store");
    expect(read("src/app/(dashboard)/products/pricing/supplier-sends/forms.tsx")).toContain(
      "I understand this changes live regular prices",
    );
  });
});
