/**
 * The reconciliation run request (DAT-01e): an optional calendar month.
 * Pure, so the route's validation is unit-tested without a request.
 */
import { monthRange } from "@/lib/month-range";

import type { ReconciliationRange } from "./bigcommerce-dispatch";

export type ParsedReconciliationRequest = { range: ReconciliationRange | undefined };

export function parseReconciliationRequest(
  body: unknown,
  now: Date,
): ParsedReconciliationRequest | { error: string } {
  if (body == null) return { range: undefined };
  if (typeof body !== "object" || Array.isArray(body)) {
    return { error: "The request body must be a JSON object." };
  }
  const { month } = body as Record<string, unknown>;
  if (month === undefined || month === null || month === "") return { range: undefined };
  if (typeof month !== "string") return { error: "month must be a string like 2026-09." };
  const range = monthRange(month, now);
  if (!range)
    return { error: `month must be a past or current calendar month as YYYY-MM, not "${month}".` };
  return { range: { rangeStart: range.rangeStart, rangeEnd: range.rangeEnd, label: range.label } };
}
