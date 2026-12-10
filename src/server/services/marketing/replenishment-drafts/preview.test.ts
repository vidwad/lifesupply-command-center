/**
 * The preview is pure over the cohorts' worklist and the customers' consent
 * rows: variants grouped with counts, every entry's verdict re-checked
 * through the cohorts' gate (unknown consent is excluded, with the reason),
 * the control split as counts and flags, and the per-variant cap. The one
 * query is asserted by shape.
 */
import { describe, expect, it } from "vitest";

import type {
  ReplenishmentWorklistEntry,
  StoreLifecycleCohorts,
} from "@/server/services/marketing/cohorts";

import { assignControlGroup } from "./control-group";
import {
  buildStoreReplenishmentDraftPreview,
  CUSTOMER_NOT_FOUND_REASON,
  draftCustomersSql,
  draftEligibility,
  PREVIEW_LIMIT_PER_VARIANT,
  type DraftCustomerRow,
} from "./preview";

const DAY = 86_400_000;
const now = new Date("2026-12-09T15:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * DAY);

function entry(
  id: string,
  dueInDays: number,
  overrides: Partial<ReplenishmentWorklistEntry> = {},
): ReplenishmentWorklistEntry {
  return {
    customerId: `cust-${id}`,
    productId: `prod-${id}`,
    productName: "Nitrile examination gloves, box of 100",
    sku: "GLV-100",
    lastPurchaseAt: inDays(dueInDays - 90).toISOString(),
    medianGapDays: 90,
    dueAt: inDays(dueInDays).toISOString(),
    confidence: "medium",
    ...overrides,
  };
}

function customer(id: string, overrides: Partial<DraftCustomerRow> = {}): DraftCustomerRow {
  return {
    customerId: `cust-${id}`,
    customerType: "retail",
    hasEmail: true,
    consentStatus: "unknown",
    consentBasis: "unknown",
    consentObtainedAt: null,
    consentExpiresAt: null,
    suppressionReason: null,
    lastOrderAt: inDays(-30),
    ...overrides,
  };
}

function cohorts(entries: ReplenishmentWorklistEntry[], dueCount = entries.length) {
  return {
    storeId: "store-ls",
    computedAt: now.toISOString(),
    windowStart: inDays(-730).toISOString(),
    linkedCustomersWithSales: 0,
    firstTimeActiveCount: 0,
    consentKnownRate: 0,
    policy: "casl-v1",
    cohorts: [],
    worklist: {
      windowDays: 30,
      candidateCount: entries.length,
      dueCount,
      overdueCount: entries.filter((e) => new Date(e.dueAt) < now).length,
      byConfidence: { high: 0, medium: entries.length, low: 0 },
      entries,
      rowLimitReached: false,
    },
    rowLimitReached: false,
  } satisfies StoreLifecycleCohorts;
}

describe("draftEligibility", () => {
  it("excludes unknown consent with the gate's reason, as the cohorts do", () => {
    const verdict = draftEligibility(entry("a", 5), customer("a"), now);
    expect(verdict.eligible).toBe(false);
    expect(verdict.code).toBe("no_consent_evidence");
    expect(verdict.verdict).toBe(
      "would be excluded: Consent status unknown — no consent source is connected. Not eligible until one is (owner decision).",
    );
  });

  it("excludes a customer no longer found among live, non-seed records", () => {
    const verdict = draftEligibility(entry("a", 5), undefined, now);
    expect(verdict).toEqual({
      eligible: false,
      code: "customer_not_found",
      verdict: `would be excluded: ${CUSTOMER_NOT_FOUND_REASON}`,
      reasons: [CUSTOMER_NOT_FOUND_REASON],
    });
  });

  it("otherwise defers to casl-v1: express consent passes, suppression and no email fail", () => {
    expect(
      draftEligibility(
        entry("a", 5),
        customer("a", { consentStatus: "subscribed", consentBasis: "express" }),
        now,
      ),
    ).toMatchObject({ eligible: true, code: "eligible_express", verdict: "eligible" });
    expect(
      draftEligibility(
        entry("a", 5),
        customer("a", {
          consentStatus: "unsubscribed",
          suppressionReason: "mailchimp_unsubscribed",
        }),
        now,
      ),
    ).toMatchObject({ eligible: false, code: "suppressed" });
    expect(
      draftEligibility(
        entry("a", 5),
        customer("a", { consentStatus: "subscribed", consentBasis: "express", hasEmail: false }),
        now,
      ),
    ).toMatchObject({ eligible: false, code: "no_email" });
  });

  it("takes the later of the recorded last order and the entry's last purchase as the last sale", () => {
    // Implied consent rests on a purchase within 24 months; the entry's own purchase 100 days ago
    // proves one even when the customer row's lastOrderAt is stale or missing.
    const stale = customer("a", {
      consentStatus: "transactional",
      consentBasis: "implied",
      lastOrderAt: null,
    });
    const verdict = draftEligibility(entry("a", -10), stale, now);
    expect(verdict).toMatchObject({ eligible: true, code: "eligible_implied" });
  });
});

describe("buildStoreReplenishmentDraftPreview", () => {
  const entries = [
    entry("soon1", 20),
    entry("soon2", 10),
    entry("now1", 2),
    entry("now2", -1),
    entry("now3", 0),
    entry("over1", -8),
    entry("gone", -15),
  ];
  const customers = new Map<string, DraftCustomerRow>([
    ["cust-soon1", customer("soon1", { customerType: "clinic" })],
    ["cust-soon2", customer("soon2", { consentStatus: "subscribed", consentBasis: "express" })],
    ["cust-now1", customer("now1")],
    ["cust-now2", customer("now2", { consentStatus: "unsubscribed" })],
    ["cust-now3", customer("now3", { customerType: "b2b" })],
    ["cust-over1", customer("over1")],
    // cust-gone has no row: deleted or seed.
  ]);

  it("groups the worklist by variant with counts, verdicts, customer type and control flags", () => {
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "LifeSupply.ca",
      cohorts: cohorts(entries, 12),
      customers,
    });
    expect(preview.storeId).toBe("store-ls");
    expect(preview.storeName).toBe("LifeSupply.ca");
    expect(preview.computedAt).toBe(now.toISOString());
    expect(preview.policy).toBe("casl-v1");
    expect(preview.worklist).toEqual({
      windowDays: 30,
      dueCount: 12,
      draftedCount: 7,
      rowLimitReached: false,
    });
    expect(preview.variants.map((v) => [v.variant, v.count])).toEqual([
      ["due_soon", 2],
      ["due_now", 3],
      ["overdue", 2],
    ]);
    expect(preview.eligibleCount).toBe(1);
    expect(preview.excludedByCode).toEqual({
      no_consent_evidence: 4,
      suppressed: 1,
      customer_not_found: 1,
    });

    const soon = preview.variants[0]!;
    expect(soon.label).toBe("Due soon");
    expect(soon.eligibleCount).toBe(1);
    expect(soon.entries.map((e) => e.draft.customerId)).toEqual(["cust-soon1", "cust-soon2"]);
    expect(soon.entries[0]!.customerType).toBe("clinic");
    expect(soon.entries[0]!.eligibility.verdict).toMatch(
      /^would be excluded: Consent status unknown/,
    );
    expect(soon.entries[1]!.eligibility.verdict).toBe("eligible");
    expect(soon.entries[0]!.draft.subject).toContain("Nitrile examination gloves");

    const due = preview.variants[1]!;
    expect(due.entries.map((e) => e.eligibility.code)).toEqual([
      "no_consent_evidence",
      "suppressed",
      "no_consent_evidence",
    ]);

    const over = preview.variants[2]!;
    expect(over.entries[1]!.customerType).toBeNull();
    expect(over.entries[1]!.eligibility.code).toBe("customer_not_found");

    for (const group of preview.variants) {
      expect(group.controlCount + group.treatmentCount).toBe(group.count);
      for (const e of group.entries) {
        expect(e.controlGroup).toEqual(assignControlGroup(e.draft.customerId));
        expect(e.draft.variant).toBe(group.variant);
      }
    }
  });

  it("reports the control split as counts over customers and entries, and the eligible share of each", () => {
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "LifeSupply.ca",
      cohorts: cohorts(entries),
      customers,
    });
    const held = entries.filter((e) => assignControlGroup(e.customerId).control).length;
    expect(preview.controlGroup).toEqual({
      share: 0.2,
      buckets: 100,
      customers: 7,
      heldOutCustomers: held,
      treatmentCustomers: 7 - held,
      heldOutEntries: held,
      treatmentEntries: 7 - held,
      eligibleHeldOutEntries: assignControlGroup("cust-soon2").control ? 1 : 0,
      eligibleTreatmentEntries: assignControlGroup("cust-soon2").control ? 0 : 1,
    });
  });

  it("holds a customer out entirely when two of their products are due", () => {
    const two = [
      entry("x", 5),
      entry("x", -6, { productId: "prod-y", productName: "Paper towels" }),
    ];
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "LifeSupply.ca",
      cohorts: cohorts(two),
      customers: new Map([["cust-x", customer("x")]]),
    });
    const flags = preview.variants.flatMap((v) => v.entries.map((e) => e.controlGroup.control));
    expect(flags).toHaveLength(2);
    expect(flags[0]).toBe(flags[1]);
    expect(preview.controlGroup.customers).toBe(1);
  });

  it("caps each variant at the preview limit while counting everything", () => {
    expect(PREVIEW_LIMIT_PER_VARIANT).toBe(20);
    const many = Array.from({ length: 25 }, (_, i) => entry(`m${i}`, 10 + (i % 5)));
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "LifeSupply.ca",
      cohorts: cohorts(many),
      customers: new Map(),
      limitPerVariant: 3,
    });
    const soon = preview.variants[0]!;
    expect(soon.count).toBe(25);
    expect(soon.entries).toHaveLength(3);
    expect(preview.previewLimitPerVariant).toBe(3);
    expect(preview.excludedByCode).toEqual({ customer_not_found: 25 });
  });

  it("counts review flags and ships the three template skeletons", () => {
    const flagged = [
      entry("w", 5, { productName: "Sterile wound dressing" }),
      entry("g", 5, { productName: "Product no longer listed", sku: null }),
    ];
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "LifeSupply.ca",
      cohorts: cohorts(flagged),
      customers: new Map(),
    });
    expect(preview.reviewFlagCounts).toEqual({ canary_term: 1, product_not_listed: 1 });
    expect(Object.keys(preview.templates).sort()).toEqual(["due_now", "due_soon", "overdue"]);
    expect(preview.templates.due_soon.body).toContain("{product}");
  });

  it("is empty but well-formed with no worklist entries", () => {
    const preview = buildStoreReplenishmentDraftPreview({
      storeName: "Wellmart Medical",
      cohorts: cohorts([]),
      customers: new Map(),
    });
    expect(preview.variants.every((v) => v.count === 0 && v.entries.length === 0)).toBe(true);
    expect(preview.controlGroup.customers).toBe(0);
    expect(preview.eligibleCount).toBe(0);
  });
});

describe("draftCustomersSql", () => {
  it("reads consent fields by primary key for live, non-seed customers, never the email address", () => {
    const sql = draftCustomersSql(["a", "b"]);
    const text = sql.sql.replace(/\s+/g, " ");
    expect(text).toContain("FROM customers c");
    expect(text).toContain("WHERE c.id IN (");
    expect(text).toContain('c."deletedAt" IS NULL');
    expect(text).toContain(`COALESCE(c."sourceSystem", '') <> 'seed'`);
    expect(text).toContain(`(c.email IS NOT NULL AND btrim(c.email) <> '') AS "hasEmail"`);
    expect(text).not.toMatch(/c\.email AS|c\.email,|"firstName"|"lastName"|c\.name/);
    expect(text).toContain('c."lastOrderAt" AS "lastOrderAt"');
    expect(sql.values).toEqual(["a", "b"]);
  });
});
