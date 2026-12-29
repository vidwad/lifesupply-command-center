/**
 * Removing the duplicate drafts of the first live supplier update
 * (docs/46 §5.5.3).
 *
 * Deleting a product is permanent, so these tests hold the repair to what it
 * is for: a hidden draft this feature created, beside a twin listing the
 * store still has under another way of writing the SKU. Anything else is
 * kept, a dry run changes nothing, and nothing but the one script can run it.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  buildProductDeleteRequestPayload,
  deleteBigCommerceDraftProduct,
} from "@/server/integrations/bigcommerce/product-draft-delete";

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

describe("the delete writer", () => {
  it("deletes one product by its id, with no body and no filter", async () => {
    const calls = installFetch(() => new Response(null, { status: 204 }));
    expect(await deleteBigCommerceDraftProduct({ credentials, productId: "501" })).toEqual({
      ok: true,
      status: 204,
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.bigcommerce.com/stores/abc123/v3/catalog/products/501");
    expect(calls[0]!.init?.method).toBe("DELETE");
    expect(calls[0]!.init?.body).toBeUndefined();
    expect(buildProductDeleteRequestPayload("501")).toEqual({
      method: "DELETE",
      path: "/v3/catalog/products/501",
    });
  });

  it("refuses anything that is not one product id, without a request", async () => {
    const calls = installFetch(() => new Response(null, { status: 204 }));
    for (const bad of ["", "0", "abc", "5,6", "5?id:in=1,2", "../5", " 5", "-5", "1.5"]) {
      expect(
        await deleteBigCommerceDraftProduct({ credentials, productId: bad }),
        bad,
      ).toMatchObject({ ok: false, status: "shape" });
    }
    expect(calls).toHaveLength(0);
  });

  it("reports a refusal and a lost answer", async () => {
    installFetch(() => jsonResponse({ title: "nope" }, 422));
    expect(await deleteBigCommerceDraftProduct({ credentials, productId: "5" })).toMatchObject({
      ok: false,
      status: 422,
    });
    installFetch(() => {
      throw new Error("timeout");
    });
    expect(await deleteBigCommerceDraftProduct({ credentials, productId: "5" })).toMatchObject({
      ok: false,
      status: "network",
    });
  });
});

// -------------------------------------------------------------- service ----

const db = vi.hoisted(() => ({
  flagsOff: [] as string[],
  update: null as Record<string, unknown> | null,
  lines: [] as Record<string, unknown>[],
  logs: [] as Record<string, unknown>[],
  variants: [] as Record<string, unknown>[],
  products: [] as Record<string, unknown>[],
  audits: [] as Record<string, unknown>[],
  events: [] as string[],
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
  resolveStoreCredentials: vi.fn(async () => ({
    ok: true,
    credentials: { storeHash: "abc123", apiToken: "token-xyz", connectionId: "conn-1" },
  })),
}));

/** An in-memory database that evaluates the where clauses it is given. */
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
  const filter = (rows: Row[], where?: Row) => rows.filter((row) => matches(row, where));
  const write = (rows: () => Row[], label: string) => ({
    findMany: vi.fn(async (args: { where?: Row }) => filter(rows(), args.where)),
    findFirst: vi.fn(async (args: { where?: Row }) => filter(rows(), args.where)[0] ?? null),
    count: vi.fn(async (args: { where?: Row }) => filter(rows(), args.where).length),
    update: vi.fn(async (args: { where: { id: string }; data: Row }) => {
      const found = rows().find((row) => row.id === args.where.id);
      if (!found) throw new Error(`mock database: no ${label} ${args.where.id}`);
      Object.assign(found, args.data);
      db.events.push(`${label} ${args.where.id}`);
      return found;
    }),
    updateMany: vi.fn(async (args: { where: Row; data: Row }) => {
      const hit = filter(rows(), args.where);
      for (const row of hit) Object.assign(row, args.data);
      if (hit.length) db.events.push(`${label}s ${hit.map((row) => row.id).join(",")}`);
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
          return { count: 1 };
        }),
      },
      supplierPriceUpdateItem: write(() => db.lines, "line"),
      supplierProductCreateLog: write(() => db.logs, "log"),
      productVariant: { findMany: vi.fn(async () => db.variants) },
      product: write(() => db.products, "product"),
    },
  };
});

type Listing = {
  sku: string;
  is_visible: boolean;
  availability: string;
  bin_picking_number: string;
};
const draft = (sku: string, overrides: Partial<Listing> = {}): Listing => ({
  sku,
  is_visible: false,
  availability: "disabled",
  bin_picking_number: "BBM01",
  ...overrides,
});
const live = (sku: string): Listing => ({
  sku,
  is_visible: true,
  availability: "available",
  bin_picking_number: "BBM01",
});

/** A store that keeps its state: a delete removes the product. */
function store(listings: Record<string, Listing | number>): Call[] {
  return installFetch((url, init) => {
    const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
    db.events.push(`${init?.method} ${productId}`);
    const found = listings[productId];
    if (init?.method === "DELETE") {
      if (typeof found !== "object") return jsonResponse({}, 404);
      delete listings[productId];
      return new Response(null, { status: 204 });
    }
    return typeof found !== "object"
      ? jsonResponse({}, found ?? 404)
      : jsonResponse({ data: { id: Number(productId), name: "x", ...found } });
  });
}
const deletes = (calls: Call[]) => calls.filter((call) => call.init?.method === "DELETE");

const newLine = (id: string, sku: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  kind: "new_product",
  status: "ready",
  sku,
  sendStatus: "sent",
  sendNote: null,
  ...overrides,
});
const createdLog = (id: string, itemId: string, productId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateItemId: itemId,
  storeId: "store1",
  status: "sent",
  bigcommerceProductId: productId,
  binPickingNumber: "BBM01",
  categoryState: null,
  categoryNote: null,
  reason: null,
  ...overrides,
});
const variant = (sku: string, productId: string): Row => ({
  sku,
  product: { sourceId: productId, name: `Listing ${sku}` },
});
const offList = (id: string, productRowId: string, status: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  kind: "not_on_list",
  productId: productRowId,
  status,
  sendStatus: null,
  ...overrides,
});

const run = async (apply: boolean, limit: number | null = null) => {
  const { removeDuplicateDrafts } = await import("./remove");
  return removeDuplicateDrafts({ updateId: "u1", actorUserId: "owner", apply, limit });
};

beforeEach(() => {
  db.flagsOff = [];
  db.update = { id: "u1", storeId: "store1", status: "approved", sendLeaseUntil: null };
  db.audits = [];
  db.events = [];
  // Two duplicates (a prefix, a space), one real new product, one line the
  // store refused before anything was created.
  db.lines = [
    newLine("l1", "3M 1527-0"),
    newLine("l2", "DYND 11554"),
    newLine("l3", "NEW-9"),
    newLine("l4", "3M 1100", { sendStatus: "refused", sendNote: "store_rejected" }),
  ];
  db.logs = [
    createdLog("g1", "l1", "501"),
    createdLog("g2", "l2", "502"),
    createdLog("g3", "l3", "503"),
    createdLog("g4", "l4", "", { status: "failed", bigcommerceProductId: null }),
  ];
  db.variants = [
    variant("A3M 1527-0", "900"),
    variant("3M 1527-0", "501"),
    variant("DYND11554", "901"),
    variant("DYND 11554", "502"),
    variant("NEW-9", "503"),
    variant("A3M 1100", "902"),
  ];
  db.products = [
    { id: "p900", storeId: "store1", sourceSystem: "bigcommerce", sourceId: "900" },
    { id: "p901", storeId: "store1", sourceSystem: "bigcommerce", sourceId: "901" },
    { id: "p902", storeId: "store1", sourceSystem: "bigcommerce", sourceId: "902" },
    { id: "p900b", storeId: "store2", sourceSystem: "bigcommerce", sourceId: "900" },
  ];
  db.lines.push(
    offList("o1", "p900", "ready"),
    offList("o2", "p901", "needs_review"),
    offList("o3", "p902", "ready"),
    // Really off the list, already hidden, or another store's: untouched.
    offList("o4", "pOther", "ready"),
    offList("o5", "p900", "ready", { sendStatus: "sent" }),
    offList("o6", "p900b", "ready"),
  );
});

const stock = () => ({
  501: draft("3M 1527-0"),
  502: draft("DYND 11554"),
  503: draft("NEW-9"),
  900: live("A3M 1527-0"),
  901: live("DYND11554"),
  902: live("A3M 1100"),
});

describe("removing duplicate drafts", () => {
  it("a dry run reads the store, plans, and changes nothing anywhere", async () => {
    const listings = stock();
    const before = JSON.stringify([db.lines, db.logs, db.update]);
    const calls = store(listings);
    const result = await run(false);
    expect(result).toMatchObject({ deleted: 2, neverCreated: 1, kept: 0, twinsKept: 3 });
    expect(
      result.rows
        .map((row) => [row.sheetSku, row.verdict, row.draftProductId, row.twinSku])
        .sort((a, b) => String(a[0]).localeCompare(String(b[0]))),
    ).toEqual([
      ["3M 1100", "never_created", null, "A3M 1100"],
      ["3M 1527-0", "delete", "501", "A3M 1527-0"],
      ["DYND 11554", "delete", "502", "DYND11554"],
    ]);
    expect(calls.every((call) => call.init?.method === "GET")).toBe(true);
    expect(Object.keys(listings)).toHaveLength(6);
    expect(JSON.stringify([db.lines, db.logs, db.update])).toBe(before);
    expect(db.audits).toHaveLength(0);
  });

  it("deletes only our drafts beside a twin the store still has, and corrects the records", async () => {
    const listings = stock();
    const calls = store(listings);
    const result = await run(true);
    expect(result).toMatchObject({
      deleted: 2,
      neverCreated: 1,
      failed: 0,
      twinsKept: 3,
      stopped: null,
    });
    expect(deletes(calls).map((call) => call.url.split("/").pop())).toEqual(["501", "502"]);
    // The real new product and every twin listing are still in the store.
    expect(Object.keys(listings).sort()).toEqual(["503", "900", "901", "902"]);
    // Draft read, twin read, on record, then the delete.
    expect(db.events.slice(0, 4)).toEqual(["GET 501", "GET 900", "log g1", "DELETE 501"]);
    const line = (id: string) => db.lines.find((row) => row.id === id)!;
    expect(line("l1")).toMatchObject({ sendStatus: "rolled_back", sendNote: "duplicate_removed" });
    expect(line("l2")).toMatchObject({ sendStatus: "rolled_back", sendNote: "duplicate_removed" });
    expect(line("l3")).toMatchObject({ sendStatus: "sent", sendNote: null });
    expect(line("l4")).toMatchObject({ status: "excluded", sendNote: "duplicate_of_listing" });
    expect(db.logs.find((row) => row.id === "g1")).toMatchObject({
      status: "rolled_back",
      reason: "duplicate_removed",
      categoryState: "skipped",
    });
    expect(db.logs.find((row) => row.id === "g3")).toMatchObject({ status: "sent", reason: null });
    // The twin listings are kept; other off-list lines are as they were.
    expect(["o1", "o2", "o3"].map((id) => line(id).status)).toEqual([
      "excluded",
      "excluded",
      "excluded",
    ]);
    expect(line("o1").decidedById).toBe("owner");
    expect(["o4", "o5", "o6"].map((id) => line(id).status)).toEqual(["ready", "ready", "ready"]);
    expect(db.update?.sendLeaseUntil).toBeNull();
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_duplicate_drafts_removed",
      afterData: { deleted: 2, deletedProductIds: ["501", "502"] },
    });
    // Run again: nothing is left to do.
    const again = await run(true);
    expect(again).toMatchObject({ deleted: 0, alreadyGone: 0, neverCreated: 0, rows: [] });
    expect(Object.keys(listings).sort()).toEqual(["503", "900", "901", "902"]);
  });

  it("keeps a draft that changed, whose twin is gone or not confirmed, or that cannot be read", async () => {
    const cases: [string, Record<string, Listing | number>, string][] = [
      [
        "shown since",
        { ...stock(), 501: draft("3M 1527-0", { is_visible: true }) },
        "draft_changed_since_created",
      ],
      [
        "purchasable",
        { ...stock(), 501: draft("3M 1527-0", { availability: "available" }) },
        "draft_changed_since_created",
      ],
      ["renamed SKU", { ...stock(), 501: draft("OTHER") }, "draft_changed_since_created"],
      [
        "other marker",
        { ...stock(), 501: draft("3M 1527-0", { bin_picking_number: "MCK" }) },
        "draft_changed_since_created",
      ],
      ["twin gone", { ...stock(), 900: 404 }, "twin_not_read"],
      ["twin is another product now", { ...stock(), 900: live("ZZZ-1") }, "twin_not_confirmed"],
      ["twin under the very SKU", { ...stock(), 900: live("3m 1527-0") }, "twin_not_confirmed"],
      ["draft unreadable", { ...stock(), 501: 500 }, "draft_not_read"],
    ];
    for (const [name, listings, reason] of cases) {
      db.lines = [newLine("l1", "3M 1527-0"), offList("o1", "p900", "ready")];
      db.logs = [createdLog("g1", "l1", "501")];
      db.update = { id: "u1", storeId: "store1", status: "approved", sendLeaseUntil: null };
      const calls = store(listings);
      const result = await run(true);
      expect(result, name).toMatchObject({ deleted: 0, kept: 1, twinsKept: 0 });
      expect(result.rows[0], name).toMatchObject({ verdict: "kept", reason });
      expect(deletes(calls), name).toHaveLength(0);
      expect(db.lines[0], name).toMatchObject({ sendStatus: "sent", sendNote: null });
      expect(db.lines[1], name).toMatchObject({ status: "ready" });
      expect(db.logs[0], name).toMatchObject({ status: "sent", categoryState: null });
    }
  });

  it("never touches a line with no twin, with two, or whose only 'twin' is the listing itself", async () => {
    db.lines = [newLine("l1", "ONE-1"), newLine("l2", "TWO 2"), newLine("l3", "SAME-3")];
    db.logs = [
      createdLog("g1", "l1", "601"),
      createdLog("g2", "l2", "602"),
      createdLog("g3", "l3", "603"),
    ];
    db.variants = [
      variant("ONE-1", "601"),
      variant("TWO 2", "602"),
      variant("TWO-2", "701"),
      variant("TWO2", "702"),
      // The same SKU letter for letter under another product id.
      variant("same-3", "703"),
    ];
    const calls = store({ 601: draft("ONE-1"), 602: draft("TWO 2"), 603: draft("SAME-3") });
    const result = await run(true);
    // Only the line two listings could be is listed, as kept; nothing is
    // asked of the store for any of them.
    expect(result.rows.map((row) => [row.sheetSku, row.verdict, row.reason])).toEqual([
      ["TWO 2", "kept", "several_twins"],
    ]);
    expect(calls).toHaveLength(0);
  });

  it("never deletes one of our drafts on the strength of another of our drafts", async () => {
    // Two sheet lines that read alike each made a draft: neither is the
    // listing the store already had.
    db.lines = [newLine("l1", "DM TR 8024"), newLine("l2", "DM TR8024")];
    db.logs = [createdLog("g1", "l1", "601"), createdLog("g2", "l2", "602")];
    db.variants = [variant("DM TR 8024", "601"), variant("DM TR8024", "602")];
    const listings = { 601: draft("DM TR 8024"), 602: draft("DM TR8024") };
    const calls = store(listings);
    const result = await run(true);
    // Listed as kept, with the reason, and nothing asked of the store.
    expect(result.rows.map((row) => [row.sheetSku, row.verdict, row.reason])).toEqual([
      ["DM TR 8024", "kept", "twin_is_our_draft"],
      ["DM TR8024", "kept", "twin_is_our_draft"],
    ]);
    expect(result).toMatchObject({ deleted: 0, kept: 2, twinsKept: 0 });
    expect(calls).toHaveLength(0);
    expect(Object.keys(listings)).toHaveLength(2);
    expect(db.lines.map((line) => line.sendNote)).toEqual([null, null]);
    // A draft created for another update of the same store counts as ours too.
    db.logs.push(createdLog("g9", "other-line", "700", { supplierPriceUpdateId: "u9" }));
    db.lines = [newLine("l1", "DM TR 8024")];
    db.variants = [variant("DM TR 8024", "601"), variant("DMTR8024", "700")];
    expect((await run(true)).rows).toMatchObject([
      { verdict: "kept", reason: "twin_is_our_draft" },
    ]);
  });

  it("leaves a record of who ran it and what was deleted when a run fails part way", async () => {
    const { prisma } = await import("@/server/db/client");
    store(stock());
    // The database fails on the second line's records, after one delete.
    let updates = 0;
    const mock = prisma.supplierPriceUpdateItem.updateMany as unknown as ReturnType<typeof vi.fn>;
    const real = mock.getMockImplementation() as (args: unknown) => Promise<unknown>;
    mock.mockImplementation(async (args: unknown) => {
      updates += 1;
      if (updates === 2) throw new Error("connection lost");
      return real(args);
    });
    await expect(run(true)).rejects.toThrow(/connection lost/);
    mock.mockImplementation(real);
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_duplicate_drafts_removed",
      actorUserId: "owner",
    });
    const recorded = (db.audits.at(-1)!.afterData as Row).deletedProductIds as string[];
    expect(recorded.length).toBeGreaterThanOrEqual(1);
    expect(db.update?.sendLeaseUntil).toBeNull();
  });

  it("stops at the limit, when the store refuses, when the switch goes off, and beside a batch", async () => {
    let calls = store(stock());
    let result = await run(true, 1);
    expect(result).toMatchObject({ deleted: 1 });
    expect(result.stopped).toMatch(/limit of 1/);
    expect(deletes(calls)).toHaveLength(1);

    // The store refuses a delete: nothing further is tried.
    db.lines = [newLine("l1", "3M 1527-0"), newLine("l2", "DYND 11554")];
    db.logs = [createdLog("g1", "l1", "501"), createdLog("g2", "l2", "502")];
    calls = installFetch((url, init) => {
      const id = /products\/(\d+)/.exec(url)?.[1] ?? "";
      if (init?.method === "DELETE") return jsonResponse({ title: "no" }, 403);
      const all = stock() as Record<string, Listing>;
      return jsonResponse({ data: { id: Number(id), name: "x", ...all[id] } });
    });
    result = await run(true);
    expect(result).toMatchObject({ deleted: 0, failed: 1 });
    expect(result.stopped).toMatch(/did not delete product 501/);
    expect(deletes(calls)).toHaveLength(1);
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent" });
    expect(db.logs[0]).toMatchObject({ status: "sent", categoryState: "failed" });

    db.flagsOff = ["pricing.supplier_product_create"];
    calls = store(stock());
    await expect(run(true)).rejects.toThrow(/switched off/);
    expect(calls).toHaveLength(0);
    // A dry run needs no switch.
    expect(await run(false)).toMatchObject({ failed: 0 });
    db.flagsOff = [];

    db.update = {
      id: "u1",
      storeId: "store1",
      status: "approved",
      sendLeaseUntil: new Date(Date.now() + 60_000),
    };
    calls = store(stock());
    await expect(run(true)).rejects.toThrow(/batch for this update is running/);
    expect(calls).toHaveLength(0);
  });
});

// ------------------------------------------------------------ narrowness ----

describe("the delete path stays narrow", () => {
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

  const WRITER = "src/server/integrations/bigcommerce/product-draft-delete.ts";
  const SERVICE = "src/server/services/pricing/supplier-duplicate-drafts/remove.ts";
  const SCRIPT = "scripts/pricing/remove-duplicate-drafts.ts";

  it("the writer can only delete one product by id", () => {
    const code = stripComments(read(WRITER));
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "DELETE"']));
    expect(code).not.toMatch(/POST|PUT|PATCH|JSON\.stringify|id:in|limit=/);
    // The request carries a method, headers, a timeout and no body.
    expect(code).not.toMatch(/^\s*body:/m);
    // No query string in anything it builds.
    expect(code).not.toMatch(/["'`][^"'`\n]*\?[^"'`\n]*["'`]/);
    expect(code.match(/\/v3\/catalog\//g)).toHaveLength(1);
    expect(code).toContain('"/v3/catalog/products/" + encodeURIComponent(productId)');
    expect(code).toContain("/^[1-9]\\d*$/.test(args.productId)");
  });

  it("only the repair names the writer, and only its script names the repair", () => {
    expect(naming(/deleteBigCommerceDraftProduct|product-draft-delete/)).toEqual(
      [WRITER, SERVICE].sort(),
    );
    expect(naming(/removeDuplicateDrafts|supplier-duplicate-drafts/)).toEqual(
      [SCRIPT, SERVICE].sort(),
    );
    // No page, action, route, worker or schedule can reach it.
    for (const file of source) {
      if (!/^src\/app\/|^src\/server\/inngest\/|^src\/worker\.ts$|^src\/instrumentation/.test(file))
        continue;
      expect(stripComments(read(file)), file).not.toMatch(/duplicate-drafts|product-draft-delete/);
    }
  });

  it("the repair reads both products before it deletes, and deletes nothing in a dry run", () => {
    const service = stripComments(read(SERVICE));
    expect(service.match(/deleteBigCommerceDraftProduct\(/g)).toHaveLength(1);
    const judge = service.slice(
      service.indexOf("async function judge("),
      service.indexOf("export async function removeDuplicateDrafts("),
    );
    expect(judge.match(/await readDraftListing\(/g)).toHaveLength(2);
    expect(judge).toContain("!mayBeOurDraft(draft.listing,");
    const body = service.slice(service.indexOf("export async function removeDuplicateDrafts("));
    expect(body.indexOf("await judge(")).toBeLessThan(
      body.indexOf("await deleteBigCommerceDraftProduct("),
    );
    const guarded = body.slice(
      body.lastIndexOf("if (args.apply) {", body.indexOf("await deleteBigCommerceDraftProduct(")),
    );
    expect(guarded.indexOf("await deleteBigCommerceDraftProduct(")).toBeGreaterThan(0);
    expect(service).not.toMatch(
      /regular-price-write|price-writeback|listing-visibility-write|product-create-write|product-category-write|\.delete\(|deleteMany/,
    );
    const script = read(SCRIPT);
    expect(script).toContain("PRICING_WRITEBACK_BIGCOMMERCE");
    expect(script).toContain("isProductionEnvironment(process.env) && !options.acknowledged");
  });
});
