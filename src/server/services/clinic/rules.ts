/**
 * Clinic supply lists and reorder drafts: the rules, with no database and no
 * network (CLN-02, docs/90-day-program/work-packages/CLN-01.md).
 *
 * A draft is a request kept inside the Command Center. Nothing in this
 * module places an order, changes a price or reaches a store.
 */

export const CLINIC_APPROVAL_TYPE = "clinic_reorder_draft";
export const CLINIC_APPROVAL_ENTITY = "ReorderDraft";

export const MAX_LIST_LINES = 200;
export const MAX_QUANTITY = 9_999;
export const MAX_CABINET_COUNT = 99_999;
export const MAX_NAME_CHARS = 80;
export const MAX_NOTES_CHARS = 500;
export const MIN_SEARCH_CHARS = 3;
export const SEARCH_RESULTS = 12;

/** Shown beside the one free-text field on a draft. */
export const NOTES_EXCLUSION_LABEL =
  "Delivery and ordering notes only. Do not enter patient information.";

/** Shown beside every other field a person types words into. */
export const TYPED_TEXT_EXCLUSION_LABEL = "Do not enter patient information.";

export type PriceSource = "list_unverified" | "term";

export const PRICE_SOURCE_LABELS: Record<PriceSource, string> = {
  list_unverified: "List price, account price not verified",
  term: "Account price",
};

export const priceSourceLabel = (value: string): string =>
  PRICE_SOURCE_LABELS[value as PriceSource] ?? PRICE_SOURCE_LABELS.list_unverified;

export type DraftStatus =
  | "draft"
  | "submitted"
  | "approved"
  | "returned"
  | "placed"
  | "acknowledged"
  | "cancelled";

export const DRAFT_STATUS_LABELS: Record<DraftStatus, string> = {
  draft: "Draft",
  submitted: "Waiting for review",
  approved: "Approved",
  returned: "Returned",
  placed: "Order placed",
  acknowledged: "Delivery acknowledged",
  cancelled: "Cancelled",
};

export const DRAFT_KIND_LABELS: Record<"order" | "quote", string> = {
  order: "Reorder",
  quote: "Quote request",
};

/** A draft can be changed only before it is submitted, or after it comes back. */
export const EDITABLE_STATUSES: readonly DraftStatus[] = ["draft", "returned"];

export const isEditable = (status: string): boolean =>
  (EDITABLE_STATUSES as readonly string[]).includes(status);

/** A message meant for the person at the screen. */
export class ClinicValidationError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ClinicValidationError";
  }
}

/** Refused because of who is asking. Pages answer it as "not found". */
export class ClinicAccessError extends Error {
  constructor(message = "You do not have access to that clinic account.") {
    super(message);
    this.name = "ClinicAccessError";
  }
}

const WHOLE_NUMBER = /^\d{1,6}$/;

/** A whole number from 1 to the limit, or null. */
export function parseQuantity(value: unknown): number | null {
  const text = String(value ?? "").trim();
  if (!WHOLE_NUMBER.test(text)) return null;
  const parsed = Number(text);
  return parsed >= 1 && parsed <= MAX_QUANTITY ? parsed : null;
}

/**
 * A count a person typed after looking at a shelf. Blank means "not
 * counted" (null); anything that is not a whole number in range is
 * rejected (undefined).
 */
export function parseCabinetCount(value: unknown): number | null | undefined {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  if (!WHOLE_NUMBER.test(text)) return undefined;
  const parsed = Number(text);
  return parsed <= MAX_CABINET_COUNT ? parsed : undefined;
}

/** Trimmed, single-spaced text within a limit, or null when empty or too long. */
export function cleanName(value: unknown): string | null {
  const text = String(value ?? "")
    .replace(/\s+/g, " ")
    .trim();
  return text.length >= 1 && text.length <= MAX_NAME_CHARS ? text : null;
}

/** Notes: empty becomes null; too long is rejected (undefined). */
export function cleanNotes(value: unknown): string | null | undefined {
  const text = String(value ?? "").trim();
  if (text === "") return null;
  return text.length <= MAX_NOTES_CHARS ? text : undefined;
}

export type SubmitLine = {
  sku: string;
  productName: string;
  requestedQty: number;
  /** False when the listing or its variant is no longer in the catalogue. */
  available: boolean;
};

/** Why a draft cannot be submitted as it stands; empty when it can. */
export function submitProblems(lines: SubmitLine[]): string[] {
  if (lines.length === 0) return ["This draft has no lines."];
  const problems: string[] = [];
  for (const line of lines) {
    if (!line.available) {
      problems.push(
        `${line.sku} (${line.productName}) is no longer in the catalogue. Remove the line before submitting.`,
      );
    } else if (parseQuantity(line.requestedQty) == null) {
      problems.push(
        `${line.sku} (${line.productName}) needs a quantity from 1 to ${MAX_QUANTITY}.`,
      );
    }
  }
  return problems;
}

/** The draft's total at the prices recorded on its lines, in cents-safe steps. */
export function draftTotal(lines: { requestedQty: number; unitPrice: number }[]): number {
  const cents = lines.reduce(
    (sum, line) => sum + Math.round(line.unitPrice * 100) * line.requestedQty,
    0,
  );
  return cents / 100;
}
