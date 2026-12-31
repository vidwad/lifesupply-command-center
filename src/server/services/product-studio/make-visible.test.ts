/**
 * Making a published Studio listing visible (docs/27 §5.5.2).
 *
 * It shows a product to shoppers, so these tests hold it to that one thing:
 * it can only ask for "visible and available", only for the listing the
 * project published to, only by a person who may publish, and only after the
 * store has been read.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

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

const db = vi.hoisted(() => ({
  flagsOff: [] as string[],
  project: null as Record<string, unknown> | null,
  product: null as Record<string, unknown> | null,
  audits: [] as Record<string, unknown>[],
  events: [] as string[],
  credentialsOk: true,
  created: true,
  createdAsked: [] as unknown[],
}));

vi.mock("@/server/audit", () => ({
  writeAudit: vi.fn(async (input: Row) => {
    db.audits.push(input);
    db.events.push(`audit ${String(input.action)}`);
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
vi.mock("@/server/db/client", () => ({
  prisma: {
    productStudioProject: { findUnique: vi.fn(async () => db.project) },
    product: { findUnique: vi.fn(async () => db.product) },
    supplierProductCreateLog: {
      findFirst: vi.fn(async (args: { where: unknown }) => {
        db.createdAsked.push(args.where);
        return db.created ? { id: "log1" } : null;
      }),
    },
  },
}));
vi.mock("./index", () => ({
  ProductStudioInputError: class ProductStudioInputError extends Error {},
}));

const PUBLISH = "products.approve_bigcommerce_update";

const project = (overrides: Row = {}): Row => ({
  id: "proj1",
  title: "Folding Walker",
  confirmedTitle: null,
  descriptionPublishedAt: new Date(),
  assets: [],
  product: {
    id: "p1",
    name: "Folding Walker",
    sku: "FW-1",
    storeId: "store1",
    sourceSystem: "bigcommerce",
    sourceId: "501",
    deletedAt: null,
    store: { name: "Test Store" },
  },
  ...overrides,
});

type Listing = { sku: string; is_visible: boolean; availability: string };
const hidden = (sku = "FW-1"): Listing => ({ sku, is_visible: false, availability: "disabled" });

/** A store that keeps its state: an answered write changes the listing. */
function store(listing: Listing | number, onWrite?: () => Response | "silent"): Call[] {
  return installFetch((url, init) => {
    db.events.push(`${init?.method} ${url.split("/v3")[1]}`);
    if (init?.method === "PUT") {
      const body = JSON.parse(String(init.body)) as { is_visible: boolean; availability: string };
      const outcome = onWrite?.();
      if (outcome instanceof Response) return outcome;
      if (typeof listing === "object") Object.assign(listing, body);
      return jsonResponse({ data: outcome === "silent" ? { id: 501 } : { id: 501, ...body } });
    }
    return typeof listing !== "object"
      ? jsonResponse({}, listing)
      : jsonResponse({ data: { id: 501, name: "Folding Walker", price: 10, ...listing } });
  });
}
const puts = (calls: Call[]) => calls.filter((call) => call.init?.method === "PUT");

const run = async (overrides: Row = {}) => {
  const { makeStudioListingVisible } = await import("./make-visible");
  return makeStudioListingVisible({
    actorUserId: "user1",
    actorPermissions: [PUBLISH],
    projectId: "proj1",
    ...overrides,
  });
};

beforeEach(() => {
  db.flagsOff = [];
  db.project = project();
  db.audits = [];
  db.events = [];
  db.credentialsOk = true;
  db.created = true;
  db.createdAsked = [];
});

describe("making a published listing visible", () => {
  it("reads the listing, records what it asks, and sends visible and available, nothing else", async () => {
    const listing = hidden();
    const calls = store(listing);
    const result = await run();
    expect(result.status).toBe("made_visible");
    expect(result.message).toMatch(/now visible on Test Store/);
    expect(listing).toMatchObject({ is_visible: true, availability: "available" });
    expect(puts(calls)).toHaveLength(1);
    expect(puts(calls)[0]!.url).toBe(
      "https://api.bigcommerce.com/stores/abc123/v3/catalog/products/501",
    );
    expect(JSON.parse(String(puts(calls)[0]!.init?.body))).toEqual({
      is_visible: true,
      availability: "available",
    });
    // The read, then the record of what is asked, then the request.
    expect(db.events).toEqual([
      "GET /catalog/products/501",
      "audit product_studio.listing_make_visible_requested",
      "PUT /catalog/products/501",
      "audit product_studio.listing_made_visible",
    ]);
    expect(db.audits[0]).toMatchObject({
      beforeData: { isVisible: false, availability: "disabled" },
      afterData: { sourceProductId: "501", asked: { is_visible: true, availability: "available" } },
    });
  });

  it("is only for a listing created here from a supplier's sheet, never one set to pre-order or another product", async () => {
    // A listing a person hid in the store: no record of creation here.
    db.created = false;
    let calls = store(hidden());
    await expect(run()).rejects.toThrow(/not created here from a supplier's sheet/);
    // Its own error class, so an unattended run passes over such a listing
    // rather than stopping the product (2026-12-31).
    const { NotSupplierCreatedListingError } = await import("./make-visible");
    await expect(run()).rejects.toBeInstanceOf(NotSupplierCreatedListingError);
    expect(calls).toHaveLength(0);
    db.created = true;
    await run();
    // Asked for this store and this store product, and a created one.
    expect(db.createdAsked.at(-1)).toEqual({
      storeId: "store1",
      bigcommerceProductId: "501",
      status: "sent",
    });
    for (const preorder of [
      { sku: "FW-1", is_visible: false, availability: "preorder" },
      { sku: "FW-1", is_visible: true, availability: "preorder" },
    ]) {
      calls = store(preorder);
      await expect(run()).rejects.toThrow(/set to pre-order/);
      expect(puts(calls)).toHaveLength(0);
    }
    // The store's listing is another product by name, under the same SKU.
    calls = installFetch(() =>
      jsonResponse({ data: { id: 501, name: "Nitrile Exam Gloves Large", ...hidden() } }),
    );
    await expect(run()).rejects.toThrow(/does not look like this project's product/);
    expect(puts(calls)).toHaveLength(0);
    // The researched name counts as well as the typed title.
    db.project = project({ title: "walker project", confirmedTitle: "Folding Walker Deluxe" });
    expect((await (store(hidden()), run())).status).toBe("made_visible");
    // A product with no SKU on record is still checked by name.
    db.project = project({ product: { ...(project().product as Row), sku: null } });
    expect((await (store(hidden("ANY")), run())).status).toBe("made_visible");
    db.audits = [];
    calls = installFetch(() =>
      jsonResponse({ data: { id: 501, name: "Nitrile Exam Gloves Large", ...hidden("ANY") } }),
    );
    await expect(run()).rejects.toThrow(/does not look like/);
    expect(db.audits).toHaveLength(0);
  });

  it("shows a listing that is hidden only, or not purchasable only, and leaves one already shown", async () => {
    for (const partly of [
      { sku: "FW-1", is_visible: true, availability: "disabled" },
      { sku: "FW-1", is_visible: false, availability: "available" },
    ]) {
      const calls = store(partly);
      expect((await run()).status).toBe("made_visible");
      expect(puts(calls)).toHaveLength(1);
    }
    db.audits = [];
    const calls = store({ sku: "FW-1", is_visible: true, availability: "available" });
    expect(await run()).toMatchObject({ status: "already_visible" });
    expect(puts(calls)).toHaveLength(0);
    expect(db.audits).toHaveLength(0);
  });

  it("is refused without the permission, the switches, something published, or a store listing", async () => {
    const calls = store(hidden());
    await expect(run({ actorPermissions: ["products.view"] })).rejects.toThrow(/permission/);
    for (const flag of [
      "product_studio.enabled",
      "product_studio.publish",
      "external.writebacks",
    ]) {
      db.flagsOff = [flag];
      await expect(run()).rejects.toThrow(/switched off/);
    }
    db.flagsOff = [];
    db.project = project({ descriptionPublishedAt: null, assets: [] });
    await expect(run()).rejects.toThrow(/Nothing from this project has been published/);
    // One published image is enough.
    db.project = project({ descriptionPublishedAt: null, assets: [{ id: "a1" }] });
    expect((await run()).status).toBe("made_visible");
    const writes = puts(calls).length;
    db.project = project({ product: null });
    await expect(run()).rejects.toThrow(/not linked to a catalogue product/);
    db.project = project({ product: { ...(project().product as Row), deletedAt: new Date() } });
    await expect(run()).rejects.toThrow(/no longer listed/);
    db.project = project({ product: { ...(project().product as Row), sourceSystem: "seed" } });
    await expect(run()).rejects.toThrow(/not mapped to a BigCommerce product/);
    db.project = null;
    await expect(run()).rejects.toThrow(/Project not found/);
    db.project = project();
    db.credentialsOk = false;
    await expect(run()).rejects.toThrow(/no working BigCommerce connection/);
    expect(puts(calls)).toHaveLength(writes);
  });

  it("writes nothing when the store cannot be read, has another product there, or has none", async () => {
    let calls = store(hidden("SOMETHING-ELSE"));
    await expect(run()).rejects.toThrow(/has the SKU "SOMETHING-ELSE", not "FW-1"/);
    expect(puts(calls)).toHaveLength(0);
    calls = store(404);
    await expect(run()).rejects.toThrow(/no longer has this listing/);
    calls = store(500);
    await expect(run()).rejects.toThrow(/could not be read/);
    expect(puts(calls)).toHaveLength(0);
    // The store answers for another product id.
    calls = installFetch(() => jsonResponse({ data: { id: 777, ...hidden() } }));
    await expect(run()).rejects.toThrow(/could not be read/);
    expect(puts(calls)).toHaveLength(0);
    expect(db.audits).toHaveLength(0);
  });

  it("says so when the store refuses, or answers without confirming", async () => {
    let calls = store(hidden(), () => jsonResponse({ title: "no" }, 422));
    await expect(run()).rejects.toThrow(/did not make the listing visible \(422\)/);
    expect(puts(calls)).toHaveLength(1);
    expect(db.audits.at(-1)).toMatchObject({
      action: "product_studio.listing_make_visible_failed",
    });
    calls = store(hidden(), () => "silent");
    await expect(run()).rejects.toThrow(/without confirming/);
    expect(db.audits.at(-1)).toMatchObject({
      action: "product_studio.listing_make_visible_failed",
    });
  });

  it("tells the page how the listing stood at the last sync", async () => {
    const { getListingVisibility } = await import("./visibility-read");
    const row = (overrides: Row): Row => ({
      deletedAt: null,
      storeId: "store1",
      sourceSystem: "bigcommerce",
      sourceId: "501",
      ...overrides,
    });
    db.product = row({ status: "draft" });
    expect(await getListingVisibility("p1")).toEqual({ hidden: true, state: "hidden" });
    db.product = row({ status: "inactive" });
    expect(await getListingVisibility("p1")).toEqual({ hidden: true, state: "not purchasable" });
    db.product = row({ status: "active" });
    expect(await getListingVisibility("p1")).toEqual({ hidden: false, state: "visible" });
    db.product = row({ status: "draft", deletedAt: new Date() });
    expect(await getListingVisibility("p1")).toBeNull();
    // Not offered for a listing this platform did not create, or not a store's.
    db.created = false;
    db.product = row({ status: "draft" });
    expect(await getListingVisibility("p1")).toBeNull();
    db.created = true;
    db.product = row({ status: "draft", sourceSystem: "seed" });
    expect(await getListingVisibility("p1")).toBeNull();
    db.product = null;
    expect(await getListingVisibility("p1")).toBeNull();
  });
});

describe("the make-visible path stays narrow", () => {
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

  const SERVICE = "src/server/services/product-studio/make-visible.ts";
  const ACTION = "src/app/(dashboard)/products/studio/visibility-actions.ts";
  const READ_ONLY = "src/server/services/product-studio/visibility-read.ts";

  it("can only ask for visible and available, once, after reading the store", () => {
    const service = stripComments(read(SERVICE));
    expect(service).toContain(
      'const SHOWN = { isVisible: true, availability: "available" } as const;',
    );
    expect(service.match(/writeBigCommerceListingState\(/g)).toHaveLength(1);
    expect(service).toContain("state: SHOWN,");
    // No other state is ever built here: it cannot hide a listing.
    expect(service).not.toMatch(/isVisible:\s*false|"disabled"\s*[,}]|ARCHIVED_STATE/);
    const order = [
      "args.actorPermissions.includes(PUBLISH_PERMISSION)",
      "await flagsBlockingPublish()",
      "await createdFromSupplierSheet(target.storeId, target.sourceProductId)",
      "await readLiveProduct(",
      "!sameSku(live.sku, target.sku)",
      "listingMatchesProject(live.name, name)",
      'live.availability === "preorder"',
      '"product_studio.listing_make_visible_requested"',
      "await writeBigCommerceListingState(",
    ].map((text) => service.indexOf(text));
    expect(order.every((index) => index > 0)).toBe(true);
    expect([...order].sort((a, b) => a - b)).toEqual(order);
    expect(service).not.toMatch(
      /catalog-publish|regular-price-write|price-writeback|product-create-write|product-category-write|product-draft-delete|\.update\(|\.create\(|\.delete\(/,
    );
  });

  it("only its action and the run's visibility step name the service; no other worker, script or schedule can reach it", () => {
    // Owner decision, 2026-12-31: an unattended run whose creator ticked "Make
    // new products visible" calls it through autopilot-visibility.ts.
    const RUN_STEP = "src/server/services/product-studio/autopilot-visibility.ts";
    expect(naming(/makeStudioListingVisible\b/)).toEqual([ACTION, RUN_STEP, SERVICE].sort());
    expect(naming(/product-studio\/make-visible["'`]/)).toEqual([ACTION]);
    expect(naming(/from "\.\/make-visible"/)).toEqual([RUN_STEP]);
    for (const file of source) {
      if (!/^src\/server\/inngest\/|^scripts\/|^src\/worker\.ts$|^src\/instrumentation/.test(file))
        continue;
      expect(stripComments(read(file)), file).not.toMatch(/make-visible|makeStudioListingVisible/);
    }
    const action = stripComments(read(ACTION));
    expect(action.match(/export async function \w+Action/g)).toHaveLength(1);
    expect(action).toContain("requirePermission(PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE)");
    expect(action.indexOf('formData.get("confirm") !== "on"')).toBeGreaterThan(0);
    expect(action.indexOf('formData.get("confirm") !== "on"')).toBeLessThan(
      action.indexOf("await makeStudioListingVisible("),
    );
    const readOnly = stripComments(read(READ_ONLY));
    expect(readOnly).not.toMatch(/integrations\/bigcommerce|fetch\(/);
    expect(readOnly).not.toMatch(/prisma\s*\.\s*\w+\s*\.\s*(?:update|create|delete|upsert)/);
  });
});
