/**
 * Lifecycle cohorts (MKT-01, December 2026): how many linked customers of a
 * store are buying again, drifting away or gone, how many of them have a
 * known consent status, and how many the CASL policy would let us email
 * today — plus the replenishment worklist of customer-products due about
 * now. A read-only preview for marketing users. Nothing here, or on the page
 * that reads it, sends, exports or syncs anything; a cohort on screen is not
 * an audience (MKT-GO decides any audience, content and send).
 *
 * Definitions, over customers linked to sale orders (shared sale rule) in
 * the last 24 months, by store:
 *
 *   active_repeat  two or more sale orders, the latest within 180 days
 *   lapsing        latest sale order 181 to 365 days ago
 *   lapsed         latest sale order 366 or more days ago (within the window)
 *
 * A first-time buyer within 180 days is in no cohort; the count is shown so
 * the three cohorts can be reconciled to the linked total. The 24-month
 * window is the CASL implied-consent (existing business relationship)
 * window: nobody outside it is reachable without express consent, so the
 * cohorts stop where the evidence does.
 *
 * Eligibility always goes through `evaluateMarketingEligibility` (casl-v1),
 * with one stricter gate in front of it: a customer whose consent status is
 * `unknown` is not eligible, whatever their purchase history. casl-v1 on its
 * own would grant implied consent from a purchase within 24 months, and
 * every customer is `unknown` today because no consent source is connected,
 * so without the gate the eligible counts would be the cohort sizes and
 * would mean nothing. The gate never relaxes the policy; it only refuses
 * where the policy would have accepted on purchase history alone (the brief:
 * "an unknown consent is not eligible").
 *
 * Privacy: the customers query reads whether an email is on file, never the
 * address; the DTOs carry customer ids, product names and SKUs, dates and
 * counts, no name or email. Purchase cadence is the only thing read from a
 * product; no condition or treatment is inferred (docs/45 DP-7).
 *
 * Performance (docs/44): every order read is bounded by `orderDate` to the
 * window and by store; the queries run one after another; the result is
 * shared through one TTL cache entry per store for thirty minutes, served
 * stale while the next load runs, and not warmed at process start (it is a
 * marketing page, not a landing page). Syncs run in other processes, so
 * the figures trail them by up to the TTL.
 */
import { Prisma } from "@prisma/client";

import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import {
  loadReplenishmentCandidates,
  REPLENISHMENT_WINDOW_MONTHS,
  replenishmentWindowStart,
  type ReplenishmentCandidate,
  type ReplenishmentConfidence,
} from "@/server/services/customers/replenishment";
import {
  ELIGIBILITY_POLICY_VERSION,
  evaluateMarketingEligibility,
  type EligibilityCode,
  type EligibilityVerdict,
} from "@/server/services/marketing/marketing-eligibility";
import {
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
} from "@/server/services/orders/sale-rule";

export const COHORTS_TTL_MS = 30 * 60 * 1000;
/** Stores held at once; there are three. */
export const COHORTS_CACHE_ENTRIES = 8;
/** Months of order history the cohorts read; the same window as replenishment. */
export const COHORT_WINDOW_MONTHS = REPLENISHMENT_WINDOW_MONTHS;
/** The most customer rows one load returns. About 7,000 are expected for LifeSupply.ca. */
export const COHORT_ROW_LIMIT = 100_000;
/** Days either side of now in which a replenishment candidate is "due". */
export const WORKLIST_WINDOW_DAYS = 30;
/** The most worklist entries shown. */
export const WORKLIST_LIMIT = 100;

export const ACTIVE_REPEAT_MAX_DAYS = 180;
export const LAPSING_MAX_DAYS = 365;

const DAY_MS = 24 * 60 * 60 * 1000;

export type LifecycleCohortKey = "active_repeat" | "lapsing" | "lapsed";

export const LIFECYCLE_COHORT_KEYS: readonly LifecycleCohortKey[] = [
  "active_repeat",
  "lapsing",
  "lapsed",
];

export const COHORT_DEFINITIONS: Record<LifecycleCohortKey, string> = {
  active_repeat: `Linked customers with two or more sale orders in the last ${COHORT_WINDOW_MONTHS} months whose most recent sale order was within the last ${ACTIVE_REPEAT_MAX_DAYS} days.`,
  lapsing: `Linked customers whose most recent sale order in the last ${COHORT_WINDOW_MONTHS} months was ${ACTIVE_REPEAT_MAX_DAYS + 1} to ${LAPSING_MAX_DAYS} days ago.`,
  lapsed: `Linked customers with at least one sale order in the last ${COHORT_WINDOW_MONTHS} months whose most recent was ${LAPSING_MAX_DAYS + 1} or more days ago.`,
};

export const COHORT_LABELS: Record<LifecycleCohortKey, string> = {
  active_repeat: "Active repeat",
  lapsing: "Lapsing",
  lapsed: "Lapsed",
};

export type LifecycleCohort = {
  key: LifecycleCohortKey;
  definition: string;
  size: number;
  /** Share of the cohort whose consent status is not `unknown`; null when the cohort is empty. */
  consentKnownRate: number | null;
  /** Members the CASL policy (with the unknown-consent gate) would let us email today. */
  eligibleCount: number;
  /** Members not eligible, by the policy's reason code. */
  excludedByCode: Partial<Record<EligibilityCode, number>>;
  /** Members by `Customer.customerType` (retail, b2b, clinic, …), so professional and retail buyers read apart. */
  byCustomerType: Record<string, number>;
};

/** One linked customer with sale orders in the window: the query's row shape. Never leaves the service. */
export type CohortCustomerRow = {
  customerId: string;
  customerType: string;
  /** Whether an email address is on file. The address itself is not read. */
  hasEmail: boolean;
  consentStatus: string;
  consentBasis: string;
  consentObtainedAt: Date | null;
  consentExpiresAt: Date | null;
  suppressionReason: string | null;
  saleOrders: number;
  lastSaleAt: Date;
};

export type ReplenishmentWorklistEntry = {
  customerId: string;
  productId: string;
  productName: string;
  sku: string | null;
  lastPurchaseAt: string;
  medianGapDays: number;
  dueAt: string;
  confidence: ReplenishmentConfidence;
};

export type ReplenishmentWorklist = {
  windowDays: number;
  /** Every customer-product with a cadence, due or not. */
  candidateCount: number;
  /** Candidates due within the window either side of now. */
  dueCount: number;
  /** Of those, due before now. */
  overdueCount: number;
  /** Due candidates by confidence. */
  byConfidence: Record<ReplenishmentConfidence, number>;
  /** The due candidates nearest their due date, up to the limit, soonest first. */
  entries: ReplenishmentWorklistEntry[];
  /** True when the purchase query hit its row cap, so some pairs may be missing. */
  rowLimitReached: boolean;
};

export type StoreLifecycleCohorts = {
  storeId: string;
  computedAt: string;
  /** First instant of order history read. */
  windowStart: string;
  /** Linked, live customers with at least one sale order in the window. */
  linkedCustomersWithSales: number;
  /** One sale order within 180 days: in no cohort, counted for reconciliation. */
  firstTimeActiveCount: number;
  /** Share of linked customers with sales whose consent status is not `unknown`. */
  consentKnownRate: number | null;
  policy: typeof ELIGIBILITY_POLICY_VERSION;
  cohorts: LifecycleCohort[];
  worklist: ReplenishmentWorklist;
  /** True when the customers query hit its row cap. */
  rowLimitReached: boolean;
};

/** Pure: whole days from `then` to `now`, floored. */
export function daysBetween(then: Date, now: Date): number {
  return Math.floor((now.getTime() - then.getTime()) / DAY_MS);
}

/** Pure: which cohort a customer's sale history puts them in, or none. */
export function classifyLifecycle(
  row: Pick<CohortCustomerRow, "saleOrders" | "lastSaleAt">,
  now: Date,
): LifecycleCohortKey | null {
  const days = daysBetween(row.lastSaleAt, now);
  if (days <= ACTIVE_REPEAT_MAX_DAYS) return row.saleOrders >= 2 ? "active_repeat" : null;
  if (days <= LAPSING_MAX_DAYS) return "lapsing";
  return "lapsed";
}

/** Pure: a ratio, or null when nothing was counted. */
export function rate(numerator: number, denominator: number): number | null {
  return denominator > 0 ? numerator / denominator : null;
}

/**
 * Pure: the casl-v1 verdict for a cohort member, behind the unknown-consent
 * gate. The evaluator only tests that an email is present, so a placeholder
 * stands in for the address, which is never read.
 */
export function cohortEligibility(row: CohortCustomerRow, now: Date): EligibilityVerdict {
  if (row.consentStatus === "unknown") {
    return {
      eligible: false,
      code: "no_consent_evidence",
      reasons: [
        "Consent status unknown — no consent source is connected. Not eligible until one is (owner decision).",
      ],
      policy: ELIGIBILITY_POLICY_VERSION,
    };
  }
  return evaluateMarketingEligibility(
    {
      email: row.hasEmail ? "on-file" : null,
      consentStatus: row.consentStatus,
      consentBasis: row.consentBasis,
      consentObtainedAt: row.consentObtainedAt,
      consentExpiresAt: row.consentExpiresAt,
      suppressionReason: row.suppressionReason,
      lastOrderAt: row.lastSaleAt,
      deletedAt: null,
    },
    now,
  );
}

/** Pure: the three cohorts from customer rows. */
export function buildLifecycleCohorts(
  rows: readonly CohortCustomerRow[],
  now: Date,
): { cohorts: LifecycleCohort[]; firstTimeActiveCount: number } {
  const members = new Map<LifecycleCohortKey, CohortCustomerRow[]>(
    LIFECYCLE_COHORT_KEYS.map((key) => [key, []]),
  );
  let firstTimeActiveCount = 0;
  for (const row of rows) {
    const key = classifyLifecycle(row, now);
    if (key) members.get(key)!.push(row);
    else firstTimeActiveCount += 1;
  }

  const cohorts = LIFECYCLE_COHORT_KEYS.map((key): LifecycleCohort => {
    const cohort = members.get(key)!;
    const excludedByCode: Partial<Record<EligibilityCode, number>> = {};
    const byCustomerType: Record<string, number> = {};
    let eligibleCount = 0;
    let consentKnown = 0;
    for (const row of cohort) {
      if (row.consentStatus !== "unknown") consentKnown += 1;
      byCustomerType[row.customerType] = (byCustomerType[row.customerType] ?? 0) + 1;
      const verdict = cohortEligibility(row, now);
      if (verdict.eligible) eligibleCount += 1;
      else excludedByCode[verdict.code] = (excludedByCode[verdict.code] ?? 0) + 1;
    }
    return {
      key,
      definition: COHORT_DEFINITIONS[key],
      size: cohort.length,
      consentKnownRate: rate(consentKnown, cohort.length),
      eligibleCount,
      excludedByCode,
      byCustomerType,
    };
  });

  return { cohorts, firstTimeActiveCount };
}

/** Pure: the due window and the bounded list, from candidates sorted by due date. */
export function buildReplenishmentWorklist(args: {
  candidates: readonly ReplenishmentCandidate[];
  products: ReadonlyMap<string, { name: string; sku: string | null }>;
  now: Date;
  rowLimitReached: boolean;
  windowDays?: number;
  limit?: number;
}): ReplenishmentWorklist {
  const windowDays = args.windowDays ?? WORKLIST_WINDOW_DAYS;
  const limit = args.limit ?? WORKLIST_LIMIT;
  const from = args.now.getTime() - windowDays * DAY_MS;
  const to = args.now.getTime() + windowDays * DAY_MS;
  const due = args.candidates
    .filter((c) => c.dueAt.getTime() >= from && c.dueAt.getTime() <= to)
    .sort((a, b) => a.dueAt.getTime() - b.dueAt.getTime());
  const byConfidence: Record<ReplenishmentConfidence, number> = { high: 0, medium: 0, low: 0 };
  let overdueCount = 0;
  for (const c of due) {
    byConfidence[c.confidence] += 1;
    if (c.dueAt.getTime() < args.now.getTime()) overdueCount += 1;
  }
  return {
    windowDays,
    candidateCount: args.candidates.length,
    dueCount: due.length,
    overdueCount,
    byConfidence,
    entries: due.slice(0, limit).map((c) => {
      const product = args.products.get(c.productId);
      return {
        customerId: c.customerId,
        productId: c.productId,
        productName: product?.name ?? "Product no longer listed",
        sku: product?.sku ?? null,
        lastPurchaseAt: c.lastPurchaseAt.toISOString(),
        medianGapDays: c.medianGapDays,
        dueAt: c.dueAt.toISOString(),
        confidence: c.confidence,
      };
    }),
    rowLimitReached: args.rowLimitReached,
  };
}

/** Pure: the whole store result from the parts. */
export function assembleStoreLifecycleCohorts(args: {
  storeId: string;
  now: Date;
  windowStart: Date;
  customerRows: readonly CohortCustomerRow[];
  customerRowLimit: number;
  worklist: ReplenishmentWorklist;
}): StoreLifecycleCohorts {
  const { cohorts, firstTimeActiveCount } = buildLifecycleCohorts(args.customerRows, args.now);
  const consentKnown = args.customerRows.filter((r) => r.consentStatus !== "unknown").length;
  return {
    storeId: args.storeId,
    computedAt: args.now.toISOString(),
    windowStart: args.windowStart.toISOString(),
    linkedCustomersWithSales: args.customerRows.length,
    firstTimeActiveCount,
    consentKnownRate: rate(consentKnown, args.customerRows.length),
    policy: ELIGIBILITY_POLICY_VERSION,
    cohorts,
    worklist: args.worklist,
    rowLimitReached: args.customerRows.length >= args.customerRowLimit,
  };
}

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

/**
 * The customers query: sale orders in the store and window grouped per
 * linked customer (fenced with OFFSET 0 so the grouping runs over the narrow
 * order rows), joined to the live customer for its type and consent fields.
 * Reads whether an email exists, not the address.
 */
export function cohortCustomersSql(args: {
  storeId: string;
  since: Date;
  limit: number;
}): Prisma.Sql {
  return Prisma.sql`
    SELECT
      c.id AS "customerId",
      c."customerType"::text AS "customerType",
      (c.email IS NOT NULL AND btrim(c.email) <> '') AS "hasEmail",
      c."consentStatus"::text AS "consentStatus",
      c."consentBasis"::text AS "consentBasis",
      c."consentObtainedAt" AS "consentObtainedAt",
      c."consentExpiresAt" AS "consentExpiresAt",
      c."suppressionReason" AS "suppressionReason",
      s."saleOrders" AS "saleOrders",
      s."lastSaleAt" AS "lastSaleAt"
    FROM (
      SELECT
        o."customerId" AS "customerId",
        count(*)::int AS "saleOrders",
        max(o."orderDate") AS "lastSaleAt"
      FROM orders o
      WHERE o."storeId" = ${args.storeId}
        AND o."orderDate" >= ${args.since}
        AND o."customerId" IS NOT NULL
        AND o."deletedAt" IS NULL
        AND COALESCE(o."sourceSystem", '') <> 'seed'
        AND o.status NOT IN (${literalList(NON_SALE_ORDER_STATUSES)})
        AND o."paymentStatus" NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)})
      GROUP BY o."customerId"
      OFFSET 0
    ) s
    JOIN customers c
      ON c.id = s."customerId"
     AND c."deletedAt" IS NULL
     AND COALESCE(c."sourceSystem", '') <> 'seed'
    ORDER BY s."lastSaleAt" DESC, c.id
    LIMIT ${args.limit}
  `;
}

/** The queries, one after another (docs/44), then the pure assembly. */
export async function loadStoreLifecycleCohorts(
  storeId: string,
  now = new Date(),
): Promise<StoreLifecycleCohorts> {
  const windowStart = replenishmentWindowStart(now, COHORT_WINDOW_MONTHS);
  const customerRows = await prisma.$queryRaw<CohortCustomerRow[]>(
    cohortCustomersSql({ storeId, since: windowStart, limit: COHORT_ROW_LIMIT }),
  );
  const replenishment = await loadReplenishmentCandidates({ storeId, now });
  const dueIds = [
    ...new Set(
      replenishment.candidates
        .filter((c) => Math.abs(c.dueAt.getTime() - now.getTime()) <= WORKLIST_WINDOW_DAYS * DAY_MS)
        .slice(0, WORKLIST_LIMIT)
        .map((c) => c.productId),
    ),
  ];
  const productRows =
    dueIds.length === 0
      ? []
      : await prisma.product.findMany({
          where: { id: { in: dueIds } },
          select: { id: true, name: true, sku: true },
        });
  const products = new Map(productRows.map((p) => [p.id, { name: p.name, sku: p.sku }]));
  const worklist = buildReplenishmentWorklist({
    candidates: replenishment.candidates,
    products,
    now,
    rowLimitReached: replenishment.rowCount >= replenishment.rowLimit,
  });
  return assembleStoreLifecycleCohorts({
    storeId,
    now,
    windowStart,
    customerRows,
    customerRowLimit: COHORT_ROW_LIMIT,
    worklist,
  });
}

const cohortsCache = createKeyedTtlCache<StoreLifecycleCohorts>(COHORTS_TTL_MS, {
  staleWhileRevalidate: true,
  maxEntries: COHORTS_CACHE_ENTRIES,
});

/** The shared result for a store; the last one is served while the next loads. Not warmed at start. */
export function getStoreLifecycleCohorts(storeId: string): Promise<StoreLifecycleCohorts> {
  return cohortsCache.get(storeId, () => loadStoreLifecycleCohorts(storeId));
}

/** The stores a reader can choose between, LifeSupply.ca first when present. */
export async function listCohortStores(): Promise<{ id: string; name: string }[]> {
  const stores = await prisma.store.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  return stores.sort(
    (a, b) =>
      Number(/lifesupply/i.test(b.name)) - Number(/lifesupply/i.test(a.name)) ||
      a.name.localeCompare(b.name),
  );
}
