/**
 * Orders the store no longer returns: a read-only survey (DAT-01t, December
 * 11, 2026), the evidence for the owner's DAT-POL-9 decision.
 *
 * WHY THIS EXISTS. After the DAT-01j repair, lifetime order counts sat above
 * BigCommerce's by exactly the rows the December 10 full walks did not touch
 * (543 LifeSupply.ca, 162 WellmartMedical.com). Products have a retirement
 * rule (`store-removal.ts`); orders have none, so those rows keep counting.
 * Before the owner chooses a rule, this survey says what the rows are: it
 * asks the store about each one by id and sets that answer beside what is
 * stored here.
 *
 * WHAT IT CLASSIFIES. A candidate is a BigCommerce order of the store whose
 * row was last written before the store's latest successful full orders
 * walk began; a full walk upserts every order the list returns, so such a
 * row was not in the list. For each, the single-order read answers one of:
 *
 *   - `gone`: 404, the store has no order with that id;
 *   - `archived`: the store returns it with `is_deleted: true`;
 *   - `incomplete`: returned, not archived, status 0 (an unfinished checkout);
 *   - `listed`: returned, not archived, any other status. The list should
 *     have carried it, so this is a sync question, not a retirement one;
 *   - `different_order`: the store returns an order under that id whose
 *     creation time differs from the stored order date. BigCommerce ids
 *     repeat across stores, so this is another order, not an answer about
 *     the stored row (review finding F1 of PR #331);
 *   - `unreadable`: any other answer (network, 401, 429 after the retry).
 *
 * Independently of the store's answer it marks a row that is an exact copy
 * of another store's order (same BigCommerce id, order date and grand total
 * in a different store): the shape a pre-DAT-01j shared row leaves behind.
 *
 * SAFETY. Nothing here writes. The database reads are bounded selects; the
 * store reads are GETs of `/v2/orders/{id}`. Amounts are never printed:
 * the summary gives counts and shares, because the outputs are quoted into
 * this public repository's records.
 */
import { countsAsSale, type SaleRuleInput } from "@/server/services/orders/sale-rule";

export type StoreAnswer =
  | "gone"
  | "archived"
  | "incomplete"
  | "listed"
  | "different_order"
  | "unreadable";

export const STORE_ANSWERS: readonly StoreAnswer[] = [
  "gone",
  "archived",
  "incomplete",
  "listed",
  "different_order",
  "unreadable",
];

/** The stored order date is BigCommerce's `date_created`, to the second. */
export const SAME_ORDER_TOLERANCE_MS = 1000;

/** What the store said when asked for one order by id. */
export type StoreReading =
  | { kind: "not_found" }
  | { kind: "found"; statusId: number | null; isDeleted: boolean; createdAt: Date | null }
  | { kind: "failed"; status: number | "network" };

/** One candidate row as stored here, with the facts the survey reports on. */
export type Candidate = SaleRuleInput & {
  id: string;
  sourceId: string;
  orderDate: Date;
  customerLinked: boolean;
  /** True when another store holds the same BigCommerce id, date and total. */
  copyOfOtherStore: boolean;
};

export type SurveyedCandidate = Candidate & { answer: StoreAnswer };

/**
 * Pure: the store's answer for one order. `storedOrderDate` is the row's
 * `orderDate`; a returned order created at another time is another order.
 * A response without a creation time cannot be checked and is taken as the
 * same order.
 */
export function classifyReading(reading: StoreReading, storedOrderDate: Date): StoreAnswer {
  if (reading.kind === "not_found") return "gone";
  if (reading.kind === "failed") return "unreadable";
  if (
    reading.createdAt &&
    Math.abs(reading.createdAt.getTime() - storedOrderDate.getTime()) > SAME_ORDER_TOLERANCE_MS
  ) {
    return "different_order";
  }
  if (reading.isDeleted) return "archived";
  if (reading.statusId === 0) return "incomplete";
  return "listed";
}

/** Pure: a single-order response body to a reading. Unparseable is a failure. */
export function readingFromResponse(status: number | "network", body: string): StoreReading {
  if (status === 404) return { kind: "not_found" };
  if (status !== 200) return { kind: "failed", status };
  try {
    const parsed = JSON.parse(body) as {
      status_id?: unknown;
      is_deleted?: unknown;
      date_created?: unknown;
    };
    if (!parsed || typeof parsed !== "object") return { kind: "failed", status };
    const created =
      typeof parsed.date_created === "string" ? new Date(parsed.date_created).getTime() : NaN;
    return {
      kind: "found",
      statusId: typeof parsed.status_id === "number" ? parsed.status_id : null,
      isDeleted: parsed.is_deleted === true,
      createdAt: Number.isFinite(created) ? new Date(created) : null,
    };
  } catch {
    return { kind: "failed", status };
  }
}

/**
 * Pure: the ids of candidates that copy another store's order. `others` is
 * every row of other stores sharing a candidate's BigCommerce id; a copy
 * matches on id, order date and grand total (as strings, to the cent).
 */
export function copyKeys(
  others: readonly { sourceId: string | null; orderDate: Date; grandTotal: string }[],
): Set<string> {
  const keys = new Set<string>();
  for (const row of others) {
    if (row.sourceId) keys.add(copyKey(row.sourceId, row.orderDate, row.grandTotal));
  }
  return keys;
}

export function copyKey(sourceId: string, orderDate: Date, grandTotal: string): string {
  return `${sourceId}|${orderDate.toISOString()}|${Number(grandTotal).toFixed(2)}`;
}

export type AnswerRow = {
  answer: StoreAnswer;
  orders: number;
  sales: number;
  copies: number;
  linked: number;
};

export type StoreSurvey = {
  candidates: number;
  /** Candidates counted as sales under the sale rule today. */
  sales: number;
  copies: number;
  byAnswer: AnswerRow[];
  /** Calendar year (UTC) of the order date → candidates. Ascending. */
  byYear: { year: number; orders: number; sales: number }[];
  firstOrderDate: Date | null;
  lastOrderDate: Date | null;
};

/** Pure: the per-store summary. Answers with no candidate are still listed. */
export function summarise(rows: readonly SurveyedCandidate[]): StoreSurvey {
  const byAnswer = new Map<StoreAnswer, AnswerRow>(
    STORE_ANSWERS.map((answer) => [answer, { answer, orders: 0, sales: 0, copies: 0, linked: 0 }]),
  );
  const byYear = new Map<number, { year: number; orders: number; sales: number }>();
  let sales = 0;
  let copies = 0;
  let first: Date | null = null;
  let last: Date | null = null;
  for (const row of rows) {
    const sale = countsAsSale(row);
    const answerRow = byAnswer.get(row.answer);
    if (answerRow) {
      answerRow.orders += 1;
      if (sale) answerRow.sales += 1;
      if (row.copyOfOtherStore) answerRow.copies += 1;
      if (row.customerLinked) answerRow.linked += 1;
    }
    const year = row.orderDate.getUTCFullYear();
    const yearRow = byYear.get(year) ?? { year, orders: 0, sales: 0 };
    yearRow.orders += 1;
    if (sale) yearRow.sales += 1;
    byYear.set(year, yearRow);
    if (sale) sales += 1;
    if (row.copyOfOtherStore) copies += 1;
    if (!first || row.orderDate < first) first = row.orderDate;
    if (!last || row.orderDate > last) last = row.orderDate;
  }
  return {
    candidates: rows.length,
    sales,
    copies,
    byAnswer: [...byAnswer.values()],
    byYear: [...byYear.values()].sort((a, b) => a.year - b.year),
    firstOrderDate: first,
    lastOrderDate: last,
  };
}

/**
 * Pure: the lifetime order excess (Command Center minus BigCommerce) from a
 * reconciliation report's metrics, or null when the report does not carry it.
 */
export function lifetimeOrderExcess(metrics: unknown): number | null {
  if (!Array.isArray(metrics)) return null;
  for (const m of metrics) {
    if (!m || typeof m !== "object") continue;
    const { metric, ccValue, bcValue } = m as Record<string, unknown>;
    if (metric !== "orders.lifetime.count") continue;
    const cc = Number(ccValue);
    const bc = Number(bcValue);
    return Number.isFinite(cc) && Number.isFinite(bc) ? cc - bc : null;
  }
  return null;
}

/**
 * Pure: whether the candidates account for the reconciliation's lifetime
 * excess. Another writer (the six-hourly delay sweep, the customer relink)
 * can bump `updatedAt` on a row the walk never returned, which hides it from
 * the survey (review finding F2 of PR #331); a mismatch says so.
 */
export function excessLine(
  candidates: number,
  excess: number | null,
  reportAt: Date | null,
): string {
  if (excess === null || !reportAt) {
    return "  check: no reconciliation report with lifetime orders; candidates not tied to one.";
  }
  const at = reportAt.toISOString();
  if (excess === candidates) {
    return `  check: candidates equal the lifetime order excess of the reconciliation of ${at} (${excess}).`;
  }
  return (
    `  check: candidates (${candidates}) differ from the lifetime order excess of the reconciliation of ${at}` +
    ` (${excess}); rows touched by another writer after the walk, or store changes since, are not in this survey.`
  );
}

/** Pure: the summary as printable lines. Counts only, never amounts. */
export function formatSurvey(
  storeName: string,
  walkStartedAt: Date,
  survey: StoreSurvey,
): string[] {
  const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");
  const lines = [
    `${storeName}: ${survey.candidates} order(s) not returned by the full walk of ${walkStartedAt.toISOString()}` +
      ` (order dates ${day(survey.firstOrderDate)} to ${day(survey.lastOrderDate)});` +
      ` ${survey.sales} count as sales today; ${survey.copies} copy another store's order.`,
    "  store answer     orders  sales  copies  customer-linked",
  ];
  for (const row of survey.byAnswer) {
    lines.push(
      `  ${row.answer.padEnd(15)}  ${String(row.orders).padStart(6)}  ${String(row.sales).padStart(5)}` +
        `  ${String(row.copies).padStart(6)}  ${String(row.linked).padStart(15)}`,
    );
  }
  if (survey.byYear.length > 0) {
    lines.push(
      "  by order year: " +
        survey.byYear.map((y) => `${y.year} ${y.orders} (${y.sales} sales)`).join("; "),
    );
  }
  return lines;
}
