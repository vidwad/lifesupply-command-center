/**
 * What the recommendation page says about currency (2026-12-31).
 */
import { describe, expect, it } from "vitest";

import { conversionNote } from "@/server/services/fx/convert";

import {
  evidenceRate,
  rateFromReason,
  recommendationCurrencyNote,
  USD_CONVERSION_SINCE,
} from "./recommendation-currency";

const RATE = { rate: 1.4434, rateDate: "2026-12-31", source: "Bank of Canada" };
const OLD_RATE = { rate: 1.38, rateDate: "2026-12-30", source: "Bank of Canada" };
const AFTER = new Date("2027-01-02T12:00:00Z");
const BEFORE = new Date("2026-12-20T12:00:00Z");
const USED = `Undercut by $0.01. Competitor price US$100.00 shown in CAD. ${conversionNote(RATE)}`;
const base = {
  runCurrency: null,
  hasUsd: true,
  reason: "Undercut by $0.01.",
  rateThen: null,
  rateReadFailed: false,
  createdAt: AFTER,
};

describe("the rate a recommendation used", () => {
  it("is read from its reason, note and all, ahead of any rate on record", () => {
    expect(rateFromReason(USED)).toEqual({ rate: 1.4434, note: conversionNote(RATE) });
    expect(evidenceRate(USED, OLD_RATE)?.rate).toBe(1.4434);
    expect(evidenceRate("No conversion.", OLD_RATE)?.rate).toBe(1.38);
    expect(evidenceRate(null, null)).toBeNull();
  });
});

describe("the page's currency line", () => {
  it("a CAD run with no US prices just says CAD", () => {
    expect(recommendationCurrencyNote({ ...base, hasUsd: false })?.text).toBe(
      "Prices are in Canadian dollars.",
    );
  });

  it("a converted recommendation names the rate its reason names", () => {
    const note = recommendationCurrencyNote({ ...base, reason: USED, rateThen: OLD_RATE });
    expect(note?.tone).toBe("info");
    expect(note?.text).toContain("were converted. Converted at 1 USD = 1.4434 CAD");
    expect(note?.text).not.toContain("1.38");
  });

  it("one calculated before conversion began warns that a US price may have been read as CAD", () => {
    const note = recommendationCurrencyNote({ ...base, createdAt: BEFORE });
    expect(note?.tone).toBe("warning");
    expect(note?.text).toMatch(/may have been used as if it were in Canadian dollars/);
    expect(note?.text).not.toMatch(/^Prices are in Canadian dollars/);
    expect(BEFORE < USD_CONVERSION_SINCE && AFTER > USD_CONVERSION_SINCE).toBe(true);
  });

  it("with a rate on record but none in the reason, no US price was used", () => {
    expect(recommendationCurrencyNote({ ...base, rateThen: RATE })?.text).toMatch(
      /No US-dollar price was used in this calculation.*1 USD = 1\.4434 CAD/,
    );
  });

  it("a failed read and a missing rate are told apart", () => {
    expect(recommendationCurrencyNote({ ...base, rateReadFailed: true })?.text).toMatch(
      /could not be read just now/,
    );
    expect(recommendationCurrencyNote(base)?.text).toMatch(
      /No current USD\/CAD rate was on record.*neither converted nor used/,
    );
  });

  it("a run priced in another currency is never called CAD", () => {
    expect(recommendationCurrencyNote({ ...base, runCurrency: "EUR" })?.text).toBe(
      "US-dollar prices are not converted for a run priced in EUR.",
    );
    expect(recommendationCurrencyNote({ ...base, runCurrency: "USD" })).toBeNull();
  });
});
