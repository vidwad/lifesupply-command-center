/**
 * Replenishment reminder templates (MKT-02a, December 2026): the text a
 * customer *would* receive about a product they buy on a cycle, drafted
 * offline from one MKT-01 worklist entry. Pure: no database, no network, no
 * row written. Nothing here, or on the page that reads it, is delivered,
 * exported or synced anywhere; MKT-GO decides any audience, content and
 * delivery, and MKT-CONSENT decides whether anyone is eligible at all.
 *
 * What a draft says, and only this: the product's name and SKU, the
 * customer's own cadence ("about every N days"), the due window, a plain
 * reorder call to action and the store's name. What it never says: the
 * customer's name or email (the customer id is the key and stays out of the
 * text), a price or a promise about one, and anything about why the product
 * is bought. A product tells us its purchase cadence and nothing else; no
 * condition, treatment or medical circumstance is inferred or implied
 * (docs/45 DP-7). `FORBIDDEN_HEALTH_TERMS` is the canary for that rule: the
 * templates are tested against it, every rendered draft is scanned, and a
 * draft whose product or store name carries a listed term is flagged for review.
 *
 * Three variants, chosen by the due date against now:
 *
 *   due_soon   due more than DUE_NOW_TOLERANCE_DAYS days ahead
 *   due_now    due within DUE_NOW_TOLERANCE_DAYS days either side of now
 *   overdue    due more than DUE_NOW_TOLERANCE_DAYS days ago
 *
 * Dates in the text are UTC calendar dates until DAT-POL-5 sets the
 * reporting timezone; the page says so.
 */
import type { ReplenishmentWorklistEntry } from "@/server/services/marketing/cohorts";

/** Days either side of the due date that read as "due now". */
export const DUE_NOW_TOLERANCE_DAYS = 3;

const DAY_MS = 24 * 60 * 60 * 1000;

export type ReplenishmentDraftVariant = "due_soon" | "due_now" | "overdue";

export const DRAFT_VARIANTS: readonly ReplenishmentDraftVariant[] = [
  "due_soon",
  "due_now",
  "overdue",
];

export const DRAFT_VARIANT_LABELS: Record<ReplenishmentDraftVariant, string> = {
  due_soon: "Due soon",
  due_now: "Due now",
  overdue: "Overdue",
};

export const DRAFT_VARIANT_DEFINITIONS: Record<ReplenishmentDraftVariant, string> = {
  due_soon: `Next purchase expected more than ${DUE_NOW_TOLERANCE_DAYS} days from now.`,
  due_now: `Next purchase expected within ${DUE_NOW_TOLERANCE_DAYS} days either side of now.`,
  overdue: `Next purchase was expected more than ${DUE_NOW_TOLERANCE_DAYS} days ago.`,
};

/**
 * Words and phrases that must never appear in a template, and that mark a
 * rendered draft for review when they appear through a product's own name.
 * Generic health, condition, treatment and disease vocabulary: the reminder
 * speaks about a purchase cycle, never about the person. Matched as whole
 * words, case-insensitively; a term with a space matches as a phrase.
 */
export const FORBIDDEN_HEALTH_TERMS: readonly string[] = [
  // the brief's list
  "condition",
  "conditions",
  "diagnosis",
  "diagnoses",
  "diagnosed",
  "treat",
  "treats",
  "treating",
  "treatment",
  "treatments",
  "symptom",
  "symptoms",
  "medical need",
  "medical needs",
  "prescription",
  "prescriptions",
  "prescribed",
  // clinical framing
  "therapy",
  "therapeutic",
  "patient",
  "patients",
  "clinical",
  "medication",
  "medications",
  "medicine",
  "dose",
  "dosage",
  "doctor",
  "physician",
  "nurse",
  "cure",
  "heal",
  "healing",
  "recovery",
  "relief",
  "health",
  "wellness",
  "disease",
  "diseases",
  "illness",
  "disorder",
  "chronic",
  "infection",
  "injury",
  "surgery",
  "surgical",
  "pain",
  // generic disease and condition names
  "diabetes",
  "diabetic",
  "insulin",
  "glucose",
  "cancer",
  "oncology",
  "chemotherapy",
  "incontinence",
  "incontinent",
  "wound",
  "wounds",
  "ulcer",
  "ostomy",
  "stoma",
  "catheter",
  "dialysis",
  "kidney",
  "renal",
  "asthma",
  "copd",
  "respiratory",
  "oxygen therapy",
  "sleep apnea",
  "apnea",
  "hypertension",
  "blood pressure",
  "cholesterol",
  "cardiac",
  "heart failure",
  "stroke",
  "arthritis",
  "osteoporosis",
  "dementia",
  "alzheimer",
  "alzheimer's",
  "parkinson",
  "parkinson's",
  "obesity",
  "weight loss",
  "glp-1",
  "semaglutide",
  "tirzepatide",
  "pregnancy",
  "pregnant",
  "fertility",
  "menopause",
  "hiv",
  "hepatitis",
  "covid",
  "influenza",
  "flu",
  "allergy",
  "allergies",
  "allergic",
  "eczema",
  "psoriasis",
  "depression",
  "anxiety",
  "mental health",
  "disability",
  "disabled",
  "mobility impairment",
  "bedridden",
  "palliative",
  "hospice",
];

/** Escape a term for use inside a RegExp. */
function escapeRegExp(term: string): string {
  return term.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
}

/** Whole-word, case-insensitive matcher for one term; phrases match as written. */
function termPattern(term: string): RegExp {
  return new RegExp(`(?<![\\p{L}\\p{N}])${escapeRegExp(term)}(?![\\p{L}\\p{N}])`, "iu");
}

const TERM_PATTERNS: readonly { term: string; pattern: RegExp }[] = FORBIDDEN_HEALTH_TERMS.map(
  (term) => ({ term, pattern: termPattern(term) }),
);

/** Pure: the forbidden terms present in a text, in list order, each once. */
export function findForbiddenTerms(text: string): string[] {
  return TERM_PATTERNS.filter(({ pattern }) => pattern.test(text)).map(({ term }) => term);
}

/** Pure: whole days from `now` to `then`, floored (negative when `then` is past). */
export function daysFromNow(then: Date, now: Date): number {
  return Math.floor((then.getTime() - now.getTime()) / DAY_MS);
}

/** Pure: which variant a due date gets against now. */
export function chooseDraftVariant(dueAt: Date, now: Date): ReplenishmentDraftVariant {
  const days = daysFromNow(dueAt, now);
  if (days > DUE_NOW_TOLERANCE_DAYS) return "due_soon";
  if (days < -DUE_NOW_TOLERANCE_DAYS) return "overdue";
  return "due_now";
}

/** Pure: a UTC calendar date in words ("December 15, 2026"); UTC until DAT-POL-5. */
export function formatUtcDate(value: Date | string): string {
  const date = typeof value === "string" ? new Date(value) : value;
  return new Intl.DateTimeFormat("en-CA", {
    year: "numeric",
    month: "long",
    day: "numeric",
    timeZone: "UTC",
  }).format(date);
}

/** The slots a template fills. Nothing about the customer but their cadence. */
export type ReplenishmentDraftFacts = {
  storeName: string;
  productName: string;
  sku: string | null;
  /** "about every N days": the customer's own median gap for this product. */
  cadenceDays: number;
  lastPurchaseAt: string;
  dueAt: string;
  /** Whole days from the computation time to the due date; negative when past. */
  daysFromNow: number;
  confidence: ReplenishmentWorklistEntry["confidence"];
};

export type ReplenishmentDraftTemplate = {
  variant: ReplenishmentDraftVariant;
  subject: (facts: ReplenishmentDraftFacts) => string;
  body: (facts: ReplenishmentDraftFacts) => string;
};

/** "{product} (SKU {sku})", or the name alone when no SKU is on file. */
function productWithSku(facts: ReplenishmentDraftFacts): string {
  return facts.sku ? `${facts.productName} (SKU ${facts.sku})` : facts.productName;
}

function cadenceSentence(facts: ReplenishmentDraftFacts): string {
  return `Your order history at ${facts.storeName} shows you reorder ${productWithSku(facts)} about every ${facts.cadenceDays} days.`;
}

const SIGN_OFF = (facts: ReplenishmentDraftFacts) =>
  `Thank you for shopping with ${facts.storeName}.`;

export const DRAFT_TEMPLATES: Record<ReplenishmentDraftVariant, ReplenishmentDraftTemplate> = {
  due_soon: {
    variant: "due_soon",
    subject: (f) => `Reorder reminder: ${f.productName} from ${f.storeName}`,
    body: (f) =>
      [
        "Hello,",
        "",
        `${cadenceSentence(f)} At that pace your next order would fall around ${formatUtcDate(f.dueAt)}.`,
        "",
        `If you would like to keep it on hand, you can reorder ${f.productName} at ${f.storeName} whenever it suits you.`,
        "",
        SIGN_OFF(f),
      ].join("\n"),
  },
  due_now: {
    variant: "due_now",
    subject: (f) => `${f.productName} is due for a reorder at ${f.storeName}`,
    body: (f) =>
      [
        "Hello,",
        "",
        `${cadenceSentence(f)} That cycle comes around now (${formatUtcDate(f.dueAt)}).`,
        "",
        `If you are ready for the next one, you can reorder ${f.productName} at ${f.storeName} today.`,
        "",
        SIGN_OFF(f),
      ].join("\n"),
  },
  overdue: {
    variant: "overdue",
    subject: (f) => `Still stocked on ${f.productName}? A reminder from ${f.storeName}`,
    body: (f) =>
      [
        "Hello,",
        "",
        `${cadenceSentence(f)} Your usual reorder point was around ${formatUtcDate(f.dueAt)}.`,
        "",
        `If you are running low, you can reorder ${f.productName} at ${f.storeName} whenever you are ready. If your routine has changed, you can simply ignore this reminder.`,
        "",
        SIGN_OFF(f),
      ].join("\n"),
  },
};

/**
 * Pure: the three templates rendered with neutral placeholders, for review
 * and for the canary. The placeholders are the slot names in braces.
 */
export function renderTemplateSkeletons(): Record<
  ReplenishmentDraftVariant,
  { subject: string; body: string }
> {
  const placeholder: ReplenishmentDraftFacts = {
    storeName: "{store}",
    productName: "{product}",
    sku: "{sku}",
    cadenceDays: Number.NaN,
    lastPurchaseAt: "2026-01-01T00:00:00.000Z",
    dueAt: "2026-01-01T00:00:00.000Z",
    daysFromNow: 0,
    confidence: "low",
  };
  const out = {} as Record<ReplenishmentDraftVariant, { subject: string; body: string }>;
  for (const variant of DRAFT_VARIANTS) {
    const template = DRAFT_TEMPLATES[variant];
    out[variant] = {
      subject: template.subject(placeholder),
      body: template
        .body(placeholder)
        .replace(/about every NaN days/g, "about every {N} days")
        .replace(/January 1, 2026/g, "{due date}"),
    };
  }
  return out;
}

/** Why a draft wants a reviewer's eye before anyone decides anything about it. */
export type ReplenishmentDraftReviewFlag =
  /** The rendered text carries a term from the canary list, through the product or store name. */
  | "canary_term"
  /** The product is no longer listed in the store, so the name is a placeholder. */
  | "product_not_listed";

export type ReplenishmentDraft = {
  /** The key; never rendered into the text. */
  customerId: string;
  productId: string;
  variant: ReplenishmentDraftVariant;
  subject: string;
  body: string;
  facts: ReplenishmentDraftFacts;
  /** Canary terms found in the rendered text (through the product name); empty for a clean draft. */
  forbiddenTermsFound: string[];
  reviewFlags: ReplenishmentDraftReviewFlag[];
};

/** The text the worklist gives a product the store no longer lists (MKT-01). */
const PRODUCT_NOT_LISTED_NAME = "Product no longer listed";

/**
 * Pure: one draft from one worklist entry. The entry carries identifiers,
 * product name and SKU, dates and a cadence; nothing else is read.
 */
export function draftReplenishmentReminder(
  entry: ReplenishmentWorklistEntry,
  args: { storeName: string; now: Date },
): ReplenishmentDraft {
  const dueAt = new Date(entry.dueAt);
  const variant = chooseDraftVariant(dueAt, args.now);
  const facts: ReplenishmentDraftFacts = {
    storeName: args.storeName,
    productName: entry.productName,
    sku: entry.sku,
    cadenceDays: entry.medianGapDays,
    lastPurchaseAt: entry.lastPurchaseAt,
    dueAt: entry.dueAt,
    daysFromNow: daysFromNow(dueAt, args.now),
    confidence: entry.confidence,
  };
  const template = DRAFT_TEMPLATES[variant];
  const subject = template.subject(facts);
  const body = template.body(facts);
  const forbiddenTermsFound = findForbiddenTerms(`${subject}\n${body}`);
  const reviewFlags: ReplenishmentDraftReviewFlag[] = [];
  if (forbiddenTermsFound.length > 0) reviewFlags.push("canary_term");
  if (entry.productName === PRODUCT_NOT_LISTED_NAME) reviewFlags.push("product_not_listed");
  return {
    customerId: entry.customerId,
    productId: entry.productId,
    variant,
    subject,
    body,
    facts,
    forbiddenTermsFound,
    reviewFlags,
  };
}
