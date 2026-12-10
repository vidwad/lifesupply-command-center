/**
 * The cohort classification, the consent gate and the assembly are pure
 * (MKT-01 WP-03's "eligibleCount is 0 when consent is unknown"); the one
 * customers query is asserted by shape, and the module by its canaries:
 * sequential, read-only, cached per store, not warmed, no send path.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  ACTIVE_REPEAT_MAX_DAYS,
  assembleStoreLifecycleCohorts,
  buildLifecycleCohorts,
  buildReplenishmentWorklist,
  classifyLifecycle,
  cohortCustomersSql,
  cohortEligibility,
  COHORT_ROW_LIMIT,
  COHORTS_TTL_MS,
  LAPSING_MAX_DAYS,
  WORKLIST_LIMIT,
  WORKLIST_WINDOW_DAYS,
  type CohortCustomerRow,
} from "./lifecycle-cohorts";
import type { ReplenishmentCandidate } from "@/server/services/customers/replenishment";

const source = readFileSync(join(__dirname, "lifecycle-cohorts.ts"), "utf8").replace(/\r\n/g, "\n");

const DAY = 86_400_000;
const now = new Date("2026-12-09T15:00:00Z");
const daysAgo = (days: number) => new Date(now.getTime() - days * DAY);

function customer(overrides: Partial<CohortCustomerRow> = {}): CohortCustomerRow {
  return {
    customerId: "c1",
    customerType: "retail",
    hasEmail: true,
    consentStatus: "unknown",
    consentBasis: "unknown",
    consentObtainedAt: null,
    consentExpiresAt: null,
    suppressionReason: null,
    saleOrders: 2,
    lastSaleAt: daysAgo(10),
    ...overrides,
  };
}

describe("classifyLifecycle", () => {
  it("puts repeat buyers within 180 days in active_repeat, and first-time buyers in no cohort", () => {
    expect(ACTIVE_REPEAT_MAX_DAYS).toBe(180);
    expect(LAPSING_MAX_DAYS).toBe(365);
    expect(classifyLifecycle({ saleOrders: 2, lastSaleAt: daysAgo(180) }, now)).toBe(
      "active_repeat",
    );
    expect(classifyLifecycle({ saleOrders: 1, lastSaleAt: daysAgo(180) }, now)).toBeNull();
    expect(classifyLifecycle({ saleOrders: 5, lastSaleAt: daysAgo(0) }, now)).toBe("active_repeat");
  });

  it("is lapsing from 181 to 365 days and lapsed from 366, whatever the order count", () => {
    expect(classifyLifecycle({ saleOrders: 1, lastSaleAt: daysAgo(181) }, now)).toBe("lapsing");
    expect(classifyLifecycle({ saleOrders: 3, lastSaleAt: daysAgo(365) }, now)).toBe("lapsing");
    expect(classifyLifecycle({ saleOrders: 1, lastSaleAt: daysAgo(366) }, now)).toBe("lapsed");
    expect(classifyLifecycle({ saleOrders: 1, lastSaleAt: daysAgo(700) }, now)).toBe("lapsed");
  });
});

describe("cohortEligibility", () => {
  it("refuses unknown consent even with an email and a purchase last week", () => {
    const verdict = cohortEligibility(customer({ consentStatus: "unknown" }), now);
    expect(verdict.eligible).toBe(false);
    expect(verdict.code).toBe("no_consent_evidence");
    expect(verdict.policy).toBe("casl-v1");
  });

  it("otherwise defers to casl-v1: express consent passes, suppression and no email fail", () => {
    expect(
      cohortEligibility(customer({ consentStatus: "subscribed", consentBasis: "express" }), now),
    ).toMatchObject({ eligible: true, code: "eligible_express" });
    expect(cohortEligibility(customer({ consentStatus: "unsubscribed" }), now)).toMatchObject({
      eligible: false,
      code: "suppressed",
    });
    expect(
      cohortEligibility(customer({ consentStatus: "subscribed", hasEmail: false }), now),
    ).toMatchObject({ eligible: false, code: "no_email" });
    // Implied consent from a recorded status with a purchase in the window still passes casl-v1.
    expect(
      cohortEligibility(customer({ consentStatus: "transactional", consentBasis: "implied" }), now),
    ).toMatchObject({ eligible: true, code: "eligible_implied" });
  });
});

describe("buildLifecycleCohorts", () => {
  const rows: CohortCustomerRow[] = [
    customer({ customerId: "a", saleOrders: 3, lastSaleAt: daysAgo(5), customerType: "clinic" }),
    customer({
      customerId: "b",
      saleOrders: 2,
      lastSaleAt: daysAgo(100),
      consentStatus: "subscribed",
      consentBasis: "express",
    }),
    customer({ customerId: "c", saleOrders: 1, lastSaleAt: daysAgo(20) }), // first-time active
    customer({
      customerId: "d",
      saleOrders: 1,
      lastSaleAt: daysAgo(200),
      consentStatus: "unsubscribed",
    }),
    customer({ customerId: "e", saleOrders: 4, lastSaleAt: daysAgo(400), customerType: "b2b" }),
    customer({ customerId: "f", saleOrders: 1, lastSaleAt: daysAgo(500) }),
  ];

  it("sizes the three cohorts, counts consent and eligibility, and keys exclusions by reason", () => {
    const { cohorts, firstTimeActiveCount } = buildLifecycleCohorts(rows, now);
    expect(firstTimeActiveCount).toBe(1);
    expect(cohorts.map((c) => [c.key, c.size])).toEqual([
      ["active_repeat", 2],
      ["lapsing", 1],
      ["lapsed", 2],
    ]);

    const active = cohorts[0]!;
    expect(active.consentKnownRate).toBe(0.5);
    expect(active.eligibleCount).toBe(1);
    expect(active.excludedByCode).toEqual({ no_consent_evidence: 1 });
    expect(active.byCustomerType).toEqual({ clinic: 1, retail: 1 });
    expect(active.definition).toContain("two or more sale orders");

    const lapsing = cohorts[1]!;
    expect(lapsing.consentKnownRate).toBe(1);
    expect(lapsing.eligibleCount).toBe(0);
    expect(lapsing.excludedByCode).toEqual({ suppressed: 1 });

    const lapsed = cohorts[2]!;
    expect(lapsed.consentKnownRate).toBe(0);
    expect(lapsed.eligibleCount).toBe(0);
    expect(lapsed.excludedByCode).toEqual({ no_consent_evidence: 2 });
    expect(lapsed.byCustomerType).toEqual({ b2b: 1, retail: 1 });
  });

  it("WP-03: every eligible count is 0 when every consent is unknown, and the rate says so", () => {
    const unknown = rows.map((r) => ({ ...r, consentStatus: "unknown", consentBasis: "unknown" }));
    const { cohorts } = buildLifecycleCohorts(unknown, now);
    for (const cohort of cohorts) {
      expect(cohort.eligibleCount).toBe(0);
      expect(cohort.consentKnownRate).toBe(cohort.size > 0 ? 0 : null);
    }
    expect(cohorts.reduce((n, c) => n + c.size, 0) + 1).toBe(rows.length);
  });

  it("gives an empty cohort a null rate, not zero", () => {
    const { cohorts } = buildLifecycleCohorts([], now);
    expect(cohorts.every((c) => c.size === 0 && c.consentKnownRate === null)).toBe(true);
  });
});

describe("buildReplenishmentWorklist", () => {
  const candidate = (
    id: string,
    dueInDays: number,
    confidence: ReplenishmentCandidate["confidence"] = "low",
  ): ReplenishmentCandidate => ({
    customerId: `c-${id}`,
    productId: `p-${id}`,
    lastPurchaseAt: daysAgo(90 - dueInDays),
    medianGapDays: 90,
    dueAt: new Date(now.getTime() + dueInDays * DAY),
    confidence,
  });

  it("keeps candidates due within 30 days either side of now, soonest first, with product name and SKU", () => {
    expect(WORKLIST_WINDOW_DAYS).toBe(30);
    const candidates = [
      candidate("far", 31),
      candidate("soon", 2, "high"),
      candidate("edge", 30, "medium"),
      candidate("late", -31),
      candidate("over", -5),
      candidate("today", 0, "high"),
    ];
    const products = new Map([["p-soon", { name: "Nitrile gloves, box of 100", sku: "GLV-100" }]]);
    const worklist = buildReplenishmentWorklist({
      candidates,
      products,
      now,
      rowLimitReached: false,
    });
    expect(worklist).toMatchObject({
      windowDays: 30,
      candidateCount: 6,
      dueCount: 4,
      overdueCount: 1,
      byConfidence: { high: 2, medium: 1, low: 1 },
      rowLimitReached: false,
    });
    expect(worklist.entries.map((e) => e.productId)).toEqual([
      "p-over",
      "p-today",
      "p-soon",
      "p-edge",
    ]);
    expect(worklist.entries[2]).toEqual({
      customerId: "c-soon",
      productId: "p-soon",
      productName: "Nitrile gloves, box of 100",
      sku: "GLV-100",
      lastPurchaseAt: daysAgo(88).toISOString(),
      medianGapDays: 90,
      dueAt: new Date(now.getTime() + 2 * DAY).toISOString(),
      confidence: "high",
    });
    // A product the store no longer lists keeps its row with a placeholder name.
    expect(worklist.entries[0]).toMatchObject({
      productName: "Product no longer listed",
      sku: null,
    });
  });

  it("caps the list and carries the row-limit flag", () => {
    const many = Array.from({ length: WORKLIST_LIMIT + 5 }, (_, i) => candidate(`x${i}`, 0));
    const worklist = buildReplenishmentWorklist({
      candidates: many,
      products: new Map(),
      now,
      rowLimitReached: true,
    });
    expect(worklist.dueCount).toBe(WORKLIST_LIMIT + 5);
    expect(worklist.entries).toHaveLength(WORKLIST_LIMIT);
    expect(worklist.rowLimitReached).toBe(true);
  });

  it("carries no personal data", () => {
    const [entry] = buildReplenishmentWorklist({
      candidates: [candidate("a", 0)],
      products: new Map(),
      now,
      rowLimitReached: false,
    }).entries;
    expect(Object.keys(entry!).sort()).toEqual([
      "confidence",
      "customerId",
      "dueAt",
      "lastPurchaseAt",
      "medianGapDays",
      "productId",
      "productName",
      "sku",
    ]);
  });
});

describe("assembleStoreLifecycleCohorts", () => {
  it("stamps the result, reconciles the cohorts to the linked total and flags a cut window", () => {
    const rows = [
      customer({ customerId: "a", saleOrders: 2, lastSaleAt: daysAgo(1) }),
      customer({
        customerId: "b",
        saleOrders: 1,
        lastSaleAt: daysAgo(1),
        consentStatus: "subscribed",
      }),
    ];
    const worklist = buildReplenishmentWorklist({
      candidates: [],
      products: new Map(),
      now,
      rowLimitReached: false,
    });
    const result = assembleStoreLifecycleCohorts({
      storeId: "ls",
      now,
      windowStart: new Date("2024-12-09T15:00:00Z"),
      customerRows: rows,
      customerRowLimit: COHORT_ROW_LIMIT,
      worklist,
    });
    expect(result).toMatchObject({
      storeId: "ls",
      computedAt: "2026-12-09T15:00:00.000Z",
      windowStart: "2024-12-09T15:00:00.000Z",
      linkedCustomersWithSales: 2,
      firstTimeActiveCount: 1,
      consentKnownRate: 0.5,
      policy: "casl-v1",
      rowLimitReached: false,
    });
    expect(result.cohorts.reduce((n, c) => n + c.size, 0) + result.firstTimeActiveCount).toBe(2);

    const cut = assembleStoreLifecycleCohorts({
      storeId: "ls",
      now,
      windowStart: now,
      customerRows: rows,
      customerRowLimit: 2,
      worklist,
    });
    expect(cut.rowLimitReached).toBe(true);
  });
});

describe("query shape", () => {
  const since = new Date("2024-12-09T15:00:00Z");
  const flat = (sql: string) => sql.replace(/\s+/g, " ");

  it("is bounded by store and orderDate, applies the sale rule, groups behind a fence, joins live customers and is capped", () => {
    const query = cohortCustomersSql({ storeId: "store-1", since, limit: COHORT_ROW_LIMIT });
    const text = flat(query.text);
    expect(text).toContain(
      `WHERE o."storeId" = $1 AND o."orderDate" >= $2 AND o."customerId" IS NOT NULL`,
    );
    expect(text).toContain(`o.status NOT IN ('cancelled', 'refunded')`);
    expect(text).toContain(`o."paymentStatus" NOT IN ('failed', 'refunded')`);
    expect(text).toContain(`GROUP BY o."customerId" OFFSET 0 ) s`);
    expect(text).toContain(
      `JOIN customers c ON c.id = s."customerId" AND c."deletedAt" IS NULL AND COALESCE(c."sourceSystem", '') <> 'seed'`,
    );
    // Seed rows never count, on either side (release review of PR #300).
    expect(text).toContain(`AND COALESCE(o."sourceSystem", '') <> 'seed'`);
    expect(text).toContain(`LIMIT $3`);
    expect(query.values).toEqual(["store-1", since, COHORT_ROW_LIMIT]);
  });

  it("reads whether an email exists, never the address, and no name", () => {
    const text = flat(cohortCustomersSql({ storeId: "s", since, limit: 1 }).text);
    expect(text).toContain(`(c.email IS NOT NULL AND btrim(c.email) <> '') AS "hasEmail"`);
    expect(text).not.toMatch(/c\.email AS|"email"|firstName|lastName|companyName|phone|Address/);
  });

  it("runs its queries one after another, only reads, caches per store for 30 minutes and is not warmed", () => {
    expect(COHORTS_TTL_MS).toBe(30 * 60 * 1000);
    expect(source).not.toContain("Promise.all");
    expect(source).not.toMatch(
      /\$executeRaw|\.update\(|\.create\(|\.delete|\.upsert\(|\$transaction/,
    );
    expect(source).toContain("createKeyedTtlCache<StoreLifecycleCohorts>(COHORTS_TTL_MS");
    expect(source).toContain("staleWhileRevalidate: true");
    expect(source).not.toMatch(/export (async )?function warm/);
    const instrumentation = readFileSync(join(__dirname, "../../../../instrumentation.ts"), "utf8");
    expect(instrumentation).not.toMatch(/cohorts|replenishment/i);
  });
});
