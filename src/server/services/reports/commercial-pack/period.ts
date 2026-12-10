/**
 * Calendar months in the pack's timezone (RPT-01b). UTC is what every query
 * uses today; America/Toronto is the lead's recommendation under DAT-POL-5.
 * The bounds are UTC instants: inclusive start, exclusive end, so the
 * queries read `orderDate >= start AND orderDate < end`.
 */
import { MONTH_KEY, monthLabel } from "@/lib/month-range";

import type { PackPeriod, PackTimezone } from "./contract";

/** The UTC instant of local midnight at the start of `year-month-01` in `timezone`. */
export function localMonthStart(year: number, monthIndex: number, timezone: PackTimezone): Date {
  const guess = Date.UTC(year, monthIndex, 1);
  if (timezone === "UTC") return new Date(guess);
  // Offset of the zone at the guessed instant, then correct once more in
  // case the offset itself changes at the boundary (a DST switch at
  // midnight does not happen in Toronto, but the second pass is cheap).
  let instant = guess;
  for (let i = 0; i < 2; i += 1) {
    instant = guess - offsetMs(new Date(instant), timezone);
  }
  return new Date(instant);
}

/** Milliseconds the zone is ahead of UTC at `at` (negative west of UTC). */
function offsetMs(at: Date, timezone: PackTimezone): number {
  const parts = new Intl.DateTimeFormat("en-CA", {
    timeZone: timezone,
    hourCycle: "h23",
    year: "numeric",
    month: "2-digit",
    day: "2-digit",
    hour: "2-digit",
    minute: "2-digit",
    second: "2-digit",
  }).formatToParts(at);
  const get = (type: string) => Number(parts.find((p) => p.type === type)?.value ?? "0");
  const asUtc = Date.UTC(
    get("year"),
    get("month") - 1,
    get("day"),
    get("hour"),
    get("minute"),
    get("second"),
  );
  return asUtc - at.getTime();
}

/** The pack period for `YYYY-MM`, or null when malformed or after `now`'s month. */
export function packPeriod(
  month: string,
  timezone: PackTimezone,
  now: Date,
  currency = "CAD",
): PackPeriod | null {
  const m = MONTH_KEY.exec(month);
  if (!m) return null;
  const year = Number(m[1]);
  const monthIndex = Number(m[2]) - 1;
  const rangeStart = localMonthStart(year, monthIndex, timezone);
  if (rangeStart.getTime() > now.getTime()) return null;
  const rangeEnd = localMonthStart(year, monthIndex + 1, timezone);
  return {
    month,
    label: monthLabel(new Date(Date.UTC(year, monthIndex, 1))),
    timezone,
    rangeStart: rangeStart.toISOString(),
    rangeEnd: rangeEnd.toISOString(),
    currency,
  };
}

/** `YYYY-MM` shifted by `months` (negative for earlier). */
export function shiftMonth(month: string, months: number): string {
  const m = MONTH_KEY.exec(month);
  if (!m) throw new Error(`Not a month: ${month}`);
  const d = new Date(Date.UTC(Number(m[1]), Number(m[2]) - 1 + months, 1));
  return `${d.getUTCFullYear()}-${String(d.getUTCMonth() + 1).padStart(2, "0")}`;
}
