/**
 * Product Studio's searches use the competitor list (owner decisions,
 * 2026-12-31): listed sites first, the open web only when they fall short,
 * results from outside the list labelled.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

import type * as OpenAiModule from "./openai";

const RESEARCH = {
  identifiedProduct: {
    brand: "Nikon",
    model: "AF-S NIKKOR 70-200mm f/2.8G ED VR II",
    canonicalTitle: "Nikon AF-S NIKKOR 70-200mm f/2.8G ED VR II Lens",
    modelIdentifiers: ["2185", "HB-48"],
    conditionNotes: ["normal visible handling wear"],
    productMode: "used" as const,
    depictableSpec: [],
    confidence: 0.98,
  },
  optimizedListing: {
    title: "Nikon AF-S NIKKOR 70-200mm f/2.8G ED VR II Lens",
    shortDescription: "Used F-mount professional telephoto zoom with original box, case, and hood.",
    longDescription:
      "The AF-S NIKKOR 70-200mm f/2.8G ED VR II is a constant-aperture telephoto zoom for Nikon F-mount bodies. It uses ED glass and Nano Crystal Coat, and carries second-generation Vibration Reduction. The supplied hood is the HB-48. Filter thread is 77mm. The tripod collar is removable.",
    keyDetails: ["F-mount", "VR II"],
  },
  benchmarkListing: {
    sellerName: "Example Camera",
    url: "https://example.com/product",
    heroImageUrl: "https://example.com/product.jpg",
    whyStrongDescription: "Clear exact-model identification and condition disclosure.",
    whyStrongHero: "Complete product, neutral background, and readable controls.",
  },
  market: {
    currency: "CAD",
    low: 700,
    high: 1100,
    median: 900,
    basis: "Current used asking prices for the exact VR II generation.",
    observations: [
      {
        sellerName: "Example Camera",
        url: "https://example.com/product",
        price: 899,
        currency: "CAD",
        condition: "Used",
        includedAccessories: "Hood, case",
        notes: "Recently observed active listing.",
      },
    ],
  },
  sources: [
    {
      sellerName: "Example Camera",
      pageTitle: "Exact product",
      url: "https://example.com/product",
      heroImageUrl: "https://example.com/product.jpg",
      sourceType: "used_specialist" as const,
      notes: "Exact generation and condition-specific listing.",
    },
  ],
  compositions: [1, 2, 3, 4].map((slot) => ({
    slot,
    name: `Composition ${slot}`,
    purpose: "Hero image establishing the complete product",
    sourceSeller: "Example Camera",
    sourceUrl: "https://example.com/product",
    referenceImageUrl: "https://example.com/product.jpg",
    whyEffective: "Clear product assessment.",
    layout: "Centered complete product",
    background: "Warm white",
    lighting: "Large diffused key",
    cameraAngle: "Three-quarter",
    productOrientation: "Upright, mount facing down",
    productPlacement: "Centered with negative space",
    shadowTreatment: "Soft grounded contact shadow",
    cropAndNegativeSpace: "Complete product with 12% margin on every side",
    depthOfField: "Deep — entire barrel in focus",
    props: [],
    accessoriesExclude: ["tripod collar"],
    conditionMustShow: ["barrel wear near the zoom ring"],
    negativeConstraints: ["Do not change the lens generation"],
  })),
  methodology: "Retail prevalence and condition-assessment proxy, not private conversion data.",
  warnings: [],
};

const db = vi.hoisted(() => ({
  sites: [] as {
    id: string;
    name: string;
    siteType: string;
    baseUrl: string;
    enabled?: boolean;
    useForComparisons?: boolean;
    useForPhotos?: boolean;
  }[],
  calls: [] as { allowedDomains?: readonly string[]; listedSites?: readonly unknown[] }[],
  listedResult: null as
    | null
    | "few_sources"
    | "two_sites"
    | "one_site_three_pages"
    | "nothing"
    | "nothing_with_call"
    | "good"
    | "budget"
    | "rate_limited",
  aiOutputs: [] as { sourceReferences: { searchScope?: string; usedForResearch?: boolean } }[],
  projectUpdate: null as null | { researchSummary?: { searchScope?: string }; warnings?: string[] },
}));

vi.mock("@/server/db/client", () => {
  const tx = {
    productStudioResearchSource: { deleteMany: async () => ({}), createMany: async () => ({}) },
    productStudioPriceObservation: { deleteMany: async () => ({}), createMany: async () => ({}) },
    productStudioComposition: { deleteMany: async () => ({}), createMany: async () => ({}) },
    productStudioProject: {
      update: async ({ data }: { data: typeof db.projectUpdate }) => {
        db.projectUpdate = data;
      },
    },
    aiOutput: {
      // As Prisma does: a JSON column refuses a plain null.
      create: async ({
        data,
      }: {
        data: (typeof db.aiOutputs)[number] & { structuredOutput?: unknown };
      }) => {
        if (data.structuredOutput === null) throw new Error("structuredOutput must not be null");
        db.aiOutputs.push(data);
      },
    },
  };
  return {
    prisma: {
      productStudioProject: {
        update: async () => ({
          id: "p",
          title: "ZOLL SurePower charger",
          shortDescription: "Single bay charger",
          assets: [
            { id: "s1", fileName: "a.jpg", contentType: "image/jpeg", data: Buffer.from([1]) },
          ],
        }),
      },
      productStudioImageCandidate: { findMany: async () => [] },
      // An unused listed attempt is logged at once, outside the transaction.
      aiOutput: tx.aiOutput,
      pricingCompetitor: {
        // Applies the list's switches, as the query asks.
        findMany: async ({
          where,
        }: {
          where: { enabled?: boolean; useForComparisons?: boolean; useForPhotos?: boolean };
        }) =>
          db.sites.filter(
            (site) =>
              (where.enabled == null || (site.enabled ?? true) === where.enabled) &&
              (where.useForComparisons == null ||
                (site.useForComparisons ?? true) === where.useForComparisons) &&
              (where.useForPhotos == null || (site.useForPhotos ?? true) === where.useForPhotos),
          ),
      },
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("./openai", async (original) => {
  const real = await original<typeof OpenAiModule>();
  const result = (sources: number) => ({
    // n sources, made from the fixture's first one.
    result: {
      ...RESEARCH,
      sources: Array.from({ length: sources }, (_, i) => ({
        ...RESEARCH.sources[0]!,
        // A different website each: the threshold counts sites, not pages.
        url: "https://site" + String(i) + ".test/product",
      })),
    },
    droppedSourceDomains: [],
    prompt: "p",
    rawOutput: "{}",
    modelName: "m",
    usage: { inputTokens: 1, outputTokens: 1 },
    verifiedSourceUrls: ["https://example.com/product"],
  });
  return {
    ...real,
    researchProduct: vi.fn(
      async (args: { allowedDomains?: readonly string[]; listedSites?: readonly unknown[] }) => {
        db.calls.push({ allowedDomains: args.allowedDomains, listedSites: args.listedSites });
        if (args.allowedDomains?.length) {
          if (db.listedResult === "nothing") throw new real.UnverifiableResearchError("nothing");
          // A spend limit (no status) and a rate limit must not fall back.
          if (db.listedResult === "budget") throw new Error("AI daily budget reached");
          if (db.listedResult === "rate_limited") {
            throw Object.assign(new Error("rate limited"), { status: 429 });
          }
          if (db.listedResult === "two_sites") return result(2);
          if (db.listedResult === "nothing_with_call") {
            throw new real.UnverifiableResearchError("no checkable sources", {
              prompt: "listed prompt",
              rawOutput: "{}",
              modelName: "m",
              usage: { inputTokens: 1, outputTokens: 1 },
              evidenceUrls: [],
            });
          }
          if (db.listedResult === "one_site_three_pages") {
            const three = result(3);
            three.result.sources = three.result.sources.map((source, i) => ({
              ...source,
              url: "https://zoll.com/page" + String(i),
            }));
            return three;
          }
          return result(db.listedResult === "few_sources" ? 1 : 3);
        }
        return result(3);
      },
    ),
  };
});

import { isNothingFound, UnverifiableResearchError, webSearchTool } from "./openai";
import { chooseSellerImage } from "./competitor-images";
import { runProductStudioResearch } from "./jobs";
import {
  allowedDomainsOf,
  listedSiteFor,
  MAX_ALLOWED_DOMAINS,
  orderListedSites,
} from "./listed-sites";
import { listedSitesBlock } from "./prompts";

beforeEach(() => {
  db.sites = [];
  db.calls = [];
  db.listedResult = "good";
  db.aiOutputs = [];
  db.projectUpdate = null;
});

describe("the list, as searches read it", () => {
  it("orders manufacturers first, one entry per site", () => {
    const sites = orderListedSites([
      { id: "1", name: "Shop", siteType: "competitor_retailer", baseUrl: "https://shop.test" },
      { id: "2", name: "Zoll", siteType: "manufacturer", baseUrl: "https://www.zoll.com/products" },
      { id: "3", name: "Dup", siteType: "distributor", baseUrl: "https://zoll.com" },
      { id: "4", name: "Bad", siteType: "marketplace", baseUrl: "not a url" },
    ]);
    expect(sites.map((s) => s.host)).toEqual(["zoll.com", "shop.test"]);
  });

  it("matches a page on a listed site or its subdomains, not a lookalike", () => {
    const sites = orderListedSites([
      { id: "2", name: "Zoll", siteType: "manufacturer", baseUrl: "https://zoll.com" },
    ]);
    expect(listedSiteFor("https://shop.zoll.com/p/1", sites)?.name).toBe("Zoll");
    expect(listedSiteFor("https://notzoll.com/p", sites)).toBeNull();
    expect(listedSiteFor(null, sites)).toBeNull();
  });

  it("limits a restricted search to at most MAX_ALLOWED_DOMAINS domains", () => {
    const many = Array.from({ length: MAX_ALLOWED_DOMAINS + 5 }, (_, i) => ({
      id: String(i),
      name: "S" + String(i).padStart(3, "0"),
      siteType: "competitor_retailer",
      host: "s" + String(i) + ".test",
    }));
    expect(allowedDomainsOf(many)).toHaveLength(MAX_ALLOWED_DOMAINS);
  });

  it("the web-search tool is limited to the listed domains only when given them", () => {
    expect(webSearchTool(["zoll.com"])).toEqual({
      type: "web_search",
      filters: { allowed_domains: ["zoll.com"] },
    });
    expect(webSearchTool([])).toEqual({ type: "web_search" });
    expect(webSearchTool()).toEqual({ type: "web_search" });
  });

  it("the prompt names the sites, and says when the search is limited to them", () => {
    const sites = [{ name: "Zoll", host: "zoll.com", siteType: "manufacturer" }];
    expect(listedSitesBlock(sites, true)).toContain("this search is limited to them");
    expect(listedSitesBlock(sites, false)).toContain("search these first");
    expect(listedSitesBlock([], true)).toBe("");
  });

  it("nothing found, or a refused request, sends the search to the open web", () => {
    expect(isNothingFound(new UnverifiableResearchError("x"))).toBe(true);
    expect(isNothingFound(Object.assign(new Error("bad request"), { status: 400 }))).toBe(true);
    expect(isNothingFound(Object.assign(new Error("rate"), { status: 429 }))).toBe(false);
    expect(isNothingFound(new Error("budget"))).toBe(false);
  });
});

describe("an unattended run's photo choice", () => {
  const candidate = (id: string, pageUrl: string, sourceType = "retailer") => ({
    id,
    sellerName: id,
    pageUrl,
    sourceType,
    imageKind: "packshot",
    matchConfidence: 0.9,
    width: 800,
    height: 800,
    contentHash: "h-" + id,
    fetchError: null,
  });
  it("takes a listed site's image before any other, even a manufacturer's off the list", () => {
    const sites = orderListedSites([
      { id: "1", name: "Shop", siteType: "competitor_retailer", baseUrl: "https://shop.test" },
    ]);
    const picks = [
      candidate("maker", "https://maker.test/p", "manufacturer"),
      candidate("shop", "https://shop.test/p"),
    ];
    expect(chooseSellerImage(picks, {}, sites)?.candidateId).toBe("shop");
    expect(chooseSellerImage(picks, {}, [])?.candidateId).toBe("maker");
  });
});

describe("research", () => {
  const zoll = { id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" };

  it("with no list, searches the open web once, as before", async () => {
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls).toEqual([{ allowedDomains: undefined, listedSites: [] }]);
    expect(db.projectUpdate?.researchSummary?.searchScope).toBe("open_web");
  });

  it("uses research limited to the listed sites when they give enough sources", async () => {
    db.sites = [zoll];
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(
      db.calls.map((c) => c.allowedDomains),
      JSON.stringify(db.projectUpdate?.warnings),
    ).toEqual([["zoll.com"]]);
    expect(db.projectUpdate?.researchSummary?.searchScope).toBe("listed");
    expect(db.aiOutputs).toHaveLength(1);
  });

  it("searches the open web as well when the listed sites give too little, and logs both", async () => {
    db.sites = [zoll];
    db.listedResult = "few_sources";
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls.map((c) => c.allowedDomains)).toEqual([["zoll.com"], undefined]);
    expect(db.projectUpdate?.researchSummary?.searchScope).toBe("open_web");
    expect(db.projectUpdate?.warnings?.join(" ")).toMatch(/open web was searched as well/);
    // The unused listed attempt is logged first, before the open web is searched.
    expect(db.aiOutputs.map((o) => o.sourceReferences.searchScope)).toEqual(["listed", "open_web"]);
    expect(db.aiOutputs[0]!.sourceReferences.usedForResearch).toBe(false);
  });

  it("and when the listed sites give nothing checkable", async () => {
    db.sites = [zoll];
    db.listedResult = "nothing";
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls).toHaveLength(2);
    expect(db.projectUpdate?.warnings?.join(" ")).toMatch(/gave nothing checkable/);
  });
});

describe("research: the edges", () => {
  const zoll = { id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" };

  it("two different websites are enough", async () => {
    db.sites = [zoll];
    db.listedResult = "two_sites";
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls).toHaveLength(1);
    expect(db.projectUpdate?.researchSummary?.searchScope).toBe("listed");
  });

  it("a spend limit or a rate limit on the listed search is a failure, not a reason to search again", async () => {
    db.sites = [zoll];
    for (const failure of ["budget", "rate_limited"] as const) {
      db.calls = [];
      db.listedResult = failure;
      await expect(
        runProductStudioResearch({ projectId: "p", actorUserId: "u" }),
      ).rejects.toThrow();
      expect(db.calls, failure).toHaveLength(1);
    }
  });

  it("our own stores are never on the list", () => {
    expect(
      orderListedSites([
        {
          id: "o",
          name: "Us",
          siteType: "competitor_retailer",
          baseUrl: "https://www.lifesupply.ca",
        },
        { id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" },
      ]).map((site) => site.host),
    ).toEqual(["zoll.com"]);
  });
});

describe("which sites research uses", () => {
  it("only enabled sites ticked for comparisons", async () => {
    db.sites = [
      {
        id: "a",
        name: "Off",
        siteType: "manufacturer",
        baseUrl: "https://off.test",
        enabled: false,
      },
      {
        id: "b",
        name: "Photos only",
        siteType: "manufacturer",
        baseUrl: "https://photos.test",
        useForComparisons: false,
      },
      { id: "c", name: "Compare", siteType: "distributor", baseUrl: "https://compare.test" },
    ];
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls[0]!.allowedDomains).toEqual(["compare.test"]);
  });
});

describe("research: a listed search that is refused but was made", () => {
  const zoll = { id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" };

  it("is logged (with an empty structured output) and the open web is still searched", async () => {
    db.sites = [zoll];
    db.listedResult = "nothing_with_call";
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls).toHaveLength(2);
    expect(db.aiOutputs[0]!.sourceReferences).toMatchObject({
      searchScope: "listed",
      usedForResearch: false,
    });
    expect(db.projectUpdate?.researchSummary?.searchScope).toBe("open_web");
  });

  it("three pages from one site are one site: the open web is searched as well", async () => {
    db.sites = [zoll];
    db.listedResult = "one_site_three_pages";
    await runProductStudioResearch({ projectId: "p", actorUserId: "u" });
    expect(db.calls).toHaveLength(2);
    expect(db.projectUpdate?.warnings?.join(" ")).toMatch(/from 1 site/);
  });
});
