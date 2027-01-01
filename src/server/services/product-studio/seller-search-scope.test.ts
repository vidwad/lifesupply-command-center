/**
 * The seller-image search looks at the listed sites first and the open web
 * only when they give no usable image (owner decisions, 2026-12-31).
 */
import { afterAll, beforeEach, describe, expect, it, vi } from "vitest";

import type * as OpenAiModule from "./openai";

const db = vi.hoisted(() => ({
  sites: [] as { id: string; name: string; siteType: string; baseUrl: string }[],
  calls: [] as (readonly string[] | undefined)[],
  listedThrows: false as boolean | "budget" | "rate_limited",
  /** When true, image hosts resolve publicly and fetches return a real JPEG. */
  network: false,
  aiOutputs: [] as { sourceReferences: { searchScope: string; usedForCandidates: boolean } }[],
  warnings: [] as string[],
}));

vi.mock("@/server/db/client", () => {
  const tx = {
    productStudioImageCandidate: { createMany: async () => ({}) },
    productStudioImageSearch: {
      update: async ({ data }: { data: { warnings?: string[] } }) => {
        db.warnings = data.warnings ?? [];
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
      productStudioImageSearch: {
        update: async () => ({
          id: "search1",
          project: {
            id: "p",
            title: "ZOLL SurePower charger",
            shortDescription: "Single bay charger",
            product: { name: "SurePower", sku: "ZOLL 8200-000100-06", brand: "ZOLL" },
          },
        }),
      },
      pricingCompetitor: { findMany: async () => db.sites },
      // Each search is logged as soon as it returns, outside the transaction.
      aiOutput: tx.aiOutput,
      $transaction: async (fn: (t: typeof tx) => Promise<unknown>) => fn(tx),
    },
  };
});
vi.mock("@/server/audit", () => ({ writeAudit: vi.fn() }));
vi.mock("@/server/inngest/client", () => ({ inngest: { send: vi.fn() } }));
vi.mock("@/server/services/feature-flags", () => ({ requireFeature: vi.fn() }));
// No network: every image fetch fails, so no pass yields a usable image.
vi.mock("node:dns/promises", () => ({
  lookup: async () => {
    if (!db.network) throw new Error("no network in tests");
    return [{ address: "93.184.216.34", family: 4 }];
  },
}));
vi.mock("./openai", async (original) => {
  const real = await original<typeof OpenAiModule>();
  return {
    ...real,
    searchSellerProductImages: vi.fn(async (args: { allowedDomains?: readonly string[] }) => {
      db.calls.push(args.allowedDomains);
      if (args.allowedDomains?.length && db.listedThrows === "budget") {
        throw new Error("AI daily budget reached");
      }
      if (args.allowedDomains?.length && db.listedThrows === "rate_limited") {
        throw Object.assign(new Error("rate limited"), { status: 429 });
      }
      if (args.allowedDomains?.length && db.listedThrows) {
        // The call was made and billed: it carries its record.
        throw new real.UnverifiableResearchError("nothing on the listed sites", {
          prompt: "listed prompt",
          rawOutput: "{}",
          modelName: "m",
          usage: { inputTokens: 1, outputTokens: 1 },
          evidenceUrls: [],
        });
      }
      const host = args.allowedDomains?.length ? "zoll.com" : "cmecorp.com";
      return {
        result: {
          productIdentified: "ZOLL SurePower",
          candidates: [
            {
              sellerName: host,
              pageTitle: null,
              pageUrl: `https://${host}/p`,
              imageUrl: `https://${host}/i.jpg`,
              sourceType: "retailer",
              imageKind: "packshot",
              whyMatch: "same part number",
              matchConfidence: 0.9,
            },
          ],
          warnings: [],
        },
        prompt: "p",
        rawOutput: "{}",
        modelName: "m",
        usage: { inputTokens: 1, outputTokens: 1 },
        evidenceUrls: [`https://${host}/p`],
      };
    }),
  };
});

import sharp from "sharp";

import { runCompetitorImageSearch } from "./competitor-images";

let jpeg: Buffer;
const realFetch = globalThis.fetch;

beforeEach(async () => {
  jpeg ??= await sharp({
    create: { width: 40, height: 40, channels: 3, background: "#ffffff" },
  })
    .jpeg()
    .toBuffer();
  globalThis.fetch = (async () =>
    new Response(new Uint8Array(jpeg), {
      status: 200,
      headers: { "content-type": "image/jpeg" },
    })) as typeof fetch;
  db.network = false;
  db.sites = [];
  db.calls = [];
  db.listedThrows = false;
  db.aiOutputs = [];
  db.warnings = [];
});

describe("the seller-image search", () => {
  it("with no list, searches the open web once, as before", async () => {
    await runCompetitorImageSearch({ searchId: "search1", actorUserId: "u" });
    expect(db.calls).toEqual([undefined]);
    expect(db.aiOutputs.map((o) => o.sourceReferences.searchScope)).toEqual(["open_web"]);
    expect(db.warnings.join(" ")).not.toMatch(/outside the list/);
  });

  it("searches the listed sites first, then the open web when they give no usable image, and says so", async () => {
    db.sites = [{ id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" }];
    await runCompetitorImageSearch({ searchId: "search1", actorUserId: "u" });
    expect(db.calls).toEqual([["zoll.com"], undefined]);
    expect(
      db.aiOutputs.map((o) => [
        o.sourceReferences.searchScope,
        o.sourceReferences.usedForCandidates,
      ]),
    ).toEqual([
      ["listed", false],
      ["open_web", true],
    ]);
    expect(db.warnings.join(" ")).toMatch(/sites outside the list/);
  });

  it("falls back the same way when the listed sites give nothing checkable", async () => {
    db.sites = [{ id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" }];
    db.listedThrows = true;
    await runCompetitorImageSearch({ searchId: "search1", actorUserId: "u" });
    expect(db.calls).toEqual([["zoll.com"], undefined]);
    expect(
      db.aiOutputs.map((o) => [
        o.sourceReferences.searchScope,
        o.sourceReferences.usedForCandidates,
      ]),
    ).toEqual([
      ["listed", false],
      ["open_web", true],
    ]);
    expect(db.warnings.join(" ")).toMatch(/gave nothing that could be checked/);
  });
});

describe("the seller-image search: the edges", () => {
  const zoll = { id: "z", name: "ZOLL", siteType: "manufacturer", baseUrl: "https://zoll.com" };

  it("a usable image from a listed site is enough: one search", async () => {
    db.network = true;
    db.sites = [zoll];
    await runCompetitorImageSearch({ searchId: "search1", actorUserId: "u" });
    expect(db.calls).toEqual([["zoll.com"]]);
    expect(
      db.aiOutputs.map((o) => [
        o.sourceReferences.searchScope,
        o.sourceReferences.usedForCandidates,
      ]),
    ).toEqual([["listed", true]]);
  });

  it("after a restart, the set-aside image does not count: the open web is searched", async () => {
    db.network = true;
    db.sites = [zoll];
    const hash = (await import("node:crypto")).createHash("sha256").update(jpeg).digest("hex");
    await runCompetitorImageSearch({
      searchId: "search1",
      actorUserId: "u",
      exclude: { hashes: new Set([hash]) },
    });
    expect(db.calls).toEqual([["zoll.com"], undefined]);
  });

  it("a spend limit or a rate limit is a failure, not a reason to search again", async () => {
    db.sites = [zoll];
    for (const failure of ["budget", "rate_limited"] as const) {
      db.calls = [];
      db.listedThrows = failure;
      await expect(
        runCompetitorImageSearch({ searchId: "search1", actorUserId: "u" }),
      ).rejects.toThrow();
      expect(db.calls, failure).toHaveLength(1);
    }
  });
});

afterAll(() => {
  globalThis.fetch = realFetch;
});
