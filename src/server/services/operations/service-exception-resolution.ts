/**
 * Resolution vocabulary for service-exception tasks (OPS-01b, December
 * 2026). A task created by "Assign action" is closed with one of these codes
 * and an optional note, so the baseline in `resolution-metrics.ts` can say
 * not only how long resolution took but how the cases ended. Pure: nothing
 * here reads or writes; the server action in the page directory does the
 * completion through the tasks service.
 *
 * The note is for the operator's own record ("supplier confirmed by phone,
 * ref 4471"); no customer name, email or address is expected in it and the
 * page says so. It is capped so the task's metadata stays small.
 */

export const RESOLUTION_CODES = [
  "shipped",
  "delivered",
  "supplier_confirmed",
  "payment_received",
  "refunded",
  "cancelled_by_customer",
  "exception_cleared",
  "other",
] as const;
export type ResolutionCode = (typeof RESOLUTION_CODES)[number];

export const RESOLUTION_CODE_LABELS: Record<ResolutionCode, string> = {
  shipped: "Shipped",
  delivered: "Delivered",
  supplier_confirmed: "Supplier confirmed",
  payment_received: "Payment received",
  refunded: "Refunded",
  cancelled_by_customer: "Cancelled by customer",
  exception_cleared: "Exception cleared",
  other: "Other (see note)",
};

export const RESOLUTION_NOTE_MAX_CHARS = 500;

/** The key under which the resolution sits in the task's `metadata` JSON. */
export const RESOLUTION_METADATA_KEY = "resolution";

/** What "Record resolution" stores in the task's metadata. */
export type TaskResolutionRecord = {
  code: ResolutionCode;
  note: string | null;
  /** ISO timestamp of the recording; `completedAt` on the task is the tasks service's own clock. */
  recordedAt: string;
  recordedById: string;
};

export type ResolutionInput = { code: ResolutionCode; note: string | null };

export type ResolutionInputResult =
  | { ok: true; value: ResolutionInput }
  | { ok: false; error: string };

export function isResolutionCode(value: string): value is ResolutionCode {
  return (RESOLUTION_CODES as readonly string[]).includes(value);
}

/**
 * Pure: validates the two form fields. The code must be in the fixed list;
 * the note is trimmed, an empty note becomes null, and a note over the cap
 * is refused rather than cut, so nothing the operator typed is lost silently.
 */
export function parseResolutionInput(raw: { code: string; note: string }): ResolutionInputResult {
  if (!isResolutionCode(raw.code)) {
    return { ok: false, error: "Unknown resolution code." };
  }
  const note = raw.note.trim();
  if (note.length > RESOLUTION_NOTE_MAX_CHARS) {
    return {
      ok: false,
      error: `The note is ${note.length} characters; the limit is ${RESOLUTION_NOTE_MAX_CHARS}.`,
    };
  }
  if (raw.code === "other" && note.length === 0) {
    return { ok: false, error: 'A note is required when the code is "other".' };
  }
  return { ok: true, value: { code: raw.code, note: note.length > 0 ? note : null } };
}
