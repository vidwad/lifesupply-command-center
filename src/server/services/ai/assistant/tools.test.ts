/**
 * The assistant's read-only promise, pinned (2026-11-04).
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/db/client", () => ({ prisma: {} }));
const fxRate = vi.hoisted(() => ({
  mode: "rate" as "rate" | "none" | "fail",
}));
vi.mock("@/server/services/fx/rate-read", () => ({
  getLatestUsdCadRate: async () => {
    if (fxRate.mode === "fail") throw new Error("database unavailable");
    return fxRate.mode === "none"
      ? null
      : { rate: 1.4434, rateDate: "2026-12-31", source: "Bank of Canada" };
  },
}));
vi.mock("@/server/services/ai", () => ({ filterDashboardForAi: () => ({}) }));
vi.mock("@/server/services/dashboard", () => ({ getDashboardData: async () => ({}) }));
vi.mock("@/server/services/exceptions", () => ({ listExceptions: async () => [] }));
vi.mock("@/server/services/orders", () => ({
  listOrders: async () => [],
  countOrders: async () => 0,
  getOrderById: async (id: string) =>
    id === "o-test"
      ? {
          id: "o-test",
          orderNumber: "1001",
          grandTotal: 120,
          estimatedGrossProfit: 30,
          estimatedGrossMargin: 0.25,
          metadata: { bcRaw: { id: 1001 } },
          items: [
            {
              id: "i1",
              productName: "Cane",
              unitPrice: 60,
              unitCost: 40,
              estimatedGrossProfit: 20,
              estimatedGrossMargin: 0.33,
              supplierCost: 38,
              metadata: { bcRaw: { cost_price_inc_tax: "40.0000" } },
              supplierProduct: { id: "sp1", supplierSku: "S-1", cost: 38 },
            },
          ],
        }
      : null,
}));
vi.mock("@/server/services/pricing", () => ({ listPricingCompetitors: async () => [] }));
vi.mock("@/server/services/data-quality/scorecard", () => ({
  getDataQualityScorecard: async () => ({ stores: [] }),
}));
vi.mock("@/server/services/marketing/cohorts", () => ({
  getStoreLifecycleCohorts: async () => ({ cohorts: [], worklist: { entries: [] } }),
}));
vi.mock("@/server/services/product-studio/candidate-queue", () => ({
  getCandidateQueue: async () => ({ top20: [], rest: [] }),
}));
vi.mock("@/server/services/reports/commercial-pack", () => ({
  getCommercialPack: async (args: { month: string }) =>
    args.month === "2026-10"
      ? {
          generatedAt: "2026-12-10T03:40:00.000Z",
          period: { month: "2026-10" },
          stores: [],
          consolidated: { currency: "mixed" },
          decisions: [],
        }
      : null,
}));
vi.mock("@/server/services/sales-intelligence", () => ({
  getSalesOverview: async () => ({}),
  getProductSalesStats: async () => [
    {
      productId: "p1",
      name: "Product one",
      sku: "SKU1",
      storeName: "Store",
      unitsSold: 3,
      revenue: 300,
      grossProfit: 90,
      grossMarginPct: 30,
      velocity: 1,
      marginOpportunity: 12,
      costCoverage: 1,
    },
  ],
}));
vi.mock("@/server/integrations/bigcommerce/store-credentials", () => ({
  BC_BASE: "https://api.bigcommerce.com",
  resolveStoreCredentials: async () => ({ ok: false, reason: "none" }),
}));

import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";

import { ASSISTANT_TOOLS, canQueryDatabase, runAssistantTool, toolsForPermissions } from "./tools";
import { buildBcQuery, isAllowedBcPath } from "./bigcommerce-read";
import { flattenContent, readWebsiteSection } from "./website";

const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

const sources = readdirSync(__dirname)
  .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
  .map((f) => ({ name: f, code: stripComments(readFileSync(join(__dirname, f), "utf8")) }));

describe("every tool is gated and unique", () => {
  it("has a name, a description, a JSON schema and at least one permission", () => {
    const names = new Set<string>();
    for (const tool of ASSISTANT_TOOLS) {
      expect(tool.name).toMatch(/^[a-z_]+$/);
      expect(tool.description.length).toBeGreaterThan(20);
      expect(tool.parameters).toMatchObject({ type: "object" });
      expect(tool.permissions.length).toBeGreaterThan(0);
      expect(names.has(tool.name), tool.name).toBe(false);
      names.add(tool.name);
    }
  });

  it("offers the SQL tools to an account with every AI data context, and to no one else", () => {
    const owner = [
      PERMISSIONS.AI_USE,
      PERMISSIONS.AI_USE_FINANCIAL_CONTEXT,
      PERMISSIONS.AI_USE_CUSTOMER_CONTEXT,
      PERMISSIONS.AI_USE_INVESTOR_CONTEXT,
      PERMISSIONS.PRICING_VIEW,
    ];
    expect(canQueryDatabase(owner.slice(0, 3))).toBe(false);
    // Without pricing.view the database, which holds every cost, is closed (2026-12-29).
    expect(canQueryDatabase(owner.slice(0, 4))).toBe(false);
    expect(canQueryDatabase(owner)).toBe(true);
    expect(toolsForPermissions(owner).map((t) => t.name)).toContain("database_query");
    const analyst = [PERMISSIONS.AI_USE, PERMISSIONS.ORDERS_VIEW];
    expect(canQueryDatabase(analyst)).toBe(false);
    const offered = toolsForPermissions(analyst).map((t) => t.name);
    expect(offered).not.toContain("database_query");
    expect(offered).not.toContain("database_schema");
    expect(offered).not.toContain("search_customers");
    expect(offered).toContain("search_orders");
  });

  it("refuses a call from a person who may not use the tool, before running it", async () => {
    const result = await runAssistantTool(
      "database_query",
      { sql: "SELECT 1" },
      {
        userId: "u",
        permissions: [PERMISSIONS.AI_USE],
        now: new Date(),
      },
    );
    expect(result).toEqual({ ok: false, error: 'The person asking may not use "database_query".' });
    expect(
      await runAssistantTool("no_such_tool", {}, { userId: "u", permissions: [], now: new Date() }),
    ).toEqual({
      ok: false,
      error: 'Unknown tool "no_such_tool".',
    });
  });
});

describe("the assistant never writes", () => {
  const all = sources.map((f) => f.code).join("\n");

  it("makes no Prisma mutation except the answer's and the voice session's own rows", () => {
    // The answer keeps its AiOutput; a voice session keeps its AiOutput and
    // overwrites its own ledger row with the seconds reported (2026-11-06).
    // Nothing else in the directory writes.
    const pattern =
      /prisma\.[a-zA-Z]+\.(createMany|create|updateMany|update|upsert|deleteMany|delete)\b/g;
    for (const file of sources) {
      const writes = file.code.match(pattern) ?? [];
      if (file.name === "answer.ts") expect(writes).toEqual(["prisma.aiOutput.create"]);
      else if (file.name === "voice.ts")
        expect([...new Set(writes)].sort()).toEqual([
          "prisma.aiOutput.create",
          "prisma.aiOutput.update",
          "prisma.aiUsageEvent.update",
        ]);
      else expect(writes, file.name).toEqual([]);
    }
  });

  it("uses raw SQL only inside the read-only transaction, and only its two SET lines execute", () => {
    const executes = all.match(/\$executeRawUnsafe\(([^)]*)\)/g) ?? [];
    expect(executes).toEqual([
      '$executeRawUnsafe("SET TRANSACTION READ ONLY")',
      '$executeRawUnsafe("SET LOCAL statement_timeout = 10000")',
    ]);
    expect(all).not.toContain("$executeRaw`");
    expect(all.match(/\$queryRawUnsafe/g)?.length).toBe(1);
    expect(all).toContain("guardReadOnlySql(");
  });

  it("reaches no feature flag setter, credential helper or write-back service", () => {
    for (const forbidden of [
      "setFeatureFlag",
      "MASTER_ENCRYPTION_KEY",
      "price-writeback",
      "catalog-publish",
      "mailchimp",
      "quickbooks",
    ]) {
      expect(all, forbidden).not.toContain(forbidden);
    }
    // Only the voice session reads a credential: the OpenAI key, once, to
    // open the session on the server; the key never reaches the browser.
    for (const file of sources) {
      const reads = file.code.match(/resolveCredential\([^)]*\)/g) ?? [];
      if (file.name === "voice.ts")
        expect(reads).toEqual(['resolveCredential("openai", "apiKey")']);
      else expect(reads, file.name).toEqual([]);
    }
    expect(sources.find((f) => f.name === "voice.ts")?.code).toContain(
      "requireFeature(FEATURE_FLAGS.AI_LIVE_VOICE)",
    );
  });
});

describe("the BigCommerce window is GET-only and allowlisted", () => {
  it("allows the read paths and nothing else", () => {
    for (const path of [
      "/v2/orders",
      "/v2/orders/123",
      "/v2/orders/123/products",
      "/v3/catalog/products",
      "/v3/customers",
      "/v2/store",
    ]) {
      expect(isAllowedBcPath(path), path).toBe(true);
    }
    for (const path of [
      "/v2/orders/123/status",
      "/v3/catalog/products/1/custom-fields",
      "/v3/pricelists/1/records",
      "/v2/orders/../store",
      "/v3/carts",
      "v2/orders",
      "/v2/orders?x=1",
    ]) {
      expect(isAllowedBcPath(path), path).toBe(false);
    }
  });

  it("caps the page size and drops odd keys", () => {
    expect(buildBcQuery({ limit: 500, page: 2, status_id: 2, "bad key": "x" })).toBe(
      "limit=50&page=2&status_id=2",
    );
    expect(buildBcQuery(undefined)).toBe("limit=50");
    expect(buildBcQuery({ limit: 10 })).toBe("limit=10");
  });

  it("only ever issues GET", () => {
    const code = sources.find((f) => f.name === "bigcommerce-read.ts")?.code ?? "";
    expect(code).toContain('method: "GET"');
    expect(code).not.toMatch(/method: "(POST|PUT|PATCH|DELETE)"/);
  });
});

describe("the website window reads the published copy", () => {
  it("flattens string leaves and skips asset references", () => {
    expect(
      flattenContent({
        hero: { title: "Hi", image: "/images/x.png", href: "https://x" },
        list: ["a", ""],
      }),
    ).toEqual(["hero.title: Hi", "list[0]: a"]);
  });

  it("reads a real section and refuses an unknown one", async () => {
    const about = await readWebsiteSection("about");
    expect(about.ok).toBe(true);
    if (about.ok) expect(about.text).toContain("hero.title");
    const unknown = await readWebsiteSection("secret");
    expect(unknown.ok).toBe(false);
  });
});

describe("the 90-day program's read-only commercial tools (AI-01a)", () => {
  const byName = (name: string) => ASSISTANT_TOOLS.find((t) => t.name === name)!;
  const ctx = { userId: "u", permissions: [], now: new Date("2026-12-10T05:00:00Z") };

  it("carry the page's permission plus the AI context they belong to", () => {
    expect(byName("commercial_pack").permissions).toEqual([
      PERMISSIONS.AI_USE_FINANCIAL_CONTEXT,
      PERMISSIONS.REPORTS_VIEW,
    ]);
    expect(byName("data_quality_scorecard").permissions).toEqual([
      PERMISSIONS.AI_USE,
      PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS,
    ]);
    expect(byName("lifecycle_cohorts").permissions).toEqual([
      PERMISSIONS.AI_USE_CUSTOMER_CONTEXT,
      PERMISSIONS.MARKETING_VIEW,
    ]);
    expect(byName("listing_candidate_queue").permissions).toEqual([
      PERMISSIONS.AI_USE,
      PERMISSIONS.PRODUCTS_UPDATE,
    ]);
    for (const name of [
      "commercial_pack",
      "data_quality_scorecard",
      "lifecycle_cohorts",
      "listing_candidate_queue",
    ]) {
      expect(byName(name).requiresDatabaseAccess).toBeUndefined();
      expect(byName(name).description).toMatch(/read-only|never|nothing here|say so/i);
    }
  });

  it("refuse a malformed month, a missing store id, and clamp the queue limit", async () => {
    expect(await byName("commercial_pack").run({ month: "Oct 2026" }, ctx)).toEqual({
      error: "month must be YYYY-MM.",
    });
    expect(await byName("commercial_pack").run({ month: "2027-05" }, ctx)).toMatchObject({
      error: /No pack for 2027-05/,
    });
    const pack = (await byName("commercial_pack").run(
      { month: "2026-10", storeId: "s/1" },
      ctx,
    )) as {
      source: { page: string; computedAt: string };
    };
    expect(pack.source).toMatchObject({
      page: "/reports/commercial?month=2026-10&store=s%2F1",
      computedAt: "2026-12-10T03:40:00.000Z",
    });
    expect(await byName("lifecycle_cohorts").run({}, ctx)).toEqual({
      error: "storeId is required.",
    });
    const trimmed = (await byName("lifecycle_cohorts").run({ storeId: "s" }, ctx)) as {
      worklist: { entries: unknown[] };
      note: string;
    };
    expect(trimmed.worklist.entries).toEqual([]);
    expect(trimmed.note).toMatch(/not an audience/);
    const queue = (await byName("listing_candidate_queue").run(
      { storeId: "s", limit: 999 },
      ctx,
    )) as { rest: unknown[]; restTotal: number; formula: string };
    expect(queue.rest).toEqual([]);
    expect(queue.restTotal).toBe(0);
    expect(queue.formula).toMatch(/10 per gap/);
  });

  it("carry a source the answer can cite: the page path and the computed time", async () => {
    const trimmed = (await byName("lifecycle_cohorts").run({ storeId: "s" }, ctx)) as {
      source: { page: string; cache: string };
    };
    expect(trimmed.source).toMatchObject({
      page: "/marketing/cohorts?store=s",
      cache: "30 minutes",
    });
    const queue = (await byName("listing_candidate_queue").run({ storeId: "s" }, ctx)) as {
      source: { page: string };
    };
    expect(queue.source.page).toBe("/products/studio/queue?store=s");
    const scorecard = (await byName("data_quality_scorecard").run({}, ctx)) as {
      source: { page: string };
    };
    expect(scorecard.source.page).toBe("/admin/data-quality");
    const prompt = readFileSync(join(__dirname, "prompt.ts"), "utf8");
    expect(prompt).toContain("cite its page path and computed time");
    expect(prompt).toContain("never give 0 or an estimate for it");
  });
});

describe("top_products and pricing.view (2026-12-29)", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.name === "top_products")!;
  const now = new Date("2026-12-29T05:00:00Z");

  it("leaves out cost and margin without pricing.view", async () => {
    const result = (await tool.run(
      {},
      { userId: "u", permissions: [PERMISSIONS.PRODUCTS_VIEW], now },
    )) as {
      products: Record<string, unknown>[];
      costHidden?: string;
    };
    expect(result.products).toHaveLength(1);
    expect(result.products[0]).toMatchObject({
      revenue: 300,
      unitsSold: 3,
      grossProfit: null,
      grossMarginPct: null,
      marginOpportunity: null,
      costCoverage: null,
    });
    expect(result.costHidden).toMatch(/pricing\.view/);
  });

  it("keeps cost and margin with pricing.view", async () => {
    const result = (await tool.run(
      {},
      { userId: "u", permissions: [PERMISSIONS.PRODUCTS_VIEW, PERMISSIONS.PRICING_VIEW], now },
    )) as { products: Record<string, unknown>[]; costHidden?: string };
    expect(result.products[0]).toMatchObject({ grossProfit: 90, grossMarginPct: 30 });
    expect(result.costHidden).toBeUndefined();
  });
});

describe("search_orders and pricing.view (2026-12-29)", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.name === "search_orders")!;
  const now = new Date("2026-12-29T05:00:00Z");

  it("says cost is left out without pricing.view, and not with it", async () => {
    const without = (await tool.run(
      {},
      { userId: "u", permissions: [PERMISSIONS.ORDERS_VIEW], now },
    )) as {
      costHidden?: string;
    };
    expect(without.costHidden).toMatch(/pricing\.view/);
    const withPricing = (await tool.run(
      {},
      { userId: "u", permissions: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.PRICING_VIEW], now },
    )) as { costHidden?: string };
    expect(withPricing.costHidden).toBeUndefined();
  });
});

describe("order_detail and pricing.view (2026-12-29)", () => {
  const tool = ASSISTANT_TOOLS.find((t) => t.name === "order_detail")!;
  const now = new Date("2026-12-29T05:00:00Z");

  it("returns no cost anywhere, raw store payloads included, without pricing.view", async () => {
    const result = await tool.run(
      { id: "o-test" },
      { userId: "u", permissions: [PERMISSIONS.ORDERS_VIEW], now },
    );
    const text = JSON.stringify(result);
    expect(text).not.toMatch(/cost_price/);
    expect(text).not.toMatch(
      /"(unitCost|supplierCost|cost|estimatedGrossProfit|estimatedGrossMargin)":\s*"?\d/,
    );
    expect(text).toContain('"unitPrice":60');
    expect((result as { costHidden?: string }).costHidden).toMatch(/pricing\.view/);
  });

  it("returns the order as it is with pricing.view", async () => {
    const result = (await tool.run(
      { id: "o-test" },
      { userId: "u", permissions: [PERMISSIONS.ORDERS_VIEW, PERMISSIONS.PRICING_VIEW], now },
    )) as { items: { unitCost: number }[]; costHidden?: string };
    expect(result.items[0]!.unitCost).toBe(40);
    expect(result.costHidden).toBeUndefined();
  });
});

describe("competitor prices in US dollars (2026-12-31)", () => {
  const ctx = { userId: "u", permissions: [] as string[], now: new Date() };
  it("carry their CAD equivalent and the rate, and CAD prices are left as they are", async () => {
    const observation = (currency: string, price: number) => ({
      competitorUrl: "https://example.com/p",
      observedRegularPrice: price,
      observedSalePrice: null,
      observedEffectivePrice: price,
      currency,
      availability: "in_stock",
      checkedAt: new Date("2027-01-01T10:00:00Z"),
      competitor: { name: "Seller" },
      pricingRunItem: { floorPrice: 70, createdAt: new Date("2027-01-01T09:00:00Z") },
    });
    (prisma as unknown as Record<string, unknown>).competitorPriceObservation = {
      findMany: async () => [observation("USD", 100), observation("CAD", 140)],
    };
    const tool = ASSISTANT_TOOLS.find((t) => t.name === "competitor_prices")!;
    const result = (await tool.run({ productId: "p1" }, ctx)) as {
      storeCurrency: string;
      conversion: string;
      observations: Array<{ currency: string; inCad?: { effective: number; sale: null } }>;
    };
    expect(result.storeCurrency).toBe("CAD");
    expect(result.conversion).toContain("1 USD = 1.4434 CAD (Bank of Canada");
    expect(result.observations[0]!.inCad).toEqual({
      regular: 144.34,
      sale: null,
      effective: 144.34,
    });
    expect(result.observations[1]!.inCad).toBeUndefined();
    expect(tool.description).toMatch(/inCad/);

    fxRate.mode = "none";
    const none = (await tool.run({ productId: "p1" }, ctx)) as typeof result;
    expect(none.conversion).toMatch(/not converted: no USD\/CAD rate is on record/);
    expect(none.observations[0]!.inCad).toBeUndefined();

    fxRate.mode = "fail";
    const failed = (await tool.run({ productId: "p1" }, ctx)) as typeof result;
    expect(failed.conversion).toMatch(/could not be read just now/);
    expect(failed.observations[0]!.inCad).toBeUndefined();
    fxRate.mode = "rate";
  });

  it("is refused without pricing.view", async () => {
    expect(await runAssistantTool("competitor_prices", { productId: "p1" }, ctx)).toEqual({
      ok: false,
      error: 'The person asking may not use "competitor_prices".',
    });
  });
});
