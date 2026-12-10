/**
 * Offline replenishment-draft preview (MKT-02a): for one store, every entry
 * of MKT-01's replenishment worklist drafted through the templates, grouped
 * by variant, with the consent verdict re-checked per entry through the
 * cohorts' gate and the proposed control-group split as counts and flags.
 * A human reads it; nothing is approved, queued, delivered, exported or
 * synced from it, and no row is written. It is the "offline approval
 * preview" of docs/45 §5.7, not a campaign: MKT-GO decides any audience,
 * content and delivery.
 *
 * Eligibility is `cohortEligibility` (casl-v1 behind the unknown-consent
 * gate), so an entry whose customer has no consent evidence reads "would be
 * excluded: consent status unknown", which today is every entry (MKT-CONSENT
 * is open). An entry whose customer is no longer a live, non-seed record is
 * excluded too. The verdict is computed from the customer's consent fields
 * as they stand when the page loads; the MKT-01 worklist itself is the
 * shared half-hourly figure.
 *
 * Privacy: the customer query reads whether an email is on file, never the
 * address, and no name. The DTOs carry customer ids, product names and SKUs,
 * dates, counts and the drafted text. Purchase cadence is the only thing
 * read from a product (docs/45 DP-7).
 *
 * Performance (docs/44): the worklist comes from the cohorts' shared cache;
 * the only query here is a primary-key lookup of at most WORKLIST_LIMIT
 * customers.
 */
import { Prisma } from "@prisma/client";

import { prisma } from "@/server/db/client";
import {
  getStoreLifecycleCohorts,
  WORKLIST_LIMIT,
  type ReplenishmentWorklistEntry,
  type StoreLifecycleCohorts,
} from "@/server/services/marketing/cohorts";
import {
  cohortEligibility,
  type CohortCustomerRow,
} from "@/server/services/marketing/cohorts/lifecycle-cohorts";
import type { EligibilityCode } from "@/server/services/marketing/marketing-eligibility";

import {
  assignControlGroup,
  CONTROL_GROUP_BUCKETS,
  CONTROL_GROUP_SHARE,
  type ControlGroupAssignment,
} from "./control-group";
import {
  DRAFT_VARIANT_DEFINITIONS,
  DRAFT_VARIANT_LABELS,
  DRAFT_VARIANTS,
  draftReplenishmentReminder,
  renderTemplateSkeletons,
  type ReplenishmentDraft,
  type ReplenishmentDraftReviewFlag,
  type ReplenishmentDraftVariant,
} from "./templates";

/** The most drafts shown per variant. */
export const PREVIEW_LIMIT_PER_VARIANT = 20;

/** The customer fields the consent re-check reads: the query's row shape. */
export type DraftCustomerRow = {
  customerId: string;
  customerType: string;
  /** Whether an email address is on file. The address itself is not read. */
  hasEmail: boolean;
  consentStatus: string;
  consentBasis: string;
  consentObtainedAt: Date | null;
  consentExpiresAt: Date | null;
  suppressionReason: string | null;
  /** The customer's recorded last order, recomputed through the sale rule after every order sync. */
  lastOrderAt: Date | null;
};

export type DraftEligibilityCode = EligibilityCode | "customer_not_found";

export type DraftEligibility = {
  eligible: boolean;
  code: DraftEligibilityCode;
  /** "eligible" or "would be excluded: <reason>". */
  verdict: string;
  reasons: string[];
};

export const CUSTOMER_NOT_FOUND_REASON = "No live, non-seed customer record was found for this id.";

/**
 * Pure: the consent verdict for one worklist entry. The worklist proves at
 * least two sale orders; the last sale is the later of the customer's
 * recorded last order and the entry's own last purchase, both sale dates.
 */
export function draftEligibility(
  entry: ReplenishmentWorklistEntry,
  customer: DraftCustomerRow | undefined,
  now: Date,
): DraftEligibility {
  if (!customer) {
    return {
      eligible: false,
      code: "customer_not_found",
      verdict: `would be excluded: ${CUSTOMER_NOT_FOUND_REASON}`,
      reasons: [CUSTOMER_NOT_FOUND_REASON],
    };
  }
  const lastPurchase = new Date(entry.lastPurchaseAt);
  const lastSaleAt =
    customer.lastOrderAt && customer.lastOrderAt.getTime() > lastPurchase.getTime()
      ? customer.lastOrderAt
      : lastPurchase;
  const row: CohortCustomerRow = {
    customerId: customer.customerId,
    customerType: customer.customerType,
    hasEmail: customer.hasEmail,
    consentStatus: customer.consentStatus,
    consentBasis: customer.consentBasis,
    consentObtainedAt: customer.consentObtainedAt,
    consentExpiresAt: customer.consentExpiresAt,
    suppressionReason: customer.suppressionReason,
    saleOrders: 2,
    lastSaleAt,
  };
  const verdict = cohortEligibility(row, now);
  return {
    eligible: verdict.eligible,
    code: verdict.code,
    verdict: verdict.eligible ? "eligible" : `would be excluded: ${verdict.reasons.join(" ")}`,
    reasons: verdict.reasons,
  };
}

export type ReplenishmentDraftPreviewEntry = {
  draft: ReplenishmentDraft;
  /** `Customer.customerType` (retail, b2b, clinic, …) so professional and retail buyers read apart; null when not found. */
  customerType: string | null;
  eligibility: DraftEligibility;
  controlGroup: ControlGroupAssignment;
};

export type DraftVariantGroup = {
  variant: ReplenishmentDraftVariant;
  label: string;
  definition: string;
  count: number;
  eligibleCount: number;
  /** Entries whose customer is in the proposed hold-out. */
  controlCount: number;
  treatmentCount: number;
  /** The first entries of the variant, soonest due first, up to the limit. */
  entries: ReplenishmentDraftPreviewEntry[];
};

export type StoreReplenishmentDraftPreview = {
  storeId: string;
  storeName: string;
  /** When the underlying worklist was computed; variants and verdicts are relative to it. */
  computedAt: string;
  policy: StoreLifecycleCohorts["policy"];
  worklist: {
    windowDays: number;
    /** Entries due in the window, before the worklist's own cap. */
    dueCount: number;
    /** Entries drafted here: the worklist's capped list. */
    draftedCount: number;
    rowLimitReached: boolean;
  };
  eligibleCount: number;
  excludedByCode: Partial<Record<DraftEligibilityCode, number>>;
  controlGroup: {
    share: number;
    buckets: number;
    /** Distinct customers across the drafted entries. */
    customers: number;
    heldOutCustomers: number;
    treatmentCustomers: number;
    heldOutEntries: number;
    treatmentEntries: number;
    /** Eligible entries in each group: what a measured comparison would rest on today. */
    eligibleHeldOutEntries: number;
    eligibleTreatmentEntries: number;
  };
  reviewFlagCounts: Record<ReplenishmentDraftReviewFlag, number>;
  variants: DraftVariantGroup[];
  /** The three templates with their slots shown, for the reviewer. */
  templates: Record<ReplenishmentDraftVariant, { subject: string; body: string }>;
  previewLimitPerVariant: number;
};

/** Pure: the whole preview from the cohorts' worklist and the customers' consent rows. */
export function buildStoreReplenishmentDraftPreview(args: {
  storeName: string;
  cohorts: StoreLifecycleCohorts;
  customers: ReadonlyMap<string, DraftCustomerRow>;
  /** Defaults to the worklist's computation time so the drafts agree with it. */
  now?: Date;
  limitPerVariant?: number;
}): StoreReplenishmentDraftPreview {
  const now = args.now ?? new Date(args.cohorts.computedAt);
  const limit = args.limitPerVariant ?? PREVIEW_LIMIT_PER_VARIANT;
  const { worklist } = args.cohorts;

  const entries: ReplenishmentDraftPreviewEntry[] = worklist.entries.map((entry) => {
    const customer = args.customers.get(entry.customerId);
    return {
      draft: draftReplenishmentReminder(entry, { storeName: args.storeName, now }),
      customerType: customer?.customerType ?? null,
      eligibility: draftEligibility(entry, customer, now),
      controlGroup: assignControlGroup(entry.customerId),
    };
  });

  const excludedByCode: Partial<Record<DraftEligibilityCode, number>> = {};
  const reviewFlagCounts: Record<ReplenishmentDraftReviewFlag, number> = {
    canary_term: 0,
    product_not_listed: 0,
  };
  let eligibleCount = 0;
  let heldOutEntries = 0;
  let eligibleHeldOutEntries = 0;
  let eligibleTreatmentEntries = 0;
  const heldOut = new Set<string>();
  const treatment = new Set<string>();
  for (const e of entries) {
    if (e.eligibility.eligible) eligibleCount += 1;
    else excludedByCode[e.eligibility.code] = (excludedByCode[e.eligibility.code] ?? 0) + 1;
    for (const flag of e.draft.reviewFlags) reviewFlagCounts[flag] += 1;
    if (e.controlGroup.control) {
      heldOutEntries += 1;
      heldOut.add(e.draft.customerId);
      if (e.eligibility.eligible) eligibleHeldOutEntries += 1;
    } else {
      treatment.add(e.draft.customerId);
      if (e.eligibility.eligible) eligibleTreatmentEntries += 1;
    }
  }

  const variants = DRAFT_VARIANTS.map((variant): DraftVariantGroup => {
    const own = entries.filter((e) => e.draft.variant === variant);
    const controlCount = own.filter((e) => e.controlGroup.control).length;
    return {
      variant,
      label: DRAFT_VARIANT_LABELS[variant],
      definition: DRAFT_VARIANT_DEFINITIONS[variant],
      count: own.length,
      eligibleCount: own.filter((e) => e.eligibility.eligible).length,
      controlCount,
      treatmentCount: own.length - controlCount,
      entries: own.slice(0, limit),
    };
  });

  return {
    storeId: args.cohorts.storeId,
    storeName: args.storeName,
    computedAt: args.cohorts.computedAt,
    policy: args.cohorts.policy,
    worklist: {
      windowDays: worklist.windowDays,
      dueCount: worklist.dueCount,
      draftedCount: entries.length,
      rowLimitReached: worklist.rowLimitReached,
    },
    eligibleCount,
    excludedByCode,
    controlGroup: {
      share: CONTROL_GROUP_SHARE,
      buckets: CONTROL_GROUP_BUCKETS,
      customers: heldOut.size + treatment.size,
      heldOutCustomers: heldOut.size,
      treatmentCustomers: treatment.size,
      heldOutEntries,
      treatmentEntries: entries.length - heldOutEntries,
      eligibleHeldOutEntries,
      eligibleTreatmentEntries,
    },
    reviewFlagCounts,
    variants,
    templates: renderTemplateSkeletons(),
    previewLimitPerVariant: limit,
  };
}

/**
 * The consent fields of the worklist's customers by primary key: live,
 * non-seed records only, reading whether an email exists and never the
 * address. At most WORKLIST_LIMIT ids.
 */
export function draftCustomersSql(customerIds: readonly string[]): Prisma.Sql {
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
      c."lastOrderAt" AS "lastOrderAt"
    FROM customers c
    WHERE c.id IN (${Prisma.join(customerIds)})
      AND c."deletedAt" IS NULL
      AND COALESCE(c."sourceSystem", '') <> 'seed'
  `;
}

/** The shared worklist, then one bounded customer read, then the pure build. */
export async function loadStoreReplenishmentDraftPreview(store: {
  id: string;
  name: string;
}): Promise<StoreReplenishmentDraftPreview> {
  const cohorts = await getStoreLifecycleCohorts(store.id);
  const customerIds = [...new Set(cohorts.worklist.entries.map((e) => e.customerId))].slice(
    0,
    WORKLIST_LIMIT,
  );
  const rows =
    customerIds.length === 0
      ? []
      : await prisma.$queryRaw<DraftCustomerRow[]>(draftCustomersSql(customerIds));
  const customers = new Map(rows.map((row) => [row.customerId, row]));
  return buildStoreReplenishmentDraftPreview({ storeName: store.name, cohorts, customers });
}
