/**
 * What the recommendation page says about currency (owner instruction,
 * 2026-12-31). Pure: no database, no network.
 *
 * The rate a recommendation used is the one its reason names, written when it
 * was calculated; only when the reason names none is the rate on record at the
 * time looked up, and then only to show US prices in CAD for reference.
 */
import { conversionNote, type UsdCadRate } from "@/server/services/fx/convert";

/** When pricing recommendations began converting US prices (PR #408 deployed). */
export const USD_CONVERSION_SINCE = new Date("2027-01-01T06:00:00Z");

export type EvidenceRate = { rate: number; note: string };

/** The rate a recommendation's reason says it used, with that very note. */
export function rateFromReason(reason: string | null | undefined): EvidenceRate | null {
  const match = reason?.match(/Converted at 1 USD = (\d+(?:\.\d+)?) CAD \([^)]*\)\./);
  if (!match) return null;
  const rate = Number(match[1]);
  return rate > 0 ? { rate, note: match[0] } : null;
}

export function evidenceRate(
  reason: string | null | undefined,
  rateThen: UsdCadRate | null,
): EvidenceRate | null {
  return (
    rateFromReason(reason) ??
    (rateThen ? { rate: rateThen.rate, note: conversionNote(rateThen) } : null)
  );
}

export type CurrencyNote = { tone: "info" | "warning"; text: string } | null;

export function recommendationCurrencyNote(args: {
  runCurrency: string | null;
  hasUsd: boolean;
  reason: string | null | undefined;
  rateThen: UsdCadRate | null;
  rateReadFailed: boolean;
  createdAt: Date;
}): CurrencyNote {
  const run = args.runCurrency?.trim().toUpperCase() ?? null;
  if (run != null && run !== "CAD") {
    return args.hasUsd && run !== "USD"
      ? { tone: "info", text: `US-dollar prices are not converted for a run priced in ${run}.` }
      : null;
  }
  const cad = "Prices are in Canadian dollars.";
  if (!args.hasUsd) return { tone: "info", text: cad };
  const used = rateFromReason(args.reason);
  if (used) {
    return {
      tone: "info",
      text: `${cad} US-dollar competitor prices were converted. ${used.note}`,
    };
  }
  if (args.createdAt < USD_CONVERSION_SINCE) {
    return {
      tone: "warning",
      text: "Calculated before US-dollar prices were converted: a US-dollar competitor price may have been used as if it were in Canadian dollars. Generate the recommendation again before approving.",
    };
  }
  if (args.rateThen) {
    return {
      tone: "info",
      text: `${cad} No US-dollar price was used in this calculation; they are shown in CAD for reference. ${conversionNote(args.rateThen)}`,
    };
  }
  if (args.rateReadFailed) {
    return {
      tone: "info",
      text: `${cad} The USD/CAD rate could not be read just now, so US-dollar prices are shown as listed.`,
    };
  }
  return {
    tone: "info",
    text: `${cad} No current USD/CAD rate was on record when this was calculated, so US-dollar prices were neither converted nor used; they are shown as listed.`,
  };
}
