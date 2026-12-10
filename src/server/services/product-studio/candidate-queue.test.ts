/**
 * CAT-01a candidate queue: the pure ranking over fixtures, the shape of the
 * one SQL statement, and the source canary that the service and its page
 * import no publish, generation, OpenAI or BigCommerce write module and hold
 * no button, form or server action. A ranked row on screen is not a project
 * and not a publish; CAT-GO decides both.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  buildCandidateQueue,
  CANDIDATE_GAP_LABELS,
  CANDIDATE_GAPS,
  COHORT_SIZE,
  DEMAND_POOL_LIMIT,
  demandPoints,
  demandSql,
  demandWindowStart,
  DESCRIPTION_MIN_CHARS,
  detectGaps,
  isApprovedNotPublished,
  isPublishedToStore,
  isStalled,
  MIN_IMAGES,
  pickProject,
  QUEUE_LIMIT,
  rankDemand,
  scoreCandidate,
  STALLED_REVIEW_DAYS,
  type DemandRow,
  type ProjectRow,
} from "./candidate-queue";

const NOW = new Date("2026-12-09T12:00:00.000Z");
const DAY_MS = 24 * 60 * 60 * 1000;

function product(overrides: Partial<DemandRow> & { productId: string }): DemandRow {
  return {
    name: `Product ${overrides.productId}`,
    sku: `SKU-${overrides.productId}`,
    imageCount: 4,
    descriptionLength: 800,
    deletedAt: null,
    lineSalesExTax12m: 0,
    units12m: 0,
    ...overrides,
  };
}

function project(overrides: Partial<ProjectRow> & { productId: string }): ProjectRow {
  return {
    id: `proj-${overrides.productId}-${overrides.status ?? "draft"}`,
    status: "draft",
    updatedAt: NOW,
    descriptionPublishedAt: null,
    succeededPublishes: 0,
    ...overrides,
  };
}

describe("the demand window", () => {
  it("starts twelve months before today, at the UTC start of the day", () => {
    expect(demandWindowStart(NOW).toISOString()).toBe("2025-12-09T00:00:00.000Z");
  });
});

describe("demand ranking", () => {
  it("ranks by line sales, then units, with competition ties", () => {
    const ranks = rankDemand([
      product({ productId: "a", lineSalesExTax12m: 100, units12m: 1 }),
      product({ productId: "b", lineSalesExTax12m: 300, units12m: 3 }),
      product({ productId: "c", lineSalesExTax12m: 100, units12m: 1 }),
      product({ productId: "d", lineSalesExTax12m: 100, units12m: 2 }),
      product({ productId: "e", lineSalesExTax12m: 0, units12m: 0 }),
    ]);
    expect(ranks.get("b")).toBe(1);
    expect(ranks.get("d")).toBe(2);
    expect(ranks.get("a")).toBe(3);
    expect(ranks.get("c")).toBe(3);
    expect(ranks.get("e")).toBe(5);
  });

  it("gives 100 points to rank 1 and none to a product without sales", () => {
    expect(demandPoints(1, 10, 500)).toBe(100);
    expect(demandPoints(10, 10, 5)).toBe(10);
    expect(demandPoints(1, 10, 0)).toBe(0);
    expect(demandPoints(1, 0, 500)).toBe(0);
  });

  it("scores demand points plus ten per gap", () => {
    expect(scoreCandidate({ demandRank: 1, poolSize: 10, lineSalesExTax12m: 500, gaps: 2 })).toBe(
      120,
    );
    expect(scoreCandidate({ demandRank: 6, poolSize: 10, lineSalesExTax12m: 50, gaps: 3 })).toBe(
      80,
    );
    // Demand decides among equal gaps; a top-decile product with two gaps
    // outranks a mid-ranked product with three.
    expect(
      scoreCandidate({ demandRank: 1, poolSize: 10, lineSalesExTax12m: 500, gaps: 2 }),
    ).toBeGreaterThan(
      scoreCandidate({ demandRank: 6, poolSize: 10, lineSalesExTax12m: 50, gaps: 3 }),
    );
  });
});

describe("the gaps", () => {
  it("names every gap exactly once and labels each", () => {
    expect(new Set(CANDIDATE_GAPS).size).toBe(CANDIDATE_GAPS.length);
    for (const gap of CANDIDATE_GAPS) expect(CANDIDATE_GAP_LABELS[gap]).toBeTruthy();
  });

  it("flags few images and a short description at the thresholds", () => {
    expect(detectGaps({ imageCount: MIN_IMAGES - 1, descriptionLength: 1000 }, [], NOW)).toContain(
      "few_images",
    );
    expect(detectGaps({ imageCount: MIN_IMAGES, descriptionLength: 1000 }, [], NOW)).not.toContain(
      "few_images",
    );
    expect(
      detectGaps({ imageCount: 4, descriptionLength: DESCRIPTION_MIN_CHARS - 1 }, [], NOW),
    ).toContain("short_description");
    expect(
      detectGaps({ imageCount: 4, descriptionLength: DESCRIPTION_MIN_CHARS }, [], NOW),
    ).not.toContain("short_description");
  });

  it("treats no project, or only archived projects, as no Studio project", () => {
    expect(detectGaps({ imageCount: 4, descriptionLength: 1000 }, [], NOW)).toEqual([
      "no_studio_project",
    ]);
    expect(
      detectGaps(
        { imageCount: 4, descriptionLength: 1000 },
        [project({ productId: "a", status: "archived" })],
        NOW,
      ),
    ).toEqual(["no_studio_project"]);
  });

  it("calls a failed project, or needs_review for fourteen days, stalled", () => {
    expect(isStalled(project({ productId: "a", status: "failed" }), NOW)).toBe(true);
    const fresh = project({
      productId: "a",
      status: "needs_review",
      updatedAt: new Date(NOW.getTime() - (STALLED_REVIEW_DAYS - 1) * DAY_MS),
    });
    const old = project({
      productId: "a",
      status: "needs_review",
      updatedAt: new Date(NOW.getTime() - STALLED_REVIEW_DAYS * DAY_MS),
    });
    expect(isStalled(fresh, NOW)).toBe(false);
    expect(isStalled(old, NOW)).toBe(true);
    expect(isStalled(project({ productId: "a", status: "approved" }), NOW)).toBe(false);
    expect(isStalled(project({ productId: "a", status: "generating" }), NOW)).toBe(false);
    expect(detectGaps({ imageCount: 4, descriptionLength: 1000 }, [old], NOW)).toEqual([
      "studio_stalled",
    ]);
  });

  it("reads the latest non-archived project, falling back to an archived one for display", () => {
    const older = project({ productId: "a", status: "failed", updatedAt: new Date(0) });
    const newer = project({ productId: "a", status: "needs_review", updatedAt: NOW });
    const archived = project({
      productId: "a",
      status: "archived",
      updatedAt: new Date(NOW.getTime() + DAY_MS),
    });
    expect(pickProject([older, newer, archived])?.id).toBe(newer.id);
    expect(pickProject([archived])?.id).toBe(archived.id);
    expect(pickProject([])).toBeNull();
  });

  it("counts a project as published to store only on store evidence, never on an approval alone", () => {
    const approvedOnly = project({ productId: "a", status: "approved" });
    expect(isPublishedToStore(approvedOnly)).toBe(false);
    expect(isApprovedNotPublished(approvedOnly)).toBe(true);
    const descriptionWritten = project({
      productId: "a",
      status: "needs_review",
      descriptionPublishedAt: NOW,
    });
    expect(isPublishedToStore(descriptionWritten)).toBe(true);
    expect(isApprovedNotPublished(descriptionWritten)).toBe(false);
    const imagePublished = project({
      productId: "a",
      status: "needs_review",
      succeededPublishes: 1,
    });
    expect(isPublishedToStore(imagePublished)).toBe(true);
    const approvedAndPublished = project({
      productId: "a",
      status: "approved",
      succeededPublishes: 1,
    });
    expect(isPublishedToStore(approvedAndPublished)).toBe(true);
    expect(isApprovedNotPublished(approvedAndPublished)).toBe(false);
    const plain = project({ productId: "a", status: "needs_review" });
    expect(isPublishedToStore(plain)).toBe(false);
    expect(isApprovedNotPublished(plain)).toBe(false);
  });
});

describe("the queue", () => {
  const since = demandWindowStart(NOW);

  it("excludes retired products, drops complete ones, counts the already published and splits the cohort", () => {
    const demand: DemandRow[] = [
      // Best seller, complete: published project, enough images and text.
      product({ productId: "done", lineSalesExTax12m: 900, units12m: 9 }),
      // Second, published but one image: still a candidate for the image gap.
      product({ productId: "pub-thin", lineSalesExTax12m: 800, units12m: 8, imageCount: 1 }),
      // Retired: must never appear even though the query returned it.
      product({ productId: "gone", lineSalesExTax12m: 700, units12m: 7, deletedAt: NOW }),
      // Untreated: no project.
      product({ productId: "untreated", lineSalesExTax12m: 600, units12m: 6 }),
      // Stalled review.
      product({ productId: "stalled", lineSalesExTax12m: 500, units12m: 5 }),
      // No sales at all, every gap.
      product({ productId: "cold", imageCount: 0, descriptionLength: 10 }),
    ];
    const projects: ProjectRow[] = [
      project({ productId: "done", status: "approved" }),
      project({ productId: "pub-thin", status: "needs_review", succeededPublishes: 2 }),
      project({
        productId: "stalled",
        status: "needs_review",
        updatedAt: new Date(NOW.getTime() - 30 * DAY_MS),
      }),
    ];
    const queue = buildCandidateQueue({
      storeId: "store-1",
      computedAt: NOW,
      demandWindowStart: since,
      demand,
      projects,
    });

    expect(queue.storeId).toBe("store-1");
    expect(queue.computedAt).toBe(NOW.toISOString());
    expect(queue.demandWindowStart).toBe(since.toISOString());
    expect(queue.poolSize).toBe(5);
    // pub-thin has succeeded publishes; done is approved with no store evidence.
    expect(queue.publishedToStore).toBe(1);
    expect(queue.approvedNotPublished).toBe(1);
    expect(queue.complete).toBe(1);
    expect(queue.total).toBe(4);
    expect(queue.rest).toEqual([]);
    const ids = queue.top20.map((row) => row.productId);
    expect(ids).not.toContain("gone");
    expect(ids).not.toContain("done");
    // The complete product "done" still holds demand rank 1 of the pool of 5.
    // pub-thin: rank 2 → 80 + 10 = 90. untreated: rank 3 → 60 + 10 = 70.
    // stalled: rank 4 → 40 + 10 = 50. cold: no sales → 0 + 30 = 30.
    expect(ids).toEqual(["pub-thin", "untreated", "stalled", "cold"]);
    expect(queue.top20.map((row) => row.score)).toEqual([90, 70, 50, 30]);
    expect(queue.top20[0]).toMatchObject({
      gaps: ["few_images"],
      studioStatus: "needs_review",
      studioProjectId: "proj-pub-thin-needs_review",
      demandRank: 2,
      storeId: "store-1",
    });
    expect(queue.top20[1]).toMatchObject({
      gaps: ["no_studio_project"],
      studioStatus: null,
      studioProjectId: null,
    });
    expect(queue.top20[2]).toMatchObject({ gaps: ["studio_stalled"] });
    expect(queue.top20[3]).toMatchObject({
      gaps: ["few_images", "short_description", "no_studio_project"],
      lineSalesExTax12m: 0,
      units12m: 0,
    });
  });

  it("breaks score ties by line sales, then units, then id", () => {
    const demand = [
      product({ productId: "b", lineSalesExTax12m: 100, units12m: 1, imageCount: 0 }),
      product({ productId: "a", lineSalesExTax12m: 100, units12m: 1, imageCount: 0 }),
      product({ productId: "c", lineSalesExTax12m: 100, units12m: 2, imageCount: 0 }),
    ];
    const queue = buildCandidateQueue({
      storeId: "s",
      computedAt: NOW,
      demandWindowStart: since,
      demand,
      projects: [],
    });
    // c leads on units (rank 1); a and b share rank 2 and the same score; id decides.
    expect(queue.top20.map((row) => row.productId)).toEqual(["c", "a", "b"]);
    expect(queue.top20[1]!.score).toBe(queue.top20[2]!.score);
    expect(queue.top20[1]!.demandRank).toBe(2);
    expect(queue.top20[2]!.demandRank).toBe(2);
  });

  it("cuts to the queue limit and puts the first twenty in the cohort", () => {
    const demand = Array.from({ length: QUEUE_LIMIT + 50 }, (_, i) =>
      product({
        productId: `p${String(i).padStart(4, "0")}`,
        lineSalesExTax12m: 10_000 - i,
        units12m: 1,
        imageCount: 0,
      }),
    );
    const queue = buildCandidateQueue({
      storeId: "s",
      computedAt: NOW,
      demandWindowStart: since,
      demand,
      projects: [],
    });
    expect(queue.total).toBe(QUEUE_LIMIT + 50);
    expect(queue.top20).toHaveLength(COHORT_SIZE);
    expect(queue.rest).toHaveLength(QUEUE_LIMIT - COHORT_SIZE);
    expect(queue.top20[0]!.productId).toBe("p0000");
    expect(queue.rest[0]!.productId).toBe(`p${String(COHORT_SIZE).padStart(4, "0")}`);
  });

  it("is empty, not broken, for a store without demand", () => {
    const queue = buildCandidateQueue({
      storeId: "s",
      computedAt: NOW,
      demandWindowStart: since,
      demand: [],
      projects: [],
    });
    expect(queue).toMatchObject({
      total: 0,
      top20: [],
      rest: [],
      publishedToStore: 0,
      approvedNotPublished: 0,
      complete: 0,
      poolSize: 0,
    });
  });
});

describe("the SQL", () => {
  const flat = (sql: string) => sql.replace(/\s+/g, " ").trim();

  it("is one statement bounded by store and order date, under the sale rule, seed rows out, fenced, live products only, capped", () => {
    const since = demandWindowStart(NOW);
    const query = demandSql("store-1", since);
    const text = flat(query.text);
    expect(text).toContain(`WHERE o."storeId" = $1 AND o."orderDate" >= $2`);
    expect(text).toContain(`o.status NOT IN ('cancelled', 'refunded')`);
    expect(text).toContain(`o."paymentStatus" NOT IN ('failed', 'refunded')`);
    expect(text).toContain(`COALESCE(o."sourceSystem", '') <> 'seed'`);
    expect(text).toContain(`AND i."productId" IS NOT NULL OFFSET 0 ) x`);
    expect(text).toContain(`JOIN products p ON p.id = x.pid WHERE p."deletedAt" IS NULL`);
    expect(text).toContain(`GROUP BY p.id ORDER BY 7 DESC, 8 DESC, p.id LIMIT $3`);
    expect(text).toContain(`i."lineSubtotal" AS sub`);
    expect(text).not.toContain("lineTotal");
    expect(text).not.toContain("AT TIME ZONE");
    expect(query.values).toEqual(["store-1", since, DEMAND_POOL_LIMIT]);
  });
});

describe("CAT-01a read-only canary", () => {
  const ROOT = join(__dirname, "../../..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

  const PAGE_DIR = "app/(dashboard)/products/studio/queue";
  const FILES = [`${PAGE_DIR}/page.tsx`, "server/services/product-studio/candidate-queue.ts"];

  it.each(FILES)("%s imports no publish, generation, OpenAI, BigCommerce or job module", (file) => {
    const code = stripComments(read(file));
    expect(code).not.toMatch(
      /product-studio\/(publish|publish-eligibility|autopilot[a-z-]*|generation-chain|openai|jobs|bulk|index)["']/,
    );
    expect(code).not.toMatch(/@\/server\/integrations\//);
    expect(code).not.toMatch(/@\/server\/inngest/);
    expect(code).not.toMatch(/getOpenAiClient|openai|bigcommerce/i);
    expect(code).not.toMatch(/\bfetch\(/);
    expect(code).not.toMatch(
      /prisma\.\w+\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\b/,
    );
    expect(code).not.toMatch(/\$executeRaw|\$queryRawUnsafe|\$transaction/);
    expect(code).not.toMatch(/writeAudit|requireFeature|FEATURE_FLAGS/);
  });

  it("the page holds no button, form or server action and only links", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    expect(page).not.toMatch(
      /"use server"|"use client"|<form|<button|<Button|action=|formAction|revalidatePath|redirect\(/,
    );
    expect(page).toContain('from "@/server/services/product-studio/candidate-queue"');
    expect(page).not.toContain('from "@/server/services/product-studio"');
  });

  it("the page directory holds only the page", () => {
    expect(readdirSync(join(ROOT, PAGE_DIR)).sort()).toEqual(["page.tsx"]);
  });

  it("the page is behind the Product Studio list's permissions and says what it is", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    const prose = page.replace(/\s+/g, " ");
    expect(page).toContain("await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);");
    expect(page).toContain("await requirePermission(PERMISSIONS.AI_USE);");
    expect(page).toContain('data-testid="queue-stamp"');
    expect(page).toContain('data-testid="queue-definitions"');
    expect(prose).toContain("refreshed every 30 minutes");
    expect(prose).toContain(
      "Read-only; no project is created and nothing is published from this page",
    );
    expect(prose).toMatch(
      /Demand = line sales ex tax over the last \{DEMAND_WINDOW_MONTHS\} months under the sale rule/,
    );
    expect(prose).toContain("Indicative {COHORT_SIZE}-SKU cohort");
    // An internal approval is never shown as a live listing (docs/45 §5.8).
    expect(prose).toContain("published to store");
    expect(prose).toContain("approved, not yet published");
    expect(prose).not.toMatch(/already published/i);
    expect(prose).not.toMatch(/down to 0 for the last/);
    expect(prose).toContain("No further candidates");
    // Rows link to the product and project pages that exist; nothing else.
    expect(page).toContain("href={`/products/${row.productId}`}");
    expect(page).toContain("href={`/products/studio/${row.studioProjectId}`}");
  });

  it("the service reads in sequence and shares per store, stale while revalidating, unwarmed", () => {
    const service = read("server/services/product-studio/candidate-queue.ts");
    expect(service).not.toContain("Promise.all");
    expect(service).toContain("createKeyedTtlCache<CandidateQueue>(CANDIDATE_QUEUE_TTL_MS");
    expect(service).toContain("staleWhileRevalidate: true");
    expect(service).not.toMatch(/export (async )?function warm/);
    expect(read("instrumentation.ts")).not.toContain("candidate-queue");
  });

  it("the Product Studio list links to the queue exactly once", () => {
    const list = read("app/(dashboard)/products/studio/page.tsx");
    expect(list.match(/href="\/products\/studio\/queue"/g)).toHaveLength(1);
  });
});
