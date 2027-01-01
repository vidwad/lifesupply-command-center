/**
 * Converting prices to Canadian dollars for comparison and reporting (owner
 * decision, 2026-12-31): every US-dollar price is converted to CAD, the
 * original price is shown beside it, and the rate is named in small print
 * wherever a conversion was made. Pure.
 *
 * Only USD is converted. A price in another currency (EUR, GBP, AUD) is left
 * out of CAD comparisons and labelled as such, as before.
 */

export type UsdCadRate = {
  /** Canadian dollars per US dollar. */
  rate: number;
  /** The business day the rate is for, YYYY-MM-DD. */
  rateDate: string;
  source: string;
};

export type CadAmount = {
  /** The amount in CAD, rounded to the cent. */
  cad: number;
  /** The price as the seller listed it, when it was converted. */
  original: { amount: number; currency: "USD" } | null;
};

const round2 = (value: number): number => Math.round(value * 100) / 100;

/**
 * The amount in CAD, or null when it cannot be: a currency other than CAD or
 * USD, or USD with no rate on record.
 */
export function toCad(
  amount: number | null | undefined,
  currency: string | null | undefined,
  rate: UsdCadRate | null,
): CadAmount | null {
  if (amount == null || !Number.isFinite(amount)) return null;
  const code = (currency ?? "").trim().toUpperCase();
  if (code === "CAD") return { cad: amount, original: null };
  if (code === "USD" && rate)
    return { cad: round2(amount * rate.rate), original: { amount, currency: "USD" } };
  return null;
}

/** Whether a currency can be brought into a CAD comparison with this rate. */
export function convertibleToCad(
  currency: string | null | undefined,
  rate: UsdCadRate | null,
): boolean {
  const code = (currency ?? "").trim().toUpperCase();
  return code === "CAD" || (code === "USD" && rate != null);
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

/** "Dec 31, 2026" from "2026-12-31". */
export function formatRateDate(rateDate: string): string {
  const [year, month, day] = rateDate.split("-").map(Number);
  return `${MONTHS[(month ?? 1) - 1] ?? ""} ${String(day)}, ${String(year)}`;
}

/** The small print shown wherever a price was converted. */
export function conversionNote(rate: UsdCadRate): string {
  return `Converted at 1 USD = ${rate.rate.toFixed(4)} CAD (${rate.source}, ${formatRateDate(rate.rateDate)}).`;
}

/** Shown where US-dollar prices exist but no rate is on record. */
export const NO_RATE_NOTE = "US-dollar prices are not converted: no USD/CAD rate is on record yet.";

/** A rate older than this is not used to set a price (recommendations). */
export const MAX_RATE_AGE_DAYS = 7;

/** Pure: the rate, or null when it is older than `maxAgeDays` on `now`. */
export function freshRate(
  rate: UsdCadRate | null,
  now: Date,
  maxAgeDays = MAX_RATE_AGE_DAYS,
): UsdCadRate | null {
  if (!rate) return null;
  const ageMs = now.getTime() - Date.parse(rate.rateDate + "T00:00:00Z");
  return ageMs <= maxAgeDays * 86_400_000 ? rate : null;
}
