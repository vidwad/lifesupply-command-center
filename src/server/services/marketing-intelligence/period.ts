/**
 * The Marketing Intelligence period filter (MI-01b). Pure.
 *
 * Days are inclusive, written YYYY-MM-DD, and end yesterday (UTC): today is
 * never complete, in the store's orders or in a platform's export, so a
 * preset never includes it. A custom period may include today and is then
 * marked incomplete. A period is at most 366 days, so no request reads a
 * store's whole history.
 */
export const PERIOD_PRESETS = {
  "7d": "Last 7 days",
  "30d": "Last 30 days",
  "90d": "Last 90 days",
  mtd: "Month to date",
  "prior-month": "Prior month",
  ytd: "Year to date",
  "12m": "Trailing 12 months",
  custom: "Custom",
} as const;
export type PeriodPreset = keyof typeof PERIOD_PRESETS;

export const MAX_PERIOD_DAYS = 366;
const DAY_MS = 86_400_000;

const iso = (d: Date) => d.toISOString().slice(0, 10);

/** A real calendar day written YYYY-MM-DD (2026-02-31 is not one). */
export function isIsoDay(s: string | undefined): s is string {
  if (!s || !/^\d{4}-\d{2}-\d{2}$/.test(s)) return false;
  const t = Date.parse(s + "T00:00:00Z");
  return !Number.isNaN(t) && iso(new Date(t)) === s;
}

export type Period = { preset: PeriodPreset; from: string; to: string; incomplete: boolean };

export function resolvePeriod(
  params: { period?: string; from?: string; to?: string },
  now: Date,
): Period {
  const today = iso(now);
  const yesterday = iso(new Date(now.getTime() - DAY_MS));
  const daysBefore = (end: string, n: number) =>
    iso(new Date(Date.parse(end + "T00:00:00Z") - n * DAY_MS));
  const preset: PeriodPreset =
    params.period && Object.hasOwn(PERIOD_PRESETS, params.period)
      ? (params.period as PeriodPreset)
      : "30d";
  let from: string;
  let to = yesterday;
  switch (preset) {
    case "7d":
      from = daysBefore(yesterday, 6);
      break;
    case "90d":
      from = daysBefore(yesterday, 89);
      break;
    case "mtd":
      from = yesterday.slice(0, 8) + "01";
      break;
    case "prior-month": {
      const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      from = iso(first);
      to = iso(last);
      break;
    }
    case "ytd":
      from = yesterday.slice(0, 4) + "-01-01";
      break;
    case "12m":
      from = daysBefore(yesterday, 364);
      break;
    case "custom": {
      if (!isIsoDay(params.from) || !isIsoDay(params.to) || params.from > params.to) {
        return resolvePeriod({ period: "30d" }, now);
      }
      to = params.to > today ? today : params.to;
      from = params.from > to ? to : params.from;
      // No more than MAX_PERIOD_DAYS, counted back from the end.
      const earliest = daysBefore(to, MAX_PERIOD_DAYS - 1);
      if (from < earliest) from = earliest;
      return { preset, from, to, incomplete: to >= today };
    }
    default:
      from = daysBefore(yesterday, 29);
  }
  return { preset, from, to, incomplete: false };
}
