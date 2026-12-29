/**
 * Filing created products under a store category (docs/46 §5.5.1).
 *
 * The step writes to a live store, so these tests hold it narrow: the writer
 * can send one category id and nothing else, the service reads a product
 * before it writes and leaves alone anything that is not still the hidden
 * draft this feature created with no category, and nothing but a person's
 * press can start it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { readFiledListing } from "@/server/integrations/bigcommerce/new-listing-read";
import {
  buildProductCategoryRequestPayload,
  writeBigCommerceProductCategory,
} from "@/server/integrations/bigcommerce/product-category-write";

import { FILING_BATCH_SIZES, FILING_TIME_BUDGET_MS, MAX_FILING_BATCH } from "./file-read";

type Row = Record<string, unknown>;
type Call = { url: string; init?: RequestInit };

const realFetch = globalThis.fetch;
function installFetch(handler: (url: string, init?: RequestInit) => Response): Call[] {
  const calls: Call[] = [];
  globalThis.fetch = vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const url = String(input);
    calls.push({ url, init });
    return handler(url, init);
  }) as unknown as typeof fetch;
  return calls;
}
const jsonResponse = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { "Content-Type": "application/json" } });
afterEach(() => {
  globalThis.fetch = realFetch;
});

const credentials = { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" };

// --------------------------------------------------------------- writer ----

describe("the category writer", () => {
  it("sends one category id to one product with a PUT, and nothing else", async () => {
    const calls = installFetch(() => jsonResponse({ data: { id: 501, categories: [2676] } }));
    const outcome = await writeBigCommerceProductCategory({
      credentials,
      productId: "501",
      categoryId: 2676,
      name: "x",
      categories: [1, 2],
      is_visible: true,
    } as never);
    expect(outcome).toMatchObject({ ok: true, categoryIdsAfter: [2676] });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.bigcommerce.com/stores/abc123/v3/catalog/products/501");
    expect(calls[0]!.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({ categories: [2676] });
    expect(buildProductCategoryRequestPayload({ productId: "501", categoryId: 2676 })).toEqual({
      method: "PUT",
      path: "/v3/catalog/products/501",
      body: { categories: [2676] },
    });
  });

  it("refuses anything that is not a product id and one positive whole category id", async () => {
    const calls = installFetch(() => jsonResponse({}));
    for (const bad of [
      { productId: "" },
      { productId: "5/../6" },
      { productId: "abc" },
      { categoryId: 0 },
      { categoryId: -1 },
      { categoryId: 1.5 },
      { categoryId: "2676" },
      { categoryId: [2676] },
      { categoryId: Number.NaN },
      { categoryId: undefined },
    ]) {
      const outcome = await writeBigCommerceProductCategory({
        credentials,
        productId: "501",
        categoryId: 2676,
        ...bad,
      } as never);
      expect(outcome, JSON.stringify(bad)).toMatchObject({ ok: false, status: "shape" });
    }
    expect(calls).toHaveLength(0);
  });

  it("reports a refusal, a lost answer, and an answer that does not say the categories", async () => {
    installFetch(() => jsonResponse({ title: "categories not found" }, 422));
    expect(
      await writeBigCommerceProductCategory({ credentials, productId: "501", categoryId: 9 }),
    ).toMatchObject({ ok: false, status: 422, response: { title: "categories not found" } });
    installFetch(() => {
      throw new Error("timeout");
    });
    expect(
      await writeBigCommerceProductCategory({ credentials, productId: "501", categoryId: 9 }),
    ).toMatchObject({ ok: false, status: "network" });
    installFetch(() => jsonResponse({ data: { id: 501 } }));
    expect(
      await writeBigCommerceProductCategory({ credentials, productId: "501", categoryId: 9 }),
    ).toMatchObject({ ok: true, categoryIdsAfter: null });
  });

  it("the reader asks for the categories with a GET and gives no answer without them", async () => {
    const calls = installFetch(() =>
      jsonResponse({
        data: {
          id: 501,
          sku: "A",
          name: "Product A",
          is_visible: false,
          availability: "disabled",
          bin_picking_number: "BBM01",
          categories: [],
        },
      }),
    );
    expect(await readFiledListing({ credentials, productId: "501" })).toMatchObject({
      ok: true,
      listing: { id: "501", sku: "A", categoryIds: [] },
    });
    expect(calls[0]!.init?.method).toBe("GET");
    expect(calls[0]!.url).toContain(
      "/v3/catalog/products/501?include_fields=sku,name,is_visible,availability,bin_picking_number,categories",
    );
    for (const data of [
      { id: 501, sku: "A" },
      { id: 501, sku: "A", categories: "12" },
      { id: 501, sku: "A", categories: [1, "2"] },
      { id: 502, sku: "A", categories: [] },
    ]) {
      installFetch(() => jsonResponse({ data }));
      expect(await readFiledListing({ credentials, productId: "501" })).toMatchObject({
        ok: false,
        status: "shape",
      });
    }
    expect(await readFiledListing({ credentials, productId: "x" })).toMatchObject({ ok: false });
  });
});

// -------------------------------------------------------------- service ----

const db = vi.hoisted(() => ({
  flagsOff: [] as string[],
  update: null as Record<string, unknown> | null,
  logs: [] as Record<string, unknown>[],
  audits: [] as Record<string, unknown>[],
  approvals: [] as Record<string, unknown>[],
  runs: [] as Record<string, unknown>[],
  categories: [] as Record<string, unknown>[],
  variants: [] as Record<string, unknown>[],
  events: [] as string[],
  credentialsOk: true,
}));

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
 * given: a mock that ignored them would pass whatever the service asked for.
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
  const table = (rows: () => Row[]) => ({
    findMany: vi.fn(async (args: { where?: Row; orderBy?: Row[]; take?: number }) =>
      find(rows(), args),
    ),
    findFirst: vi.fn(
      async (args: { where?: Row; orderBy?: Row[] }) => find(rows(), args)[0] ?? null,
    ),
  });
  return {
    prisma: {
      supplierPriceUpdate: {
        findUnique: vi.fn(async () => db.update),
        updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
          if (!db.update || !matches(db.update, args.where)) return { count: 0 };
          Object.assign(db.update, args.data);
          return { count: 1 };
        }),
      },
      supplierPriceSendRun: table(() => db.runs),
      category: table(() => db.categories),
      productVariant: { findMany: vi.fn(async () => db.variants) },
      approval: table(() => db.approvals),
      supplierProductCreateLog: {
        ...table(() => db.logs),
        update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
          const found = db.logs.find((row) => row.id === args.where.id);
          if (!found) throw new Error(`mock database: no log ${args.where.id}`);
          Object.assign(found, args.data);
          db.events.push(`log ${args.where.id} ${String(args.data.categoryState)}`);
          return found;
        }),
        groupBy: vi.fn(async (args: { where?: Row }) => {
          const counts = new Map<unknown, number>();
          for (const row of db.logs.filter((candidate) => matches(candidate, args.where))) {
            const key = row.categoryState ?? null;
            counts.set(key, (counts.get(key) ?? 0) + 1);
          }
          return [...counts].map(([categoryState, n]) => ({ categoryState, _count: { _all: n } }));
        }),
      },
    },
  };
});

const approvedUpdate = (): Row => ({
  id: "u1",
  storeId: "store1",
  status: "approved",
  approvedAt: new Date("2026-12-28T00:00:00Z"),
  sendLeaseUntil: null,
});

/** A product an earlier batch created, as its record stands before filing. */
const created = (id: string, productId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  status: "sent",
  sku: id,
  name: `Product ${id}`,
  binPickingNumber: "BBM01",
  bigcommerceProductId: productId,
  categoryState: null,
  categoryNote: null,
  categoryId: null,
  categoryTriedAt: null,
  categoryFiledAt: null,
  item: { sheetDetails: [["CATEGORY", "Mobility"]] },
  ...overrides,
});

type Listing = {
  sku: string;
  is_visible: boolean;
  availability: string;
  bin_picking_number: string;
  categories: number[];
};
const draft = (sku: string, overrides: Partial<Listing> = {}): Listing => ({
  sku,
  is_visible: false,
  availability: "disabled",
  bin_picking_number: "BBM01",
  categories: [],
  ...overrides,
});

/** A store that keeps its state: an answered write files the product. */
function liveStore(
  listings: Record<string, Listing | number>,
  onWrite?: (productId: string, call: number) => "ok" | "lost-answer" | Response,
): Call[] {
  let writes = 0;
  return installFetch((url, init) => {
    const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
    db.events.push(`${init?.method} ${productId}`);
    const found = listings[productId];
    if (init?.method === "PUT") {
      writes += 1;
      const body = JSON.parse(String(init.body)) as { categories: number[] };
      const outcome = onWrite ? onWrite(productId, writes) : "ok";
      if (outcome instanceof Response) return outcome;
      if (typeof found === "object") found.categories = body.categories;
      if (outcome === "lost-answer") throw new Error("The operation was aborted due to timeout");
      return jsonResponse({ data: { id: Number(productId), categories: body.categories } });
    }
    return typeof found !== "object"
      ? jsonResponse({}, found ?? 404)
      : jsonResponse({ data: { id: Number(productId), name: "x", ...found } });
  });
}
const puts = (calls: Call[]) => calls.filter((call) => call.init?.method === "PUT");
const logOf = (id: string) => db.logs.find((row) => row.id === id)!;
const category = (storeId: string, sourceId: string, name: string, isActive = true): Row => ({
  storeId,
  sourceSystem: "bigcommerce",
  sourceId,
  name,
  isActive,
  parentCategoryId: null,
});

const batch = {
  updateId: "u1",
  actorUserId: "user1",
  actorPermissions: ["pricing.writeback_bigcommerce"],
  batchSize: 10,
};

beforeEach(() => {
  db.flagsOff = [];
  db.update = approvedUpdate();
  db.logs = [];
  db.audits = [];
  db.events = [];
  db.runs = [];
  db.variants = [];
  db.credentialsOk = true;
  db.approvals = [
    {
      id: "ap1",
      approvalType: "supplier_product_create",
      relatedEntityType: "SupplierPriceUpdate",
      relatedEntityId: "u1",
      status: "approved",
      decidedAt: new Date(),
    },
  ];
  db.categories = [
    category("store1", "2676", "Mobility"),
    category("store1", "1261", "Unassigned", false),
    // Another store's categories, with ids that would win if they were read.
    category("store2", "11", "Mobility"),
    category("store2", "12", "Unassigned", false),
  ];
});

describe("filing a batch", () => {
  it("offers batches of up to five hundred", () => {
    expect([...FILING_BATCH_SIZES]).toEqual([10, 50, 200, 500]);
    expect(MAX_FILING_BATCH).toBe(500);
    expect(FILING_TIME_BUDGET_MS).toBe(12 * 60_000);
  });

  it("gives each created draft with no category its store's match, reading before writing", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [
      created("A", "501"),
      created("B", "502", { item: { sheetDetails: [["CATEGORY", "Veterinary Supplies"]] } }),
      // Not a created product, or settled already: no part of the batch.
      created("F", "509", { status: "failed", bigcommerceProductId: null }),
      // A product only thought to be ours, on a record still open.
      created("Q", "510", { status: "queued" }),
      created("R", "511", { status: "failed" }),
      created("D", "508", { categoryState: "filed" }),
      created("Z", "507", { supplierPriceUpdateId: "u2" }),
    ];
    const listings = { 501: draft("A"), 502: draft("B") };
    const calls = liveStore(listings);
    const result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 2, filed: 2, failed: 0, stopped: null });
    expect(puts(calls).map((call) => [call.url.split("/").pop(), String(call.init?.body)])).toEqual(
      [
        ["501", '{"categories":[2676]}'],
        ["502", '{"categories":[1261]}'],
      ],
    );
    expect(listings[501].categories).toEqual([2676]);
    // Read, then on record, then the request, then settled.
    expect(db.events.slice(0, 4)).toEqual(["GET 501", "log A queued", "PUT 501", "log A filed"]);
    expect(logOf("A")).toMatchObject({ categoryState: "filed", categoryId: "2676" });
    expect(logOf("A").categoryFiledAt).toBeInstanceOf(Date);
    expect(logOf("D").categoryTriedAt).toBeNull();
    expect(db.update?.sendLeaseUntil).toBeNull();
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_product_filing_batch",
      afterData: { filed: 2 },
    });
    // Nothing is left: a second press does nothing.
    expect(await fileSupplierProductsBatch(batch)).toMatchObject({ attempted: 0 });
  });

  it("leaves alone a product that has a category, is no longer our draft, or is gone", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [
      created("A", "501"),
      created("B", "502"),
      created("C", "503"),
      created("D", "504"),
      created("E", "505"),
      created("G", "506"),
      created("H", "507", { item: null }),
      created("I", "508", { item: { sheetDetails: [["CATEGORY", "Nothing Like It"]] } }),
    ];
    db.categories = db.categories.filter((row) => row.name !== "Unassigned");
    const listings: Record<string, Listing | number> = {
      501: draft("A", { categories: [77] }),
      502: draft("B", { is_visible: true }),
      503: draft("C", { availability: "available" }),
      504: draft("OTHER"),
      505: draft("E", { bin_picking_number: "MCK" }),
      506: 404,
      507: draft("H"),
      508: draft("I"),
    };
    const before = JSON.stringify(listings);
    const calls = liveStore(listings);
    const result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 8, filed: 0, alreadyFiled: 1, skipped: 7 });
    expect(puts(calls)).toHaveLength(0);
    expect(JSON.stringify(listings)).toBe(before);
    expect(db.logs.map((row) => [row.id, row.categoryState, row.categoryNote])).toEqual([
      ["A", "already_filed", null],
      ["B", "skipped", "changed_since_created"],
      ["C", "skipped", "changed_since_created"],
      ["D", "skipped", "changed_since_created"],
      ["E", "skipped", "changed_since_created"],
      ["G", "skipped", "gone"],
      ["H", "skipped", "no_line"],
      ["I", "skipped", "no_category"],
    ]);
    expect(logOf("A").categoryId).toBe("77");
  });

  it("does not file a duplicate of a listing the store already had (2026-12-28)", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [created("3M 1527-0", "501"), created("DYND 11554", "502"), created("NEW-9", "503")];
    db.variants = [
      // The listings the store had all along, and the drafts created beside
      // them as the catalogue sync has since read them.
      { sku: "A3M 1527-0", product: { sourceId: "900", name: "3M Transpore Tape" } },
      { sku: "3M 1527-0", product: { sourceId: "501", name: "Product 3M 1527-0" } },
      { sku: "DYND11554", product: { sourceId: "901", name: "Gauze" } },
      { sku: "NEW-9", product: { sourceId: "503", name: "Product NEW-9" } },
    ];
    const calls = liveStore({
      501: draft("3M 1527-0"),
      502: draft("DYND 11554"),
      503: draft("NEW-9"),
    });
    const result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, filed: 1, skipped: 2 });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["503"]);
    // A duplicate is not even read: it is to be removed, whatever its state.
    expect(calls.filter((call) => /products\/50[12]\b/.test(call.url))).toHaveLength(0);
    expect(db.logs.map((row) => [row.id, row.categoryState, row.categoryNote])).toEqual([
      ["3M 1527-0", "skipped", "duplicate_of_listing"],
      ["DYND 11554", "skipped", "duplicate_of_listing"],
      ["NEW-9", "filed", null],
    ]);
  });

  it("settles a lost answer by reading again, and never files twice", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [created("A", "501"), created("B", "502")];
    const listings = { 501: draft("A"), 502: draft("B") };
    let calls = liveStore(listings, () => "lost-answer");
    const first = await fileSupplierProductsBatch(batch);
    expect(first).toMatchObject({ filed: 0, failed: 1, stopKind: "store" });
    expect(puts(calls)).toHaveLength(1);
    expect(logOf("A")).toMatchObject({ categoryState: "queued", categoryNote: "not_confirmed" });
    // The next press reads A again first and finds it filed: no second
    // request for it. Then it goes on to the product not yet looked at.
    db.events = [];
    calls = liveStore(listings);
    const second = await fileSupplierProductsBatch(batch);
    expect(second).toMatchObject({ filed: 1, alreadyFiled: 1, failed: 0 });
    expect(db.events[0]).toBe("GET 501");
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["502"]);
    expect(logOf("A")).toMatchObject({ categoryState: "already_filed" });
  });

  it("takes the store's answer for filed only when it names that category and no other", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    for (const answer of [
      { id: 501 },
      { id: 501, categories: [] },
      { id: 501, categories: [2676, 5] },
      { id: 501, categories: [5] },
    ]) {
      db.update = approvedUpdate();
      db.logs = [created("A", "501"), created("B", "502")];
      const calls = liveStore({ 501: draft("A"), 502: draft("B") }, () =>
        jsonResponse({ data: answer }),
      );
      const result = await fileSupplierProductsBatch(batch);
      expect(result, JSON.stringify(answer)).toMatchObject({
        filed: 0,
        failed: 1,
        stopKind: "store",
      });
      expect(puts(calls)).toHaveLength(1);
      expect(logOf("A")).toMatchObject({ categoryState: "queued", categoryNote: "not_confirmed" });
      expect(logOf("A").categoryFiledAt).toBeNull();
    }
  });

  it("is refused beside a live background price run, and deals with one product once", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [created("A", "501"), created("A2", "501", { sku: "A" })];
    db.runs = [
      {
        id: "r1",
        supplierPriceUpdateId: "u1",
        status: "running",
        startedAt: new Date(),
        heartbeatAt: new Date(),
      },
    ];
    const calls = liveStore({ 501: draft("A") });
    await expect(fileSupplierProductsBatch(batch)).rejects.toThrow(/background price run/);
    expect(calls).toHaveLength(0);
    db.runs = [{ ...db.runs[0], supplierPriceUpdateId: "u2" }];
    const result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ filed: 1, skipped: 1 });
    expect(puts(calls)).toHaveLength(1);
    expect(logOf("A2")).toMatchObject({
      categoryState: "skipped",
      categoryNote: "duplicate_record",
    });
  });

  it("stops at a refused category, a busy store, and three unreadable products running", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    const three = () => [created("A", "501"), created("B", "502"), created("C", "503")];
    const drafts = () => ({ 501: draft("A"), 502: draft("B"), 503: draft("C") });

    db.logs = three();
    let calls = liveStore(drafts(), () =>
      jsonResponse({ title: "Invalid", errors: { categories: "not found" } }, 422),
    );
    let result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ filed: 0, failed: 1, stopKind: "store" });
    expect(result.stopped).toMatch(/refused the category .*categories: not found/);
    expect(puts(calls)).toHaveLength(1);
    expect(logOf("A")).toMatchObject({ categoryState: "failed", categoryNote: "store_rejected" });
    expect(logOf("B").categoryState).toBeNull();

    db.logs = three();
    calls = liveStore(drafts(), () => jsonResponse({}, 429));
    result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ failed: 1, stopKind: "rate_limited" });
    expect(puts(calls)).toHaveLength(1);

    // A busy store on the read leaves the product untouched.
    db.logs = three();
    liveStore({ 501: 429, 502: draft("B"), 503: draft("C") });
    result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 0, stopKind: "rate_limited" });
    expect(logOf("A").categoryState).toBeNull();

    db.logs = [...three(), created("D", "504")];
    calls = liveStore({ 501: 500, 502: 500, 503: 500, 504: draft("D") });
    result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, failed: 3, stopKind: "rejections" });
    expect(puts(calls)).toHaveLength(0);
    expect(logOf("D").categoryState).toBeNull();
  });

  it("takes at most the batch size and the maximum, and stops when its time is spent", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    const many = (count: number) =>
      Array.from({ length: count }, (_, i) =>
        created(`S${String(i).padStart(3, "0")}`, String(1000 + i)),
      );
    const store = (logs: Row[]) =>
      liveStore(
        Object.fromEntries(
          logs.map((row) => [row.bigcommerceProductId as string, draft(row.sku as string)]),
        ),
      );
    db.logs = many(520);
    let calls = store(db.logs);
    expect(await fileSupplierProductsBatch({ ...batch, batchSize: 5000 })).toMatchObject({
      filed: 500,
    });
    expect(puts(calls)).toHaveLength(500);
    expect(db.logs.filter((row) => row.categoryState == null)).toHaveLength(20);
    for (const bad of [0, -1, 2.5, Number.NaN]) {
      await expect(fileSupplierProductsBatch({ ...batch, batchSize: bad })).rejects.toThrow(
        /Choose how many/,
      );
    }
    db.logs = many(5);
    calls = store(db.logs);
    let ticks = 0;
    const timed = await fileSupplierProductsBatch({
      ...batch,
      now: () => (ticks++ < 2 ? 0 : FILING_TIME_BUDGET_MS + 1),
    });
    expect(timed).toMatchObject({ filed: 1, stopKind: "time_limit" });
    expect(puts(calls)).toHaveLength(1);
  });

  it("needs the permission, the switches, an approved update, the create approval and a free lease", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    db.logs = [created("A", "501")];
    const calls = liveStore({ 501: draft("A") });
    const refused = async (pattern: RegExp, args: Row = {}) => {
      await expect(fileSupplierProductsBatch({ ...batch, ...args } as never)).rejects.toThrow(
        pattern,
      );
    };
    await refused(/do not have permission/, { actorPermissions: ["pricing.view"] });
    for (const flag of [
      "pricing.intelligence",
      "pricing.supplier_product_create",
      "external.writebacks",
    ]) {
      db.flagsOff = [flag];
      await refused(/switched off/);
    }
    db.flagsOff = [];
    for (const status of ["draft", "cancelled"]) {
      db.update = { ...approvedUpdate(), status };
      await refused(/only while it is approved/);
    }
    db.update = approvedUpdate();
    const given = { ...db.approvals[0]! };
    db.approvals = [{ ...given, status: "pending" }];
    await refused(/has not been approved/);
    // An approval of another kind, or of another update, authorises nothing.
    db.approvals = [
      { ...given, approvalType: "supplier_price_send" },
      { ...given, relatedEntityId: "u2" },
    ];
    await refused(/has not been approved/);
    db.approvals = [given];
    db.update = { ...approvedUpdate(), sendLeaseUntil: new Date(Date.now() + 60_000) };
    await refused(/Another batch/);
    db.update = approvedUpdate();
    db.credentialsOk = false;
    await refused(/no working BigCommerce connection/);
    expect(calls).toHaveLength(0);
    expect(logOf("A").categoryState).toBeNull();
    expect(db.audits.every((row) => row.action === "pricing.supplier_product_filing_refused")).toBe(
      true,
    );
  });

  it("the kill switch, a cancellation and a taken lease stop it before the next product", async () => {
    const { fileSupplierProductsBatch } = await import("./file");
    const { prisma } = await import("@/server/db/client");
    const two = () => [created("A", "501"), created("B", "502")];
    const drafts = () => ({ 501: draft("A"), 502: draft("B") });

    db.logs = two();
    let calls = liveStore(drafts(), () => {
      db.flagsOff = ["pricing.supplier_product_create"];
      return "ok";
    });
    let result = await fileSupplierProductsBatch(batch);
    expect(result).toMatchObject({ filed: 1, stopKind: "store" });
    expect(result.stopped).toMatch(/switched off while this batch ran/);
    expect(puts(calls)).toHaveLength(1);
    db.flagsOff = [];

    db.logs = two();
    calls = liveStore(drafts(), () => {
      db.update!.status = "cancelled";
      return "ok";
    });
    result = await fileSupplierProductsBatch(batch);
    expect(result.stopped).toMatch(/cancelled, or another batch took it over/);
    expect(puts(calls)).toHaveLength(1);

    // The lease is renewed on every product, written to or not.
    db.update = approvedUpdate();
    db.logs = ["A", "B", "C", "D"].map((sku, i) => created(sku, String(501 + i)));
    liveStore(
      Object.fromEntries(
        [501, 502, 503, 504].map((id, i) => [id, draft("ABCD"[i]!, { categories: [5] })]),
      ),
    );
    const renew = vi.mocked(prisma.supplierPriceUpdate.updateMany);
    renew.mockClear();
    expect(await fileSupplierProductsBatch(batch)).toMatchObject({ alreadyFiled: 4, filed: 0 });
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(6);
  });

  it("counts what the page shows", async () => {
    const { getSupplierProductFilingSummary } = await import("./file-read");
    db.logs = [
      created("A", "1"),
      created("B", "2", { categoryState: "failed" }),
      created("C", "3", { categoryState: "queued" }),
      created("D", "4", { categoryState: "filed" }),
      created("E", "5", { categoryState: "already_filed" }),
      created("G", "6", { categoryState: "skipped" }),
      created("N", "7", { status: "failed", bigcommerceProductId: null }),
    ];
    expect(await getSupplierProductFilingSummary("u1")).toEqual({
      created: 6,
      filed: 1,
      alreadyFiled: 1,
      skipped: 1,
      waiting: 3,
      failed: 1,
    });
  });
});

// ------------------------------------------------------------ narrowness ----

describe("the filing path stays narrow", () => {
  const ROOT = process.cwd();
  const walk = (dir: string): string[] =>
    readdirSync(join(ROOT, dir)).flatMap((entry) => {
      const path = `${dir}/${entry}`;
      return statSync(join(ROOT, path)).isDirectory()
        ? walk(path)
        : /\.tsx?$/.test(entry)
          ? [path]
          : [];
    });
  const read = (file: string) => readFileSync(join(ROOT, file), "utf8");
  const stripComments = (code: string) => code.replace(/\/\*[\s\S]*?\*\/|\/\/.*$/gm, "");
  const source = [...walk("src"), ...walk("scripts")].filter((file) => !/\.test\.tsx?$/.test(file));
  const naming = (pattern: RegExp) =>
    source.filter((file) => pattern.test(stripComments(read(file)))).sort();

  const WRITER = "src/server/integrations/bigcommerce/product-category-write.ts";
  const SERVICE = "src/server/services/pricing/supplier-product-filing/file.ts";
  const READ_ONLY = "src/server/services/pricing/supplier-product-filing/file-read.ts";
  const ACTIONS = "src/app/(dashboard)/products/pricing/supplier-new-products/actions.ts";

  it("the writer can only set one category on one product", () => {
    const code = stripComments(read(WRITER));
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "PUT"']));
    expect(code).not.toMatch(/POST|DELETE|PATCH/);
    const flat = code.replace(/\s+/g, " ");
    // The one body, and the one path.
    expect(flat.match(/JSON\.stringify\(/g)).toHaveLength(1);
    expect(flat).toContain("body: JSON.stringify({ categories: [args.categoryId] }),");
    expect(flat.match(/\/v3\/catalog\//g)).toHaveLength(1);
    for (const forbidden of [
      "is_visible",
      "availability",
      "price",
      "name:",
      "description",
      "images",
      "inventory",
      "custom_fields",
      "\\.\\.\\.args",
    ]) {
      expect(code, forbidden).not.toMatch(new RegExp(forbidden));
    }
  });

  it("only the filing service names the writer; only the actions name the service", () => {
    expect(naming(/writeBigCommerceProductCategory|buildProductCategoryRequestPayload/)).toEqual(
      [WRITER, SERVICE].sort(),
    );
    expect(naming(/product-category-write/)).toEqual([SERVICE]);
    expect(naming(/fileSupplierProductsBatch\b/)).toEqual([SERVICE, ACTIONS].sort());
    expect(naming(/supplier-product-filing\/file["'`]/)).toEqual([ACTIONS]);
    expect(naming(/readFiledListing/)).toEqual(
      ["src/server/integrations/bigcommerce/new-listing-read.ts", SERVICE].sort(),
    );
  });

  it("no background function, script or schedule can file a product", () => {
    for (const file of source) {
      if (!/^src\/server\/inngest\/|^scripts\/|^src\/worker\.ts$|^src\/instrumentation/.test(file))
        continue;
      expect(stripComments(read(file)), file).not.toMatch(
        /supplier-product-filing|fileSupplierProductsBatch|product-category-write/,
      );
    }
  });

  it("the service reads before it writes, records before it asks, and names no other writer", () => {
    const service = stripComments(read(SERVICE));
    expect(service.match(/writeBigCommerceProductCategory\(/g)).toHaveLength(1);
    expect(service.match(/await stillAllowed\(/g)).toHaveLength(1);
    const order = [
      "await stillAllowed(args, opened.lease)",
      "await readFiledListing(",
      "!mayBeOurDraft(listing,",
      "listing.categoryIds.length > 0",
      "await settle(FILING_QUEUED, null, { categoryId: String(choice.id) })",
      "await writeBigCommerceProductCategory(",
    ].map((text) => service.indexOf(text));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(service).not.toMatch(
      /\.delete\(|deleteMany|\.create\(|regular-price-write|price-writeback|listing-visibility-write|product-create-write|catalog-publish/,
    );
    // The only rows it writes are its own state on the record of creation,
    // and the update's lease.
    const writes = [
      ...service
        .replace(/\s*\.\s*/g, ".")
        .matchAll(/prisma\.(\w+)\.(update|updateMany|upsert|createMany)\(/g),
    ].map((match) => `${match[1]}.${match[2]}`);
    expect(new Set(writes)).toEqual(
      new Set(["supplierPriceUpdate.updateMany", "supplierProductCreateLog.update"]),
    );
    const readOnly = stripComments(read(READ_ONLY));
    expect(readOnly).not.toMatch(/integrations\/bigcommerce|fetch\(|\/file["'`]/);
    expect(readOnly).not.toMatch(/prisma\s*\.\s*\w+\s*\.\s*(?:update|create|delete|upsert)/);
  });

  it("the action checks the permission and needs a ticked box", () => {
    const actions = stripComments(read(ACTIONS));
    const body = actions.slice(
      actions.indexOf("export async function fileSupplierProductsBatchAction("),
    );
    expect(
      body.indexOf("requirePermission(PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE)"),
    ).toBeGreaterThan(0);
    expect(body.indexOf('formData.get("confirm") !== "on"')).toBeLessThan(
      body.indexOf("await fileSupplierProductsBatch("),
    );
  });
});
