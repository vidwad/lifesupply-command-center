/**
 * The Marketing Intelligence period filter (MI-01b). Pure.
 *
 * Days are inclusive, written YYYY-MM-DD. "Today" is the caller's UTC day;
 * a period that includes today is incomplete, and the page says so.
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

const iso = (d: Date) => d.toISOString().slice(0, 10);
const isIso = (s: string | undefined): s is string =>
  !!s && /^\d{4}-\d{2}-\d{2}$/.test(s) && !Number.isNaN(Date.parse(s + "T00:00:00Z"));

export type Period = { preset: PeriodPreset; from: string; to: string; incomplete: boolean };

export function resolvePeriod(
  params: { period?: string; from?: string; to?: string },
  now: Date,
): Period {
  const today = iso(now);
  const daysAgo = (n: number) => iso(new Date(now.getTime() - n * 86_400_000));
  const preset = (
    params.period && params.period in PERIOD_PRESETS ? params.period : "30d"
  ) as PeriodPreset;
  let from: string;
  let to = today;
  switch (preset) {
    case "7d":
      from = daysAgo(6);
      break;
    case "90d":
      from = daysAgo(89);
      break;
    case "mtd":
      from = today.slice(0, 8) + "01";
      break;
    case "prior-month": {
      const first = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
      const last = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
      from = iso(first);
      to = iso(last);
      break;
    }
    case "ytd":
      from = today.slice(0, 4) + "-01-01";
      break;
    case "12m":
      from = daysAgo(364);
      break;
    case "custom":
      if (isIso(params.from) && isIso(params.to) && params.from <= params.to) {
        from = params.from;
        to = params.to > today ? today : params.to;
        if (from > to) from = to;
        break;
      }
      return resolvePeriod({ period: "30d" }, now);
    default:
      from = daysAgo(29);
  }
  return { preset, from, to, incomplete: to >= today };
}
