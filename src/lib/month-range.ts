/**
 * Calendar-month ranges for the reconciliation run (DAT-01e, December 10,
 * 2026). Pure: no database, no clock of its own, safe to import from a
 * client component.
 *
 * Months are UTC until DAT-POL-5 decides the reporting timezone, so a month
 * runs from 00:00:00.000Z on its first day to 23:59:59.999Z on its last.
 * BigCommerce is asked for the same bounds (`min_date_created` and
 * `max_date_created`, inclusive), and the Command Center side filters
 * `orderDate` inclusively, so the two sides see the same orders.
 */

/** `YYYY-MM`. */
export const MONTH_KEY = /^(\d{4})-(0[1-9]|1[0-2])$/;

export type MonthRange = {
  /** `YYYY-MM`. */
  month: string;
  /** Human label, e.g. "September 2026". */
  label: string;
  rangeStart: Date;
  rangeEnd: Date;
};

/** The range for one month, or null when the key is malformed or lies in the future. */
export function monthRange(month: string, now: Date): MonthRange | null {
  const m = MONTH_KEY.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const rangeStart = new Date(Date.UTC(year, monthIndex, 1));
  if (rangeStart.getTime() > now.getTime()) return null;
  const rangeEnd = new Date(Date.UTC(year, monthIndex + 1, 1) - 1);
  return { month, label: monthLabel(rangeStart), rangeStart, rangeEnd };
}

/** "September 2026", in UTC. */
export function monthLabel(date: Date): string {
  return date.toLocaleDateString("en-CA", { month: "long", year: "numeric", timeZone: "UTC" });
}

/**
 * The `count` most recent months that have started, newest first, the current
 * (incomplete) one included and marked so a reader knows it is still open.
 */
export function recentMonths(now: Date, count = 12): { month: string; label: string }[] {
  const out: { month: string; label: string }[] = [];
  for (let i = 0; i < count; i += 1) {
    const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - i, 1));
    const month = `${first.getUTCFullYear()}-${String(first.getUTCMonth() + 1).padStart(2, "0")}`;
    out.push({
      month,
      label: i === 0 ? `${monthLabel(first)} (month to date)` : monthLabel(first),
    });
  }
  return out;
}
