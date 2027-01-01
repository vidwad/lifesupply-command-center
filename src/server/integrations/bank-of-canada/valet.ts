/**
 * The Bank of Canada's Valet API, read-only (owner decision, 2026-12-31:
 * US-dollar prices are converted to Canadian dollars with the Bank of
 * Canada's daily rate). One public GET, no credentials, nothing of ours sent.
 * Series FXUSDCAD is the daily average exchange rate: Canadian dollars per US
 * dollar, published on business days.
 */

export const VALET_USD_CAD_URL = "https://www.bankofcanada.ca/valet/observations/FXUSDCAD/json";
export const BANK_OF_CANADA = "Bank of Canada";

export type RateObservation = { date: string; rate: number };

/** Pure: the observations in a Valet response, valid ones only. */
export function parseUsdCadObservations(body: unknown): RateObservation[] {
  const rows = (body as { observations?: unknown } | null)?.observations;
  if (!Array.isArray(rows)) return [];
  const out: RateObservation[] = [];
  for (const row of rows) {
    const date = (row as { d?: unknown })?.d;
    const value = (row as { FXUSDCAD?: { v?: unknown } })?.FXUSDCAD?.v;
    const rate = typeof value === "string" ? Number(value) : NaN;
    // A plausible daily rate only: anything else is refused, not stored.
    if (typeof date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(date) && rate > 0.5 && rate < 3) {
      out.push({ date, rate });
    }
  }
  return out;
}

export async function fetchUsdCadObservations(recent = 10): Promise<RateObservation[]> {
  const response = await fetch(`${VALET_USD_CAD_URL}?recent=${String(recent)}`, {
    signal: AbortSignal.timeout(20_000),
    headers: { Accept: "application/json" },
    cache: "no-store",
  });
  if (!response.ok) {
    throw new Error(`The Bank of Canada answered ${String(response.status)} for the USD/CAD rate.`);
  }
  const observations = parseUsdCadObservations(await response.json());
  // An answer with no usable rate means the response changed shape: fail
  // loudly rather than store nothing and go on using an ageing rate.
  if (observations.length === 0) {
    throw new Error("The Bank of Canada's answer held no usable USD/CAD rate.");
  }
  return observations;
}
