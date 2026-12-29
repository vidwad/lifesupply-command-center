/**
 * Supplier listing archive (docs/46 §5.4): the rules, the store writer
 * against a mocked fetch, the service against a mocked database and store,
 * and guards that read the source so the write path cannot widen unnoticed.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ARCHIVED_STATE } from "@/lib/listing-state";
import {
  buildListingStateRequestPayload,
  writeBigCommerceListingState,
} from "@/server/integrations/bigcommerce/listing-visibility-write";

import {
  ARCHIVE_BATCH_SIZES,
  ARCHIVE_NOT_LANDED_REASON,
  ARCHIVE_TIME_BUDGET_MS,
  ARCHIVE_UNKNOWN_REASON,
  decideArchive,
  decideRestore,
  MAX_ARCHIVE_BATCH,
  REQUIRED_ARCHIVE_FLAGS,
  RESTORE_RETRY_NOTE,
} from "./rules";

// ---------------------------------------------------------------- rules ----

const shown = { sku: "ABC-1", isVisible: true, availability: "available" };

describe("whether a listing may be hidden", () => {
  it("hides a listing the store shows under the SKU that was reviewed, and records how it stood", () => {
    expect(decideArchive({ reviewedSku: "abc-1 ", live: shown })).toEqual({
      action: "write",
      old: { isVisible: true, availability: "available" },
    });
    // Hidden but still purchasable, or shown but not purchasable, is not archived yet.
    expect(
      decideArchive({ reviewedSku: "ABC-1", live: { ...shown, isVisible: false } }),
    ).toMatchObject({ action: "write", old: { isVisible: false, availability: "available" } });
    expect(
      decideArchive({ reviewedSku: "ABC-1", live: { ...shown, availability: "preorder" } }),
    ).toMatchObject({ action: "write", old: { isVisible: true, availability: "preorder" } });
  });

  it("refuses another SKU, and a state the store did not state", () => {
    expect(decideArchive({ reviewedSku: "ABC-1", live: { ...shown, sku: "XYZ" } })).toEqual({
      action: "refuse",
      reason: "sku_differs",
    });
    // A SKU that only begins like the reviewed one, either way round, is another SKU.
    for (const [reviewedSku, sku] of [
      ["ABC-1", "ABC-10"],
      ["ABC-10", "ABC-1"],
    ] as const) {
      expect(decideArchive({ reviewedSku, live: { ...shown, sku } })).toMatchObject({
        reason: "sku_differs",
      });
    }
    expect(decideArchive({ reviewedSku: "ABC-1", live: { ...shown, sku: null } })).toMatchObject({
      reason: "sku_differs",
    });
    for (const live of [
      { ...shown, isVisible: null },
      { ...shown, availability: null },
      { ...shown, availability: "discontinued" },
    ]) {
      expect(decideArchive({ reviewedSku: "ABC-1", live })).toEqual({
        action: "refuse",
        reason: "state_not_stated",
      });
    }
  });

  it("leaves alone a listing already hidden and not purchasable", () => {
    expect(
      decideArchive({
        reviewedSku: "ABC-1",
        live: { sku: "ABC-1", isVisible: false, availability: "disabled" },
      }),
    ).toEqual({ action: "already_hidden" });
  });
});

describe("whether a hidden listing may be put back", () => {
  const hidden = { sku: "ABC-1", isVisible: false, availability: "disabled" };
  const old = { isVisible: true, availability: "preorder" };

  it("puts back exactly what the store showed before, while it still stands as it was left", () => {
    expect(decideRestore({ sku: "ABC-1", old, live: hidden })).toEqual({
      action: "write",
      state: { isVisible: true, availability: "preorder" },
    });
  });

  it("does nothing when it is already back, and leaves a later change standing", () => {
    expect(decideRestore({ sku: "ABC-1", old, live: { ...hidden, ...old } })).toEqual({
      action: "already_back",
    });
    // Someone made it visible again, or purchasable again, in another way.
    expect(
      decideRestore({ sku: "ABC-1", old, live: { ...hidden, availability: "available" } }),
    ).toEqual({ action: "refuse", reason: "changed_since_hidden" });
    expect(decideRestore({ sku: "ABC-1", old, live: { ...hidden, isVisible: true } })).toEqual({
      action: "refuse",
      reason: "changed_since_hidden",
    });
  });

  it("refuses another SKU, an unstated state, and a recorded state it does not know", () => {
    expect(decideRestore({ sku: "ABC-1", old, live: { ...hidden, sku: "Z" } })).toMatchObject({
      reason: "sku_differs",
    });
    expect(
      decideRestore({ sku: "ABC-1", old, live: { ...hidden, isVisible: null } }),
    ).toMatchObject({ reason: "state_not_stated" });
    expect(
      decideRestore({ sku: "ABC-1", old: { isVisible: true, availability: "gone" }, live: hidden }),
    ).toMatchObject({ reason: "state_not_stated" });
  });

  it("offers small batches and needs its own flag", () => {
    expect([...ARCHIVE_BATCH_SIZES]).toEqual([10, 50, 200, 500]);
    expect(MAX_ARCHIVE_BATCH).toBe(500);
    expect(ARCHIVE_TIME_BUDGET_MS).toBe(12 * 60_000);
    expect([...REQUIRED_ARCHIVE_FLAGS]).toEqual([
      "pricing.intelligence",
      "pricing.supplier_listing_archive",
      "external.writebacks",
    ]);
    expect(REQUIRED_ARCHIVE_FLAGS).not.toContain("pricing.supplier_price_writes");
  });
});

// --------------------------------------------------------------- writer ----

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

describe("writing a listing's state", () => {
  it("sends two fields and nothing else, to the product", async () => {
    const calls = installFetch(() =>
      jsonResponse({ data: { id: 10, is_visible: false, availability: "disabled" } }),
    );
    const outcome = await writeBigCommerceListingState({
      credentials,
      productId: "10",
      state: ARCHIVED_STATE,
    });
    expect(outcome).toMatchObject({
      ok: true,
      stateAfter: { isVisible: false, availability: "disabled" },
    });
    expect(calls).toHaveLength(1);
    expect(calls[0]!.url).toBe("https://api.bigcommerce.com/stores/abc123/v3/catalog/products/10");
    expect(calls[0]!.init?.method).toBe("PUT");
    expect(JSON.parse(String(calls[0]!.init?.body))).toEqual({
      is_visible: false,
      availability: "disabled",
    });
    expect(buildListingStateRequestPayload({ productId: "10", state: ARCHIVED_STATE })).toEqual({
      method: "PUT",
      path: "/v3/catalog/products/10",
      body: { is_visible: false, availability: "disabled" },
    });
  });

  it("refuses a state or an id it does not know, without a request", async () => {
    const calls = installFetch(() => jsonResponse({}));
    for (const args of [
      { productId: "10", state: { isVisible: false, availability: "deleted" } },
      { productId: "10/variants/3", state: ARCHIVED_STATE },
      { productId: "", state: ARCHIVED_STATE },
      { productId: "10", state: { isVisible: "no", availability: "disabled" } },
    ]) {
      const outcome = await writeBigCommerceListingState({ credentials, ...args } as never);
      expect(outcome).toMatchObject({ ok: false, status: "shape" });
    }
    expect(calls).toHaveLength(0);
  });

  it("reports a refusal, a lost answer, and an answer that does not repeat the state", async () => {
    installFetch(() => jsonResponse({ title: "no" }, 422));
    expect(
      await writeBigCommerceListingState({ credentials, productId: "10", state: ARCHIVED_STATE }),
    ).toMatchObject({ ok: false, status: 422 });
    installFetch(() => {
      throw new Error("timeout");
    });
    expect(
      await writeBigCommerceListingState({ credentials, productId: "10", state: ARCHIVED_STATE }),
    ).toMatchObject({ ok: false, status: "network" });
    installFetch(() => jsonResponse({ data: {} }));
    expect(
      await writeBigCommerceListingState({ credentials, productId: "10", state: ARCHIVED_STATE }),
    ).toMatchObject({ ok: true, stateAfter: { isVisible: null, availability: null } });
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
      const what = args.data.sendStatus ?? args.data.status ?? args.data.restoreNote ?? "restored";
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
    supplierPriceUpdateItem: table(() => db.lines, "item"),
    supplierPriceSendRun: table(() => db.runs, "run"),
    approval: {
      ...table(() => db.approvals, "approval"),
      create: vi.fn(async (args: { data: Row }) => {
        const row: Row = { id: `approval${db.approvals.length + 1}`, ...args.data };
        db.approvals.push(row);
        return row;
      }),
    },
    supplierListingArchiveLog: {
      ...table(() => db.logs, "log"),
      create: vi.fn(async (args: { data: Row }) => {
        const row: Row = {
          id: `log${db.logs.length + 1}`,
          reason: null,
          restoredAt: null,
          restoreNote: null,
          restoreTriedAt: null,
          createdAt: new Date(Date.now() + db.logs.length),
          ...args.data,
        };
        db.logs.push(row);
        db.events.push(
          `log created ${String(row.status)} old=${String(row.oldIsVisible)}/${String(row.oldAvailability)}`,
        );
        return row;
      }),
    },
  };
  prisma.$transaction = vi.fn(async (run: (tx: unknown) => unknown) => run(prisma));
  return { prisma };
});

/** A listing a person marked "to archive" in an approved update. */
const offList = (id: string, productId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  kind: "not_on_list",
  status: "ready",
  sendStatus: null,
  sendNote: null,
  sendTriedAt: null,
  sku: id,
  matchedSku: id,
  product: { sourceId: productId, deletedAt: null },
  productVariant: { sourceId: "77" },
  ...overrides,
});

let seeded = 0;
/** A row as the service leaves it for a listing it hid. */
const hiddenLog = (id: string, productId: string, overrides: Row = {}): Row => ({
  id,
  supplierPriceUpdateId: "u1",
  supplierPriceUpdateItemId: null,
  storeId: "store1",
  bigcommerceProductId: productId,
  sku: id,
  oldIsVisible: true,
  oldAvailability: "available",
  status: "sent",
  reason: null,
  restoredAt: null,
  restoreNote: null,
  restoreTriedAt: null,
  createdAt: new Date(2026, 0, 1, 0, 0, (seeded += 1)),
  ...overrides,
});

const approvedUpdate = (): Row => ({
  id: "u1",
  storeId: "store1",
  status: "approved",
  approvedAt: new Date(2026, 0, 1),
  sendLeaseUntil: null,
  fileName: "catalogue.xlsx",
  store: { name: "Test Store" },
});

const archiveApproval = (overrides: Row = {}): Row => ({
  id: "ap1",
  approvalType: "supplier_listing_archive",
  relatedEntityType: "SupplierPriceUpdate",
  relatedEntityId: "u1",
  status: "approved",
  requestedAt: new Date(2026, 0, 2),
  decidedAt: new Date(2026, 0, 3),
  ...overrides,
});

type Listing = {
  sku: string;
  is_visible: boolean;
  availability: string;
  base_variant_id?: number | null;
};
const visible = (sku: string, overrides: Partial<Listing> = {}): Listing => ({
  sku,
  is_visible: true,
  availability: "available",
  ...overrides,
});

/**
 * A store of products without options (every base variant is 77) that keeps
 * its state: a write that is answered changes the listing, and so can one
 * whose answer is lost.
 */
function liveStore(
  listings: Record<string, Listing | number>,
  onWrite?: (productId: string, call: number) => "ok" | "lost-answer" | "lost-request" | Response,
): Call[] {
  let writes = 0;
  return installFetch((url, init) => {
    const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
    db.events.push(`${init?.method} ${url.split("/v3")[1]}`);
    const found = listings[productId];
    if (init?.method === "PUT") {
      writes += 1;
      const body = JSON.parse(String(init.body)) as { is_visible: boolean; availability: string };
      const outcome = onWrite ? onWrite(productId, writes) : "ok";
      if (outcome instanceof Response) return outcome;
      if (outcome === "lost-request") throw new Error("connection refused");
      if (typeof found === "object") Object.assign(found, body);
      if (outcome === "lost-answer") throw new Error("The operation was aborted due to timeout");
      return jsonResponse({ data: { id: Number(productId), ...body } });
    }
    return typeof found !== "object"
      ? jsonResponse({}, found ?? 404)
      : jsonResponse({ data: { id: Number(productId), base_variant_id: 77, ...found } });
  });
}

const puts = (calls: Call[]) => calls.filter((call) => call.init?.method === "PUT");
const batch = {
  updateId: "u1",
  actorUserId: "user1",
  actorPermissions: ["pricing.writeback_bigcommerce"],
  batchSize: 10,
};

beforeEach(() => {
  db.flagsOff = [];
  db.update = approvedUpdate();
  db.lines = [];
  db.logs = [];
  db.events = [];
  db.audits = [];
  db.approvals = [archiveApproval()];
  db.runs = [];
});

describe("hiding a batch", () => {
  it("hides the listings marked to archive, recording how each stood before the request", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    db.lines = [
      offList("A", "1"),
      offList("B", "2"),
      // Not part of it: a price line, a listing still waiting for a decision, one kept.
      offList("PRICE", "3", { kind: "price_update" }),
      offList("WAIT", "4", { status: "needs_review" }),
      offList("KEEP", "5", { status: "excluded" }),
    ];
    const listings = {
      1: visible("A"),
      2: visible("B", { is_visible: false, availability: "preorder" }),
      3: visible("PRICE"),
      4: visible("WAIT"),
      5: visible("KEEP"),
    };
    const calls = liveStore(listings);
    const result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({
      attempted: 2,
      written: 2,
      refused: 0,
      failed: 0,
      stopped: null,
    });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["1", "2"]);
    for (const call of puts(calls)) {
      expect(JSON.parse(String(call.init?.body))).toEqual({
        is_visible: false,
        availability: "disabled",
      });
    }
    expect(listings[1]).toMatchObject({ is_visible: false, availability: "disabled" });
    expect(listings[3]).toMatchObject({ is_visible: true });
    expect(listings[4]).toMatchObject({ is_visible: true });
    expect(listings[5]).toMatchObject({ is_visible: true });
    expect(db.logs).toHaveLength(2);
    expect(db.logs[1]).toMatchObject({
      status: "sent",
      sku: "B",
      bigcommerceProductId: "2",
      oldIsVisible: false,
      oldAvailability: "preorder",
      actorUserId: "user1",
      requestPayload: { body: { is_visible: false, availability: "disabled" } },
    });
    expect(db.lines.slice(0, 2).map((line) => line.sendStatus)).toEqual(["sent", "sent"]);
    expect(db.lines.slice(2).map((line) => line.sendStatus)).toEqual([null, null, null]);
    // The row is on record before the request goes out.
    const created = db.events.indexOf("log created queued old=true/available");
    const put = db.events.indexOf("PUT /catalog/products/1");
    expect(created).toBeGreaterThan(-1);
    expect(created).toBeLessThan(put);
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_listing_archive_batch",
      actorUserId: "user1",
      afterData: { written: 2 },
    });
    // The lease is given back.
    expect(db.update!.sendLeaseUntil).toBeNull();
  });

  it("refuses to start without the permission, a flag, an approved update, its own approval, or the lease", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    db.lines = [offList("A", "1")];
    db.logs = [hiddenLog("H", "9")];
    const calls = liveStore({
      1: visible("A"),
      9: visible("H", { is_visible: false, availability: "disabled" }),
    });
    const refused = async (run: () => Promise<unknown>, pattern: RegExp, reason: string) => {
      db.audits = [];
      await expect(run()).rejects.toThrow(pattern);
      expect(db.audits.at(-1)).toMatchObject({
        action: "pricing.supplier_listing_archive_refused",
        afterData: { reason },
      });
    };
    const hide = () => archiveSupplierListingsBatch(batch);
    const back = () => restoreSupplierListingsBatch(batch);

    await refused(
      () => archiveSupplierListingsBatch({ ...batch, actorPermissions: ["pricing.view"] }),
      /do not have permission/,
      "missing_permission",
    );
    await refused(
      () => restoreSupplierListingsBatch({ ...batch, actorPermissions: [] }),
      /do not have permission/,
      "missing_permission",
    );
    for (const flag of REQUIRED_ARCHIVE_FLAGS) {
      db.flagsOff = [flag];
      await refused(hide, /switched off/, "flags_off");
      await refused(back, /switched off/, "flags_off");
    }
    db.flagsOff = [];
    // The switch for sending prices is another switch: off, it stops nothing here; on, it allows nothing.
    db.flagsOff = ["pricing.supplier_listing_archive"];
    await refused(hide, /pricing\.supplier_listing_archive/, "flags_off");
    db.flagsOff = [];

    for (const status of ["draft", "cancelled"]) {
      db.update = { ...approvedUpdate(), status };
      await refused(hide, /only for an approved update/, "not_approved");
    }
    db.update = { ...approvedUpdate(), status: "cancelled", approvedAt: null };
    await refused(back, /only for an update that was approved/, "not_approved");
    db.update = approvedUpdate();

    // An approval to send prices, a pending or rejected one, or one for another update, is not this approval.
    for (const approvals of [
      [],
      [archiveApproval({ approvalType: "supplier_price_send" })],
      [archiveApproval({ status: "pending" })],
      [archiveApproval({ status: "rejected" })],
      [archiveApproval({ relatedEntityId: "u2" })],
    ]) {
      db.approvals = approvals;
      await refused(hide, /has not been approved/, "no_archive_approval");
    }
    db.approvals = [archiveApproval()];

    db.runs = [
      {
        id: "r1",
        supplierPriceUpdateId: "u1",
        status: "running",
        startedAt: new Date(),
        heartbeatAt: new Date(),
      },
    ];
    await refused(hide, /background price run/, "run_going");
    await refused(back, /background price run/, "run_going");
    db.runs = [];

    db.update = { ...approvedUpdate(), sendLeaseUntil: new Date(Date.now() + 60_000) };
    await refused(hide, /Another batch/, "batch_running");
    await refused(back, /Another batch/, "batch_running");

    expect(calls).toHaveLength(0);
    expect(db.logs).toHaveLength(1);
    expect(db.lines[0]!.sendStatus).toBeNull();

    // A lease that has run out is no obstacle.
    db.update = { ...approvedUpdate(), sendLeaseUntil: new Date(Date.now() - 1000) };
    expect((await hide()).written).toBe(1);
  });

  it("leaves for a person a listing that is not the one reviewed, is one option of several, or is gone", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    db.lines = [
      offList("RENAMED", "1"),
      offList("OPTION", "2", { productVariant: { sourceId: "500" } }),
      offList("OPTION2", "3", { productVariant: { sourceId: "500" } }),
      offList("GONE", "4"),
      offList("RETIRED", "5", { product: { sourceId: "5", deletedAt: new Date() } }),
      offList("NOID", "6", { product: null }),
      offList("UNSTATED", "7"),
      offList("NOBASE", "8"),
      offList("NOROW", "9", { productVariant: null }),
      offList("NOROW_OPTIONS", "10", { productVariant: null }),
      offList("NOROW_UNSTATED", "11", { productVariant: null }),
      offList("NEAR", "12"),
    ];
    const listings: Record<string, Listing | number> = {
      1: visible("OTHER-SKU"),
      // A product with real options has no base variant.
      2: visible("OPTION", { base_variant_id: null }),
      // The variant on record is not the product's base variant.
      3: visible("OPTION2", { base_variant_id: 77 }),
      4: 404,
      5: visible("RETIRED"),
      7: { sku: "UNSTATED", availability: "available" } as never,
      9: visible("NOROW"),
      10: visible("NOROW_OPTIONS", { base_variant_id: null }),
      12: visible("NEAR-2"),
    };
    const calls = installFetch((url, init) => {
      const productId = /products\/(\d+)/.exec(url)?.[1] ?? "";
      const found = listings[productId];
      if (init?.method === "PUT") {
        const body = JSON.parse(String(init.body)) as Row;
        Object.assign(found as Listing, body);
        return jsonResponse({ data: { id: Number(productId), ...body } });
      }
      if (productId === "8") return jsonResponse({ data: { id: 8, ...visible("NOBASE") } });
      if (productId === "11")
        return jsonResponse({ data: { id: 11, ...visible("NOROW_UNSTATED") } });
      return typeof found !== "object"
        ? jsonResponse({}, 404)
        : jsonResponse({ data: { id: Number(productId), base_variant_id: 77, ...found } });
    });
    const result = await archiveSupplierListingsBatch({ ...batch, batchSize: 50 });
    expect(
      Object.fromEntries(db.lines.map((line) => [line.id, [line.sendStatus, line.sendNote]])),
    ).toEqual({
      RENAMED: ["refused", "sku_differs"],
      OPTION: ["refused", "one_option_of_a_product"],
      OPTION2: ["refused", "listing_not_on_record"],
      GONE: ["refused", "listing_not_found_in_store"],
      RETIRED: ["refused", "listing_not_on_record"],
      NOID: ["refused", "listing_not_on_record"],
      UNSTATED: ["refused", "state_not_stated"],
      NOBASE: ["refused", "state_not_stated"],
      // No variant on record: not taken for a whole product on that account.
      NOROW: ["refused", "listing_not_on_record"],
      NOROW_OPTIONS: ["refused", "one_option_of_a_product"],
      NOROW_UNSTATED: ["refused", "state_not_stated"],
      NEAR: ["refused", "sku_differs"],
    });
    expect(result).toMatchObject({ attempted: 12, written: 0, refused: 12 });
    // Nothing was written, and nothing was asked about a retired listing.
    expect(puts(calls)).toHaveLength(0);
    expect(calls.some((call) => /products\/5$/.test(call.url))).toBe(false);
    expect(db.logs).toHaveLength(0);
  });

  it("skips a listing someone else already hid, and writes no record that could put it back", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    db.lines = [offList("THEIRS", "1")];
    const listings = { 1: visible("THEIRS", { is_visible: false, availability: "disabled" }) };
    const calls = liveStore(listings);
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ skipped: 1, written: 0 });
    expect(db.lines[0]).toMatchObject({ sendStatus: "skipped", sendNote: "already_hidden" });
    expect(db.logs).toHaveLength(0);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ attempted: 0, written: 0 });
    expect(puts(calls)).toHaveLength(0);
    expect(listings[1]).toMatchObject({ is_visible: false, availability: "disabled" });
  });

  it("reads again a listing whose answer was lost, and marks it hidden only if it is", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    // The write landed but its answer was lost.
    db.lines = [offList("LANDED", "1"), offList("NEXT", "2")];
    const listings = { 1: visible("LANDED", { availability: "preorder" }), 2: visible("NEXT") };
    let calls = liveStore(listings, (_id, call) => (call === 1 ? "lost-answer" : "ok"));
    const first = await archiveSupplierListingsBatch(batch);
    expect(first).toMatchObject({ written: 0, failed: 1, stopKind: "unclear" });
    expect(puts(calls)).toHaveLength(1);
    expect(db.lines[0]).toMatchObject({ sendStatus: "queued", sendNote: ARCHIVE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued", reason: ARCHIVE_UNKNOWN_REASON });
    expect(db.lines[1]!.sendStatus).toBeNull();
    // Nothing can be put back on an unsettled record.
    calls = liveStore(listings);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ attempted: 0 });
    // The next press reads it first, finds it hidden, and does not write it again.
    const second = await archiveSupplierListingsBatch(batch);
    expect(second).toMatchObject({ alreadyThere: 1, written: 1, stopped: null });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["2"]);
    expect(db.logs[0]).toMatchObject({ status: "sent", oldAvailability: "preorder" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "sent" });
    // And it goes back exactly as it was.
    await restoreSupplierListingsBatch(batch);
    expect(listings[1]).toMatchObject({ is_visible: true, availability: "preorder" });

    // The request never reached the store: the open record is closed and the listing is written again.
    db.lines = [offList("LOST", "3")];
    db.logs = [];
    const more = { 3: visible("LOST") };
    liveStore(more, (_id, call) => (call === 1 ? "lost-request" : "ok"));
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ stopKind: "unclear" });
    expect(more[3]).toMatchObject({ is_visible: true });
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ written: 1 });
    expect(db.logs.map((log) => [log.status, log.reason])).toEqual([
      ["failed", ARCHIVE_NOT_LANDED_REASON],
      ["sent", null],
    ]);
    expect(more[3]).toMatchObject({ is_visible: false, availability: "disabled" });
  });

  it("does not take an answer that fails to repeat the state as done, hiding or putting back", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    db.lines = [offList("A", "1"), offList("B", "2")];
    liveStore({ 1: visible("A"), 2: visible("B") }, () => jsonResponse({ data: { id: 1 } }));
    const hid = await archiveSupplierListingsBatch(batch);
    expect(hid).toMatchObject({ attempted: 1, written: 0, failed: 1, stopKind: "unclear" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "queued", sendNote: ARCHIVE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued", responseStatus: "200" });

    db.logs = [hiddenLog("h", "1", { sku: "A" })];
    liveStore({ 1: visible("A", { is_visible: false, availability: "disabled" }) }, () =>
      jsonResponse({ data: { id: 1, is_visible: true } }),
    );
    const back = await restoreSupplierListingsBatch(batch);
    expect(back).toMatchObject({ written: 0, failed: 1, stopKind: "unclear" });
    expect(db.logs[0]).toMatchObject({ restoredAt: null, restoreNote: null });
  });

  it("recognises a write that landed late only from the latest attempt, and only soon after", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000);
    const judgedLost = (id: string, line: string, at: Date, overrides: Row = {}) =>
      hiddenLog(id, "1", {
        sku: line,
        supplierPriceUpdateItemId: line,
        status: "failed",
        reason: ARCHIVE_NOT_LANDED_REASON,
        oldAvailability: "preorder",
        createdAt: at,
        completedAt: at,
        ...overrides,
      });
    const hiddenStore = () => ({
      1: visible("LATE", { is_visible: false, availability: "disabled" }),
    });
    const failedLine = () => [
      offList("LATE", "1", { sendStatus: "failed", sendNote: "store_rejected" }),
    ];

    // Judged lost five minutes ago, and now hidden: it landed late, and can be put back.
    db.lines = failedLine();
    db.logs = [judgedLost("recent", "LATE", minutesAgo(5))];
    let listings = hiddenStore();
    let calls = liveStore(listings);
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ alreadyThere: 1 });
    expect(db.logs[0]).toMatchObject({ status: "sent" });
    await restoreSupplierListingsBatch(batch);
    expect(listings[1]).toMatchObject({ is_visible: true, availability: "preorder" });
    expect(puts(calls)).toHaveLength(1);

    // Judged lost hours ago: a person hid it since. It is theirs, and no put-back touches it.
    db.lines = failedLine();
    db.logs = [judgedLost("old", "LATE", minutesAgo(180))];
    listings = hiddenStore();
    calls = liveStore(listings);
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({
      alreadyThere: 0,
      skipped: 1,
    });
    expect(db.logs[0]).toMatchObject({ status: "failed" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "skipped", sendNote: "already_hidden" });
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ attempted: 0 });
    expect(listings[1]).toMatchObject({ is_visible: false, availability: "disabled" });

    // A later attempt the store plainly rejected: the earlier one claims nothing, however recent.
    db.lines = failedLine();
    db.logs = [
      judgedLost("first", "LATE", minutesAgo(6)),
      hiddenLog("second", "1", {
        sku: "LATE",
        supplierPriceUpdateItemId: "LATE",
        status: "failed",
        reason: "store_rejected",
        createdAt: minutesAgo(4),
        completedAt: minutesAgo(4),
      }),
    ];
    listings = hiddenStore();
    liveStore(listings);
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({
      alreadyThere: 0,
      skipped: 1,
    });
    expect(db.logs.map((log) => log.status)).toEqual(["failed", "failed"]);
    // Another line's recent attempt claims nothing for this line either.
    db.lines = failedLine();
    db.logs = [judgedLost("theirs", "OTHER-LINE", minutesAgo(5))];
    liveStore(hiddenStore());
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({
      alreadyThere: 0,
      skipped: 1,
    });
  });

  it("settles an unsettled attempt before anything can refuse the line, so a hidden listing keeps its way back", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    const unsettled = (id: string, productId: string, lineOverrides: Row = {}) => {
      db.lines = [
        offList(id, productId, {
          sendStatus: "queued",
          sendNote: ARCHIVE_UNKNOWN_REASON,
          ...lineOverrides,
        }),
      ];
      db.logs = [
        hiddenLog(`${id}-log`, productId, {
          sku: id,
          supplierPriceUpdateItemId: id,
          status: "queued",
          reason: ARCHIVE_UNKNOWN_REASON,
        }),
      ];
    };
    const hiddenAs = (sku: string, overrides: Partial<Listing> = {}) =>
      visible(sku, { is_visible: false, availability: "disabled", ...overrides });

    // The write landed; since then the SKU was edited in the store, the product
    // gained options, the answer left the base variant out, or the local record was retired.
    const cases: [string, Listing, Row][] = [
      ["RENAMED", hiddenAs("SOMETHING-ELSE"), {}],
      ["OPTIONS", hiddenAs("OPTIONS", { base_variant_id: null }), {}],
      ["RETIRED", hiddenAs("RETIRED"), { product: { sourceId: "1", deletedAt: new Date() } }],
      ["NOLOCAL", hiddenAs("NOLOCAL"), { product: null }],
    ];
    for (const [id, listing, lineOverrides] of cases) {
      unsettled(id, "1", lineOverrides);
      const calls = liveStore({ 1: listing });
      const result = await archiveSupplierListingsBatch(batch);
      expect(result, id).toMatchObject({ alreadyThere: 1, refused: 0, written: 0 });
      expect(db.logs[0], id).toMatchObject({ status: "sent", reason: "found_to_have_landed" });
      expect(db.lines[0], id).toMatchObject({ sendStatus: "sent" });
      expect(puts(calls), id).toHaveLength(0);
      // The row is there for the put-back to work from.
      expect((await restoreSupplierListingsBatch(batch)).attempted, id).toBe(1);
    }
    // One whose identity still holds goes back exactly as it was.
    unsettled("SAME", "1");
    const listings = { 1: hiddenAs("SAME") };
    liveStore(listings);
    await archiveSupplierListingsBatch(batch);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ written: 1 });
    expect(listings[1]).toMatchObject({ is_visible: true, availability: "available" });

    // The write did not land, and the line is now refused: the attempt is closed, nothing is hidden.
    unsettled("RENAMED", "1");
    const calls = liveStore({ 1: visible("SOMETHING-ELSE") });
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ refused: 1, written: 0 });
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: ARCHIVE_NOT_LANDED_REASON });
    expect(db.lines[0]).toMatchObject({ sendStatus: "refused", sendNote: "sku_differs" });
    expect(puts(calls)).toHaveLength(0);
    // Gone from the store altogether: closed as well.
    unsettled("GONE", "1");
    liveStore({ 1: 404 });
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ refused: 1 });
    expect(db.logs[0]).toMatchObject({ status: "failed" });
  });

  it("takes only its own update's lines", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    db.lines = [offList("MINE", "1"), offList("THEIRS", "2", { supplierPriceUpdateId: "u2" })];
    const listings = { 1: visible("MINE"), 2: visible("THEIRS") };
    const calls = liveStore(listings);
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ attempted: 1, written: 1 });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["1"]);
    expect(listings[2]).toMatchObject({ is_visible: true });
  });

  it("stops at once when the switch goes off or the update is cancelled", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    for (const interrupt of ["switch", "cancel"] as const) {
      db.flagsOff = [];
      db.update = approvedUpdate();
      db.logs = [];
      db.lines = ["1", "2", "3"].map((id) => offList(`L${id}`, id));
      const listings = { 1: visible("L1"), 2: visible("L2"), 3: visible("L3") };
      const calls = liveStore(listings, () => {
        if (interrupt === "switch") db.flagsOff = ["external.writebacks"];
        else db.update!.status = "cancelled";
        return "ok";
      });
      const result = await archiveSupplierListingsBatch(batch);
      expect(puts(calls)).toHaveLength(1);
      expect(result).toMatchObject({ attempted: 1, written: 1 });
      expect(result.stopped).toMatch(interrupt === "switch" ? /switched off/ : /cancelled/);
      expect(listings[2]).toMatchObject({ is_visible: true });
      expect(db.logs).toHaveLength(1);
      expect(db.lines[1]!.sendStatus).toBeNull();
    }
  });

  it("stops when another batch has taken the update over, and keeps an unreadable unsettled listing unsettled", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    db.lines = ["1", "2", "3"].map((id) => offList(`L${id}`, id));
    const calls = liveStore({ 1: visible("L1"), 2: visible("L2"), 3: visible("L3") }, () => {
      // The lease ran out and someone else's batch now holds the update.
      db.update!.sendLeaseUntil = new Date(Date.now() + 999_000);
      return "ok";
    });
    const result = await archiveSupplierListingsBatch(batch);
    expect(puts(calls)).toHaveLength(1);
    expect(result.stopped).toMatch(/another batch took it over/);
    // The other batch's lease is not released by this one.
    expect(db.update!.sendLeaseUntil).toBeInstanceOf(Date);

    // An attempt whose outcome is not known is not turned into a plain failure by a failed read.
    db.update = approvedUpdate();
    db.lines = [offList("OPEN", "1", { sendStatus: "queued", sendNote: ARCHIVE_UNKNOWN_REASON })];
    db.logs = [
      hiddenLog("open", "1", { sku: "OPEN", supplierPriceUpdateItemId: "OPEN", status: "queued" }),
    ];
    liveStore({ 1: 500 });
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({ failed: 1, written: 0 });
    expect(db.lines[0]).toMatchObject({ sendStatus: "queued", sendNote: ARCHIVE_UNKNOWN_REASON });
    expect(db.logs[0]).toMatchObject({ status: "queued" });
  });

  it("stops on a busy store, on rejections running, on an unreadable store, and when out of time", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    const five = () => ["1", "2", "3", "4", "5"].map((id) => offList(`L${id}`, id));
    const store = (): Record<string, Listing | number> =>
      Object.fromEntries(["1", "2", "3", "4", "5"].map((id) => [id, visible(`L${id}`)]));

    // A read answered 429 leaves the listing where it was.
    db.lines = five();
    let calls = liveStore({ ...store(), 2: 429 });
    let result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 1, written: 1, stopKind: "rate_limited" });
    expect(db.lines[1]).toMatchObject({ sendStatus: null, sendTriedAt: null });

    // A write answered 429 changed nothing: failed, and tried again later.
    db.lines = five();
    db.logs = [];
    calls = liveStore(store(), () => jsonResponse({}, 429));
    result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 1, failed: 1, stopKind: "rate_limited" });
    expect(puts(calls)).toHaveLength(1);
    expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "store_busy" });
    expect(db.logs[0]).toMatchObject({ status: "failed", reason: "store_busy" });

    // Three rejections running stop the batch; the fourth listing is not asked.
    db.lines = five();
    db.logs = [];
    calls = liveStore(store(), () => jsonResponse({ title: "no" }, 422));
    result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, failed: 3, stopKind: "rejections" });
    expect(puts(calls)).toHaveLength(3);
    expect(db.lines[3]!.sendStatus).toBeNull();
    // A rejection between successes does not count toward the stop.
    db.lines = five();
    db.logs = [];
    liveStore(store(), (_id, call) => (call % 2 === 1 ? jsonResponse({}, 422) : "ok"));
    expect(await archiveSupplierListingsBatch(batch)).toMatchObject({
      attempted: 5,
      written: 2,
      failed: 3,
      stopKind: null,
    });

    // Three unreadable listings running stop it too.
    db.lines = five();
    db.logs = [];
    calls = liveStore({ 1: 500, 2: 500, 3: 500, 4: visible("L4"), 5: visible("L5") });
    result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, failed: 3, stopKind: "store" });
    expect(db.lines[0]).toMatchObject({ sendStatus: "failed", sendNote: "read_failed" });
    expect(puts(calls)).toHaveLength(0);

    // A batch whose lease was taken from it stops before its next line: the
    // lease is renewed on every line, not only before a write.
    db.lines = five();
    db.logs = [];
    calls = liveStore(Object.fromEntries([1, 2, 3, 4, 5].map((id) => [id, visible(`L${id}`)])));
    let asked = 0;
    result = await archiveSupplierListingsBatch({
      ...batch,
      now: () => {
        asked += 1;
        if (asked === 4 && db.update) db.update.sendLeaseUntil = new Date(Date.now() + 999_999);
        return 0;
      },
    });
    expect(result.stopped).toMatch(/another batch took it over/);
    expect(puts(calls).length).toBeLessThan(5);
    db.update = approvedUpdate();

    // Out of time: what is left waits for the next press.
    db.lines = five();
    db.logs = [];
    liveStore(store());
    let clock = 0;
    result = await archiveSupplierListingsBatch({
      ...batch,
      now: () => (clock += ARCHIVE_TIME_BUDGET_MS / 2 + 1),
    });
    expect(result.stopKind).toBe("time_limit");
    expect(result.written).toBeLessThan(5);
    expect(result.written).toBeGreaterThan(0);
  });

  it("takes unsettled listings first, then untried, then failed least recently tried; never more than its size", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    const earlier = new Date(2026, 0, 1);
    const later = new Date(2026, 0, 2);
    db.lines = [
      offList("F-LATER", "1", {
        sendStatus: "failed",
        sendNote: "store_rejected",
        sendTriedAt: later,
      }),
      offList("F-EARLIER", "2", {
        sendStatus: "failed",
        sendNote: "store_rejected",
        sendTriedAt: earlier,
      }),
      offList("NEW-B", "3"),
      offList("NEW-A", "4"),
      offList("OPEN", "5", { sendStatus: "queued", sendNote: ARCHIVE_UNKNOWN_REASON }),
      // Settled one way or another: not taken again.
      offList("DONE", "6", { sendStatus: "sent" }),
      offList("REFUSED", "7", { sendStatus: "refused" }),
      offList("SKIPPED", "8", { sendStatus: "skipped" }),
      offList("BACK", "9", { sendStatus: "rolled_back" }),
    ];
    const listings = Object.fromEntries(
      db.lines.map((line) => [(line.product as Row).sourceId as string, visible(String(line.id))]),
    );
    const calls = liveStore(listings);
    await archiveSupplierListingsBatch(batch);
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["5", "4", "3", "2", "1"]);

    // A size above the largest offered is cut to it; a size that is no number is refused.
    db.lines = Array.from({ length: 520 }, (_, i) =>
      offList(`L${String(i).padStart(3, "0")}`, String(i + 100)),
    );
    db.logs = [];
    const many = liveStore(
      Object.fromEntries(
        db.lines.map((line) => [
          (line.product as Row).sourceId as string,
          visible(String(line.id)),
        ]),
      ),
    );
    const result = await archiveSupplierListingsBatch({ ...batch, batchSize: 5000 });
    expect(result.written).toBe(MAX_ARCHIVE_BATCH);
    expect(db.lines.filter((line) => line.sendStatus == null)).toHaveLength(20);
    expect(puts(many)).toHaveLength(MAX_ARCHIVE_BATCH);
    for (const batchSize of [0, -1, 2.5, Number.NaN]) {
      await expect(archiveSupplierListingsBatch({ ...batch, batchSize })).rejects.toThrow(
        /Choose how many/,
      );
    }
  });
});

describe("putting a batch back", () => {
  it("puts each listing back as the store showed it before, with no approval, also after a cancellation", async () => {
    const { restoreSupplierListingsBatch } = await import("./archive");
    db.approvals = [];
    db.update = { ...approvedUpdate(), status: "cancelled" };
    db.lines = [offList("A", "1", { sendStatus: "sent" })];
    db.logs = [
      hiddenLog("A-log", "1", { sku: "A", supplierPriceUpdateItemId: "A" }),
      hiddenLog("B-log", "2", { sku: "B", oldIsVisible: false, oldAvailability: "available" }),
      hiddenLog("C-log", "3", { sku: "C", oldIsVisible: true, oldAvailability: "preorder" }),
      // Not hidden by this update, or already put back, or another update's: untouched.
      hiddenLog("failed", "4", { sku: "D", status: "failed" }),
      hiddenLog("open", "5", { sku: "E", status: "queued" }),
      hiddenLog("done", "6", { sku: "F", restoredAt: new Date() }),
      hiddenLog("other", "7", { sku: "G", supplierPriceUpdateId: "u2" }),
    ];
    const hiddenNow = (sku: string) =>
      visible(sku, { is_visible: false, availability: "disabled" });
    const listings = Object.fromEntries(
      ["A", "B", "C", "D", "E", "F", "G"].map((sku, i) => [String(i + 1), hiddenNow(sku)]),
    );
    const calls = liveStore(listings);
    const result = await restoreSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, written: 3, failed: 0, stopped: null });
    expect(puts(calls).map((call) => JSON.parse(String(call.init?.body)))).toEqual([
      { is_visible: true, availability: "available" },
      { is_visible: false, availability: "available" },
      { is_visible: true, availability: "preorder" },
    ]);
    for (const id of ["4", "5", "6", "7"]) {
      expect(listings[id]).toMatchObject({ is_visible: false, availability: "disabled" });
    }
    expect(db.logs[0]).toMatchObject({ restoredById: "user1" });
    expect(db.logs[0]!.restoredAt).toBeInstanceOf(Date);
    expect(db.lines[0]).toMatchObject({ sendStatus: "rolled_back" });
    expect(db.audits.at(-1)).toMatchObject({ action: "pricing.supplier_listing_restore_batch" });
    // Nothing is left to put back.
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ attempted: 0 });
  });

  it("renews the lease on every line, in hiding and in putting back, when no line ends in a write", async () => {
    const { archiveSupplierListingsBatch, restoreSupplierListingsBatch } =
      await import("./archive");
    const { prisma } = await import("@/server/db/client");
    const renew = vi.mocked(prisma.supplierPriceUpdate.updateMany);
    const hidden = { is_visible: false, availability: "disabled" } as const;

    // Four listings the store already hides: each ends without a request.
    db.lines = [1, 2, 3, 4].map((id) => offList(`L${id}`, String(id)));
    db.logs = [];
    let calls = liveStore(
      Object.fromEntries([1, 2, 3, 4].map((id) => [id, visible(`L${id}`, hidden)])),
    );
    renew.mockClear();
    const hid = await archiveSupplierListingsBatch(batch);
    expect(hid).toMatchObject({ attempted: 4, written: 0 });
    expect(puts(calls)).toHaveLength(0);
    // Taken once, renewed once a line, released once.
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(6);

    // Four listings already back in the store: the same for putting back.
    db.logs = [1, 2, 3, 4].map((id) => hiddenLog(`h${id}`, String(id), { sku: `L${id}` }));
    calls = liveStore(Object.fromEntries([1, 2, 3, 4].map((id) => [id, visible(`L${id}`)])));
    renew.mockClear();
    const back = await restoreSupplierListingsBatch(batch);
    expect(back).toMatchObject({ attempted: 4, written: 0, alreadyThere: 4 });
    expect(puts(calls)).toHaveLength(0);
    expect(renew.mock.calls.length).toBeGreaterThanOrEqual(6);

    // Taken over between two such lines: putting back stops before the next.
    db.logs = [1, 2, 3, 4].map((id) => hiddenLog(`h${id}`, String(id), { sku: `L${id}` }));
    calls = liveStore(Object.fromEntries([1, 2, 3, 4].map((id) => [id, visible(`L${id}`)])));
    let asked = 0;
    const taken = await restoreSupplierListingsBatch({
      ...batch,
      now: () => {
        asked += 1;
        if (asked === 3 && db.update) db.update.sendLeaseUntil = new Date(Date.now() + 999_999);
        return 0;
      },
    });
    expect(taken.stopped).toMatch(/another batch took it over/);
    expect(taken.attempted).toBeLessThan(4);
    db.update = approvedUpdate();
  });

  it("never hides a listing the sheet names under another way of writing its SKU (2026-12-28)", async () => {
    const { archiveSupplierListingsBatch } = await import("./archive");
    db.lines = [
      // Raised as off the list, and marked to archive: the store's own
      // spelling of products the sheet does carry.
      offList("A3M 1527-0", "1"),
      offList("DYND11554", "2"),
      // Really off the list.
      offList("GONE-1", "3"),
      // The sheet's lines of the same update, and one of another update.
      offList("s1", "0", { kind: "new_product", sku: "3M 1527-0", matchedSku: null }),
      offList("s2", "0", { kind: "price_update", sku: "DYND 11554", matchedSku: null }),
      offList("s3", "0", {
        kind: "new_product",
        sku: "GONE 1",
        matchedSku: null,
        supplierPriceUpdateId: "u2",
      }),
    ];
    db.logs = [];
    const calls = liveStore({
      1: visible("A3M 1527-0"),
      2: visible("DYND11554"),
      3: visible("GONE-1"),
    });
    const result = await archiveSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 3, written: 1, refused: 2 });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["3"]);
    // Not even read from the store: nothing about them is in question.
    expect(calls.filter((call) => /products\/[12]\b/.test(call.url))).toHaveLength(0);
    expect(db.lines.slice(0, 3).map((line) => [line.sku, line.sendStatus, line.sendNote])).toEqual([
      ["A3M 1527-0", "refused", "on_sheet_under_similar_sku"],
      ["DYND11554", "refused", "on_sheet_under_similar_sku"],
      ["GONE-1", "sent", null],
    ]);

    // An attempt left open on such a listing is settled first; found not to
    // have hidden it, the listing is still refused, not hidden now.
    db.lines = [
      offList("A3M 1527-0", "1", { sendStatus: "queued" }),
      offList("s1", "0", { kind: "new_product", sku: "3M 1527-0", matchedSku: null }),
    ];
    db.logs = [
      {
        id: "open1",
        supplierPriceUpdateItemId: "A3M 1527-0",
        status: "queued",
        bigcommerceProductId: "1",
        createdAt: new Date(),
      },
    ];
    const reopened = liveStore({ 1: visible("A3M 1527-0") });
    const settled = await archiveSupplierListingsBatch(batch);
    expect(settled).toMatchObject({ written: 0, refused: 1 });
    expect(puts(reopened)).toHaveLength(0);
    expect(db.lines[0]).toMatchObject({
      sendStatus: "refused",
      sendNote: "on_sheet_under_similar_sku",
    });
    expect(db.logs[0]).toMatchObject({ status: "failed" });
  });

  it("leaves a listing changed since, one already back, one renamed and one gone, each with its reason", async () => {
    const { restoreSupplierListingsBatch } = await import("./archive");
    db.logs = [
      hiddenLog("changed", "1", { sku: "A" }),
      hiddenLog("back", "2", { sku: "B" }),
      hiddenLog("renamed", "3", { sku: "C" }),
      hiddenLog("gone", "4", { sku: "D" }),
    ];
    const listings: Record<string, Listing | number> = {
      // Someone made it purchasable again but kept it hidden: their decision stands.
      1: visible("A", { is_visible: false, availability: "available" }),
      2: visible("B"),
      3: visible("OTHER", { is_visible: false, availability: "disabled" }),
      4: 404,
    };
    const calls = liveStore(listings);
    const result = await restoreSupplierListingsBatch(batch);
    expect(result).toMatchObject({ attempted: 4, written: 0, alreadyThere: 1, refused: 3 });
    expect(puts(calls)).toHaveLength(0);
    expect(db.logs.map((log) => [log.id, log.restoreNote, log.restoredAt != null])).toEqual([
      ["changed", "changed_since_hidden", false],
      ["back", null, true],
      ["renamed", "sku_differs", false],
      ["gone", "listing_gone", false],
    ]);
    // Set aside for good: not asked about again.
    const again = liveStore(listings);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ attempted: 0 });
    expect(again).toHaveLength(0);
  });

  it("keeps a rejected put-back behind the others, and settles a lost answer by reading again", async () => {
    const { restoreSupplierListingsBatch } = await import("./archive");
    const hiddenNow = (sku: string) =>
      visible(sku, { is_visible: false, availability: "disabled" });
    db.logs = [hiddenLog("bad", "1", { sku: "A" }), hiddenLog("good", "2", { sku: "B" })];
    let listings: Record<string, Listing | number> = { 1: hiddenNow("A"), 2: hiddenNow("B") };
    let calls = liveStore(listings, (id) => (id === "1" ? jsonResponse({}, 422) : "ok"));
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ written: 1, failed: 1 });
    expect(db.logs[0]).toMatchObject({ restoreNote: RESTORE_RETRY_NOTE, restoredAt: null });
    expect(db.logs[0]!.restoreTriedAt).toBeInstanceOf(Date);
    // It is tried again, after any that were never tried.
    db.logs.push(hiddenLog("new", "3", { sku: "C" }));
    listings = { ...listings, 3: hiddenNow("C") };
    calls = liveStore(listings);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ written: 2 });
    expect(puts(calls).map((call) => call.url.split("/").pop())).toEqual(["3", "1"]);

    // Three rejections running stop the batch.
    db.logs = ["1", "2", "3", "4"].map((id) => hiddenLog(`r${id}`, id, { sku: `S${id}` }));
    calls = liveStore(
      Object.fromEntries(["1", "2", "3", "4"].map((id) => [id, hiddenNow(`S${id}`)])),
      () => jsonResponse({}, 422),
    );
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({
      failed: 3,
      stopKind: "rejections",
    });
    expect(puts(calls)).toHaveLength(3);

    // A lost answer leaves the row as it was; the next press reads and finds it back.
    db.logs = [hiddenLog("lost", "1", { sku: "A" })];
    listings = { 1: hiddenNow("A") };
    calls = liveStore(listings, () => "lost-answer");
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({
      written: 0,
      stopKind: "unclear",
    });
    expect(db.logs[0]).toMatchObject({ restoredAt: null, restoreNote: null, restoreTriedAt: null });
    calls = liveStore(listings);
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({
      alreadyThere: 1,
      written: 0,
    });
    expect(puts(calls)).toHaveLength(0);
    expect(db.logs[0]!.restoredAt).toBeInstanceOf(Date);

    // A busy store, on the read or the write, leaves the row untouched.
    db.logs = [hiddenLog("busy", "1", { sku: "A" })];
    liveStore({ 1: 429 });
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({
      attempted: 0,
      stopKind: "rate_limited",
    });
    liveStore({ 1: hiddenNow("A") }, () => jsonResponse({}, 429));
    expect(await restoreSupplierListingsBatch(batch)).toMatchObject({ stopKind: "rate_limited" });
    expect(db.logs[0]).toMatchObject({ restoredAt: null, restoreNote: null, restoreTriedAt: null });
  });

  it("stops putting back when the switch goes off mid-batch", async () => {
    const { restoreSupplierListingsBatch } = await import("./archive");
    const hiddenNow = (sku: string) =>
      visible(sku, { is_visible: false, availability: "disabled" });
    db.logs = ["1", "2", "3"].map((id) => hiddenLog(`h${id}`, id, { sku: `S${id}` }));
    const calls = liveStore(
      Object.fromEntries(["1", "2", "3"].map((id) => [id, hiddenNow(`S${id}`)])),
      () => {
        db.flagsOff = ["pricing.supplier_listing_archive"];
        return "ok";
      },
    );
    const result = await restoreSupplierListingsBatch(batch);
    expect(puts(calls)).toHaveLength(1);
    expect(result.stopped).toMatch(/switched off/);
  });
});

describe("approval to hide", () => {
  it("is asked for once, for an approved update with listings to archive, while hiding is switched on", async () => {
    const { requestArchiveApproval, approvedArchiveApprovalId, getArchiveApproval } =
      await import("./approval");
    db.approvals = [];
    db.lines = [offList("A", "1"), offList("B", "2"), offList("P", "3", { kind: "price_update" })];
    const ask = () => requestArchiveApproval({ updateId: "u1", actorUserId: "user1" });

    db.flagsOff = ["pricing.supplier_listing_archive"];
    await expect(ask()).rejects.toThrow(/switched off/);
    db.flagsOff = [];
    db.update = { ...approvedUpdate(), status: "draft" };
    await expect(ask()).rejects.toThrow(/only for an approved update/);
    db.update = approvedUpdate();
    expect(db.approvals).toHaveLength(0);

    const made = await ask();
    expect(db.approvals[0]).toMatchObject({
      id: made.approvalId,
      approvalType: "supplier_listing_archive",
      relatedEntityType: "SupplierPriceUpdate",
      relatedEntityId: "u1",
      status: "pending",
      requestedById: "user1",
    });
    expect(String(db.approvals[0]!.requestSummary)).toMatch(/hiding 2 listings on Test Store/);
    expect(String(db.approvals[0]!.requestSummary)).toMatch(/Nothing is deleted/);
    expect(db.audits.at(-1)).toMatchObject({
      action: "pricing.supplier_listing_archive_approval_requested",
      afterData: { listings: 2 },
    });
    // Pending authorises nothing, and a second request is refused.
    expect(await approvedArchiveApprovalId("u1")).toBeNull();
    await expect(ask()).rejects.toThrow(/already been asked for/);
    db.approvals[0]!.status = "approved";
    expect(await approvedArchiveApprovalId("u1")).toBe(made.approvalId);
    expect(await getArchiveApproval("u1")).toMatchObject({ status: "approved" });
    await expect(ask()).rejects.toThrow(/already been approved/);
    // After a rejection it can be asked for again.
    db.approvals[0]!.status = "rejected";
    await ask();
    expect(db.approvals).toHaveLength(2);

    // No listings to archive: nothing to ask for.
    db.approvals = [];
    db.lines = [offList("P", "3", { kind: "price_update" })];
    await expect(ask()).rejects.toThrow(/no listings marked to archive/);
  });
});

// --------------------------------------------------------------- guards ----

describe("the archive's write path stays narrow", () => {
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

  const WRITER = "src/server/integrations/bigcommerce/listing-visibility-write.ts";
  const DIR = "src/server/services/pricing/supplier-listing-archive";
  const SERVICE = `${DIR}/archive.ts`;
  const READ_ONLY = `${DIR}/archive-read.ts`;
  const APPROVAL = `${DIR}/approval.ts`;
  const RULES = `${DIR}/rules.ts`;
  const ACTIONS = "src/app/(dashboard)/products/pricing/supplier-archives/actions.ts";
  const FORMS = "src/app/(dashboard)/products/pricing/supplier-archives/forms.tsx";
  const PAGE = "src/app/(dashboard)/products/pricing/supplier-archives/[id]/page.tsx";

  it("the writer sends two fields, by PUT, and can delete nothing", () => {
    const code = stripComments(read(WRITER));
    expect(code.match(/JSON\.stringify\(/g)).toHaveLength(1);
    expect(code.replace(/\s+/g, " ")).toContain(
      "body: JSON.stringify({ is_visible: args.state.isVisible, availability: args.state.availability, })",
    );
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "PUT"']));
    expect(code).not.toMatch(/DELETE|\bpayload\b|Object\.assign|as any|as unknown as|\.\.\.args/);
    // No price, stock, content or address of a listing is named in it.
    for (const forbidden of [
      "price",
      "inventory",
      "description",
      "name:",
      "images",
      "categories",
      "custom_url",
      "custom_fields",
      "/variants/",
    ]) {
      expect(code, forbidden).not.toContain(forbidden);
    }
  });

  it("only the archive service names the writer; only the actions name the service", () => {
    // Product Studio may show a listing it has published to (docs/27 §5.5.2):
    // it can ask only for "visible and available", never to hide. Its own
    // guards are in product-studio/make-visible.test.ts.
    const STUDIO_SHOW = "src/server/services/product-studio/make-visible.ts";
    expect(naming(/writeBigCommerceListingState|buildListingStateRequestPayload/)).toEqual(
      [WRITER, SERVICE, STUDIO_SHOW].sort(),
    );
    expect(naming(/listing-visibility-write/)).toEqual([SERVICE, STUDIO_SHOW].sort());
    expect(naming(/archiveSupplierListingsBatch\b|restoreSupplierListingsBatch\b/)).toEqual(
      [SERVICE, ACTIONS].sort(),
    );
    expect(naming(/supplier-listing-archive\/archive["'`]/)).toEqual([ACTIONS]);
    // The page's forms reach the service only through the actions.
    expect(stripComments(read(FORMS))).not.toMatch(/@\/server\//);
  });

  it("no background function, script or schedule can hide a listing", () => {
    for (const file of source) {
      if (!/^src\/server\/inngest\/|^scripts\/|^src\/worker\.ts$|^src\/instrumentation/.test(file))
        continue;
      expect(stripComments(read(file)), file).not.toMatch(
        /supplier-listing-archive|SupplierListings?Batch|listing-visibility-write/,
      );
    }
  });

  it("the page, the read module, the approval and the rules have no route to a store", () => {
    for (const file of [READ_ONLY, APPROVAL, RULES, PAGE]) {
      const code = stripComments(read(file));
      expect(code, file).not.toMatch(/integrations\/bigcommerce|fetch\(|\/archive["'`]/);
    }
    // The service asks before every write, and writes its row before the request.
    const service = stripComments(read(SERVICE));
    // In hiding and in putting back: once at the top of every line, to keep
    // the lease, and once more just before the request.
    expect(service.match(/await stillAllowed\(/g)).toHaveLength(4);
    expect(service.match(/writeBigCommerceListingState\(/g)).toHaveLength(2);
    expect(service).not.toMatch(/\.delete\(|deleteMany|regular-price-write|price-writeback/);
    expect(service.indexOf("supplierListingArchiveLog.create")).toBeLessThan(
      service.indexOf("writeBigCommerceListingState({"),
    );
  });

  it("each action checks the permission and the hiding ones need a ticked box", () => {
    const actions = stripComments(read(ACTIONS));
    expect(actions.match(/export async function \w+Action/g)).toHaveLength(3);
    expect(
      actions.match(/requirePermission\(PERMISSIONS\.PRICING_WRITEBACK_BIGCOMMERCE\)/g),
    ).toHaveLength(3);
    expect(actions.match(/formData\.get\("confirm"\) !== "on"/g)).toHaveLength(2);
  });

  it("the switch is off by default, in the kill-switch set, and probed by health", () => {
    expect(read("src/server/services/feature-flags/kill-switch.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_LISTING_ARCHIVE",
    );
    expect(read("src/app/api/health/route.ts")).toContain(
      "FEATURE_FLAGS.PRICING_SUPPLIER_LISTING_ARCHIVE",
    );
    // Nothing in the repository turns it on: no seed, script or migration names the key.
    const key = '"pricing.supplier_listing_archive"';
    const mentions = [...walk("src"), ...walk("scripts"), ...walk("prisma")].filter((file) =>
      read(file).includes(key),
    );
    expect(mentions.filter((file) => !/\.test\.tsx?$/.test(file))).toEqual([
      "src/lib/feature-flags.ts",
    ]);
  });
});
