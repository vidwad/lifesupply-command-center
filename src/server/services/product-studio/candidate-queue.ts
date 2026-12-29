/**
 * Product Studio candidate queue (CAT-01a, December 2026): which listed
 * products, per store, most deserve a listing uplift, ranked by demand and
 * by how much is missing from the listing. Read-only. Nothing here creates a
 * project, generates content, publishes, or calls BigCommerce or OpenAI; the
 * page that shows it only links to the product and project pages that exist.
 *
 * Demand is line sales ex tax (`order_items.lineSubtotal`, BigCommerce
 * `total_ex_tax`) and units over the last twelve months of order dates, from
 * orders that count as sales under the shared sale rule, seed rows excluded.
 * The cached product sales figures in `products/performance.ts` were
 * considered and not reused: they apply only the order-status half of the
 * sale rule, never the payment-status half, and keep seed rows, so one
 * bounded statement in the data-quality scorecard's style runs here instead.
 *
 * Quality gaps are named booleans a reader can act on: fewer than two store
 * images; a description under 300 characters of text (the products list has
 * no default threshold of its own, its filter is the reader's number);
 * no Product Studio project; a project stalled (`failed`, or `needs_review`
 * untouched for fourteen days). A product the store no longer lists
 * (`deletedAt` set, docs/27 §5.5.1) is never a candidate. A product with no
 * gap is complete and leaves the queue.
 *
 * Score, in one sentence: score = demandPoints + 10 × gaps, where
 * demandPoints = 100 × (1 − (demandRank − 1) / poolSize) for the products
 * ranked by twelve-month line sales (ties share a rank; no sales is 0
 * points) and gaps is the number of quality gaps, so demand decides among
 * products with the same gaps and each gap is worth a tenth of the demand
 * range. Ties on score fall to line sales, then units, then product id.
 *
 * Performance (docs/44): the one order query is bounded by `orderDate` and
 * `storeId`, narrows the lines in a fenced subquery before the join, and is
 * capped at the demand pool; the project read follows it, never alongside;
 * the result is held per store for thirty minutes, served stale while the
 * next load runs, and not warmed at start.
 */
import { Prisma, type ProductStudioProjectStatus } from "@prisma/client";

import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import {
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
} from "@/server/services/orders/sale-rule";

export const CANDIDATE_QUEUE_TTL_MS = 30 * 60 * 1000;
/** Stores held at once; there are three. */
export const CANDIDATE_QUEUE_CACHE_ENTRIES = 8;
/** Months of order dates that count as demand. */
export const DEMAND_WINDOW_MONTHS = 12;
/** Products ranked by demand per store before scoring; the rest are not candidates. */
export const DEMAND_POOL_LIMIT = 1000;
/** Rows kept per store after scoring. */
export const QUEUE_LIMIT = 200;
/** The indicative pilot cohort (docs/45 §5.8). */
export const COHORT_SIZE = 20;
/** A listing with fewer store images than this has the `few_images` gap. */
export const MIN_IMAGES = 2;
/** A description with fewer characters of text than this has the `short_description` gap. */
export const DESCRIPTION_MIN_CHARS = 300;
/** A `needs_review` project untouched this long is stalled. */
export const STALLED_REVIEW_DAYS = 14;
/** Each gap is worth this many points beside the 0–100 demand points. */
export const GAP_POINTS = 10;

export const CANDIDATE_GAPS = [
  "few_images",
  "short_description",
  "no_studio_project",
  "studio_stalled",
] as const;
export type CandidateGap = (typeof CANDIDATE_GAPS)[number];

export const CANDIDATE_GAP_LABELS: Record<CandidateGap, string> = {
  few_images: `fewer than ${MIN_IMAGES} images`,
  short_description: `description under ${DESCRIPTION_MIN_CHARS} characters`,
  no_studio_project: "no Studio project",
  studio_stalled: "Studio project stalled",
};

export type CandidateRow = {
  productId: string;
  name: string;
  sku: string | null;
  storeId: string;
  lineSalesExTax12m: number;
  units12m: number;
  gaps: CandidateGap[];
  /** The status of the product's latest Studio project, or null when it has none. */
  studioStatus: string | null;
  /** The project `studioStatus` describes, for the link; null when there is none. */
  studioProjectId: string | null;
  /** 1 for the store's best seller in the window; ties share a rank. */
  demandRank: number;
  score: number;
};

export type CandidateQueue = {
  storeId: string;
  computedAt: string;
  demandWindowStart: string;
  /** Products with at least one gap, before the cut to QUEUE_LIMIT. */
  total: number;
  /** The indicative 20-SKU cohort: the highest scores. */
  top20: CandidateRow[];
  /** The rest of the queue, up to QUEUE_LIMIT rows in all. */
  rest: CandidateRow[];
  /**
   * Products in the demand pool whose Studio work reached the store: a
   * project with `descriptionPublishedAt` set or a succeeded publish log.
   */
  publishedToStore: number;
  /**
   * Products in the demand pool whose latest word is an internal approval
   * only: a project in `approved` with no publish evidence. Never counted
   * as published (docs/45 §5.8: an approval must not imply a live listing).
   */
  approvedNotPublished: number;
  /** Products in the demand pool with no gap at all (published or not). */
  complete: number;
  /** Products the demand pool holds; the pool is capped at DEMAND_POOL_LIMIT. */
  poolSize: number;
};

// -----------------------------------------------------------------------------
// The query
// -----------------------------------------------------------------------------

/** One product's demand in the window, with the listing facts the gaps read. */
export type DemandRow = {
  productId: string;
  name: string;
  sku: string | null;
  imageCount: number;
  descriptionLength: number;
  deletedAt: Date | null;
  lineSalesExTax12m: number;
  units12m: number;
};

/** What the gaps need to know about a product's Studio projects. */
export type ProjectRow = {
  id: string;
  productId: string | null;
  status: ProductStudioProjectStatus;
  updatedAt: Date;
  descriptionPublishedAt: Date | null;
  /** Publish log rows that succeeded, any kind. */
  succeededPublishes: number;
};

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

/** The sale rule for a query aliasing orders as `o`. */
const SALE = Prisma.sql`(o.status NOT IN (${literalList(NON_SALE_ORDER_STATUSES)}) AND o."paymentStatus" NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)}))`;

/** Pure: the UTC start of the day DEMAND_WINDOW_MONTHS months before `now`. */
export function demandWindowStart(now: Date, months = DEMAND_WINDOW_MONTHS): Date {
  return new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - months, now.getUTCDate()));
}

/**
 * The demand pool of one store: listed products with sale lines in the
 * window, highest line sales first, capped. The fenced subquery (`OFFSET 0`)
 * narrows each line to three columns before the join and the grouping, as
 * the scorecard's orders pass does; `products.id` is the primary key, so the
 * other product columns ride on the GROUP BY without being named in it.
 */
export function demandSql(storeId: string, since: Date, limit = DEMAND_POOL_LIMIT): Prisma.Sql {
  return Prisma.sql`
    SELECT
      p.id AS "productId",
      p.name AS name,
      p.sku AS sku,
      p."imageCount" AS "imageCount",
      p."descriptionLength" AS "descriptionLength",
      p."deletedAt" AS "deletedAt",
      COALESCE(sum(x.sub), 0)::float8 AS "lineSalesExTax12m",
      COALESCE(sum(x.qty), 0)::int AS "units12m"
    FROM (
      SELECT i."productId" AS pid, i."lineSubtotal" AS sub, i.quantity AS qty
      FROM order_items i
      JOIN orders o ON o.id = i."orderId"
      WHERE o."storeId" = ${storeId}
        AND o."orderDate" >= ${since}
        AND o."deletedAt" IS NULL
        AND ${SALE}
        AND COALESCE(o."sourceSystem", '') <> 'seed'
        AND i."productId" IS NOT NULL
      OFFSET 0
    ) x
    JOIN products p ON p.id = x.pid
    WHERE p."deletedAt" IS NULL
    GROUP BY p.id
    ORDER BY 7 DESC, 8 DESC, p.id
    LIMIT ${limit}
  `;
}

// -----------------------------------------------------------------------------
// Pure ranking
// -----------------------------------------------------------------------------

const num = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};

/**
 * Pure: competition ranking by line sales, then units; equal figures share a
 * rank and the next rank skips (1, 2, 2, 4). No sales ranks last and scores
 * no demand points whatever its position.
 */
export function rankDemand(rows: readonly DemandRow[]): Map<string, number> {
  const sorted = [...rows].sort(
    (a, b) =>
      b.lineSalesExTax12m - a.lineSalesExTax12m ||
      b.units12m - a.units12m ||
      a.productId.localeCompare(b.productId),
  );
  const ranks = new Map<string, number>();
  let rank = 0;
  let previous: DemandRow | null = null;
  sorted.forEach((row, index) => {
    const tie =
      previous != null &&
      previous.lineSalesExTax12m === row.lineSalesExTax12m &&
      previous.units12m === row.units12m;
    if (!tie) rank = index + 1;
    ranks.set(row.productId, rank);
    previous = row;
  });
  return ranks;
}

/** Pure: 100 for rank 1 down to just above 0 for the last rank of the pool; 0 without sales. */
export function demandPoints(
  demandRank: number,
  poolSize: number,
  lineSalesExTax12m: number,
): number {
  if (poolSize <= 0 || lineSalesExTax12m <= 0) return 0;
  // Written as a subtraction so whole-number ranks give exact points
  // (100 × (1 − 9/10) is 9.999… in floating point; 100 − 900/10 is 10).
  return 100 - (100 * (demandRank - 1)) / poolSize;
}

/** Pure: the score the module header states. */
export function scoreCandidate(args: {
  demandRank: number;
  poolSize: number;
  lineSalesExTax12m: number;
  gaps: number;
}): number {
  const points = demandPoints(args.demandRank, args.poolSize, args.lineSalesExTax12m);
  return Math.round((points + GAP_POINTS * args.gaps) * 100) / 100;
}

/**
 * Pure: the project that speaks for a product. The latest-updated project
 * that is not archived; failing that, the latest archived one, shown for
 * information while the product still counts as having no project.
 */
export function pickProject(projects: readonly ProjectRow[]): ProjectRow | null {
  const latest = (rows: readonly ProjectRow[]) =>
    rows.reduce<ProjectRow | null>(
      (best, row) => (best == null || row.updatedAt > best.updatedAt ? row : best),
      null,
    );
  return latest(projects.filter((p) => p.status !== "archived")) ?? latest(projects);
}

/** Pure: a project's work reached the store (description written, or any publish succeeded). */
export function isPublishedToStore(project: ProjectRow): boolean {
  return project.descriptionPublishedAt != null || project.succeededPublishes > 0;
}

/** Pure: approved inside the Command Center with no evidence of reaching the store. */
export function isApprovedNotPublished(project: ProjectRow): boolean {
  return project.status === "approved" && !isPublishedToStore(project);
}

/** Pure: `failed`, or `needs_review` with no change for STALLED_REVIEW_DAYS. */
export function isStalled(project: ProjectRow, now: Date): boolean {
  if (project.status === "failed") return true;
  if (project.status !== "needs_review") return false;
  const ageMs = now.getTime() - project.updatedAt.getTime();
  return ageMs >= STALLED_REVIEW_DAYS * 24 * 60 * 60 * 1000;
}

/** Pure: the named gaps of one product, in CANDIDATE_GAPS order. */
export function detectGaps(
  product: Pick<DemandRow, "imageCount" | "descriptionLength">,
  projects: readonly ProjectRow[],
  now: Date,
): CandidateGap[] {
  const gaps: CandidateGap[] = [];
  if (product.imageCount < MIN_IMAGES) gaps.push("few_images");
  if (product.descriptionLength < DESCRIPTION_MIN_CHARS) gaps.push("short_description");
  const live = projects.filter((p) => p.status !== "archived");
  if (live.length === 0) {
    gaps.push("no_studio_project");
  } else {
    const project = pickProject(live);
    if (project && isStalled(project, now)) gaps.push("studio_stalled");
  }
  return gaps;
}

/**
 * Pure: the queue from the demand pool and the projects of its products.
 * Retired products are dropped even if the query let one through; products
 * with no gap are complete and leave the queue; the rest are scored, sorted
 * and cut to QUEUE_LIMIT, the first COHORT_SIZE being the indicative cohort.
 */
export function buildCandidateQueue(args: {
  storeId: string;
  computedAt: Date;
  demandWindowStart: Date;
  demand: readonly DemandRow[];
  projects: readonly ProjectRow[];
}): CandidateQueue {
  const pool = args.demand.filter((row) => row.deletedAt == null);
  const ranks = rankDemand(pool);
  const projectsByProduct = new Map<string, ProjectRow[]>();
  for (const project of args.projects) {
    if (!project.productId) continue;
    const list = projectsByProduct.get(project.productId) ?? [];
    list.push(project);
    projectsByProduct.set(project.productId, list);
  }

  let publishedToStore = 0;
  let approvedNotPublished = 0;
  let complete = 0;
  const candidates: CandidateRow[] = [];
  for (const row of pool) {
    const projects = projectsByProduct.get(row.productId) ?? [];
    // A product counts once, under its strongest evidence: store first.
    if (projects.some(isPublishedToStore)) publishedToStore += 1;
    else if (projects.some(isApprovedNotPublished)) approvedNotPublished += 1;
    const gaps = detectGaps(row, projects, args.computedAt);
    if (gaps.length === 0) {
      complete += 1;
      continue;
    }
    const project = pickProject(projects);
    const demandRank = ranks.get(row.productId) ?? pool.length;
    candidates.push({
      productId: row.productId,
      name: row.name,
      sku: row.sku,
      storeId: args.storeId,
      lineSalesExTax12m: num(row.lineSalesExTax12m),
      units12m: num(row.units12m),
      gaps,
      studioStatus: project?.status ?? null,
      studioProjectId: project?.id ?? null,
      demandRank,
      score: scoreCandidate({
        demandRank,
        poolSize: pool.length,
        lineSalesExTax12m: num(row.lineSalesExTax12m),
        gaps: gaps.length,
      }),
    });
  }
  candidates.sort(
    (a, b) =>
      b.score - a.score ||
      b.lineSalesExTax12m - a.lineSalesExTax12m ||
      b.units12m - a.units12m ||
      a.productId.localeCompare(b.productId),
  );
  const kept = candidates.slice(0, QUEUE_LIMIT);
  return {
    storeId: args.storeId,
    computedAt: args.computedAt.toISOString(),
    demandWindowStart: args.demandWindowStart.toISOString(),
    total: candidates.length,
    top20: kept.slice(0, COHORT_SIZE),
    rest: kept.slice(COHORT_SIZE),
    publishedToStore,
    approvedNotPublished,
    complete,
    poolSize: pool.length,
  };
}

// -----------------------------------------------------------------------------
// Loading and sharing
// -----------------------------------------------------------------------------

type RawProjectRow = {
  id: string;
  productId: string | null;
  status: ProductStudioProjectStatus;
  updatedAt: Date;
  descriptionPublishedAt: Date | null;
  _count: { publishLogs: number };
};

/** The two reads, one after another (docs/44), then the pure assembly. */
export async function loadCandidateQueue(
  storeId: string,
  now = new Date(),
): Promise<CandidateQueue> {
  const since = demandWindowStart(now);
  const demandRows = await prisma.$queryRaw<DemandRow[]>(demandSql(storeId, since));
  const demand = demandRows.map((row) => ({
    ...row,
    imageCount: num(row.imageCount),
    descriptionLength: num(row.descriptionLength),
    lineSalesExTax12m: num(row.lineSalesExTax12m),
    units12m: num(row.units12m),
  }));
  const productIds = demand.map((row) => row.productId);
  const rawProjects: RawProjectRow[] =
    productIds.length === 0
      ? []
      : await prisma.productStudioProject.findMany({
          where: { productId: { in: productIds } },
          select: {
            id: true,
            productId: true,
            status: true,
            updatedAt: true,
            descriptionPublishedAt: true,
            // Writes to this store's listings only: a project's copies on a
            // linked listing elsewhere (2026-12-29) do not make it published here.
            _count: {
              select: {
                publishLogs: { where: { status: "succeeded", productId: { in: productIds } } },
              },
            },
          },
        });
  const projects: ProjectRow[] = rawProjects.map((row) => ({
    id: row.id,
    productId: row.productId,
    status: row.status,
    updatedAt: row.updatedAt,
    descriptionPublishedAt: row.descriptionPublishedAt,
    succeededPublishes: row._count.publishLogs,
  }));
  return buildCandidateQueue({
    storeId,
    computedAt: now,
    demandWindowStart: since,
    demand,
    projects,
  });
}

const queueCache = createKeyedTtlCache<CandidateQueue>(CANDIDATE_QUEUE_TTL_MS, {
  staleWhileRevalidate: true,
  maxEntries: CANDIDATE_QUEUE_CACHE_ENTRIES,
});

/** The shared queue for a store; the last one is served while the next loads. Not warmed at start. */
export function getCandidateQueue(storeId: string): Promise<CandidateQueue> {
  return queueCache.get(storeId, () => loadCandidateQueue(storeId));
}

/** The active stores a reader can choose between, LifeSupply.ca first when present. */
export async function listCandidateQueueStores(): Promise<{ id: string; name: string }[]> {
  const stores = await prisma.store.findMany({
    where: { status: "active" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return stores.sort(
    (a, b) =>
      Number(/lifesupply/i.test(b.name)) - Number(/lifesupply/i.test(a.name)) ||
      a.name.localeCompare(b.name),
  );
}
