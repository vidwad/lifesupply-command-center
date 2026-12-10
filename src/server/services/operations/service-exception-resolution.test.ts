import { describe, expect, it } from "vitest";

import {
  isResolutionCode,
  parseResolutionInput,
  RESOLUTION_CODE_LABELS,
  RESOLUTION_CODES,
  RESOLUTION_NOTE_MAX_CHARS,
} from "./service-exception-resolution";

describe("resolution codes", () => {
  it("is the fixed list, each with a label", () => {
    expect(RESOLUTION_CODES).toEqual([
      "shipped",
      "delivered",
      "supplier_confirmed",
      "payment_received",
      "refunded",
      "cancelled_by_customer",
      "exception_cleared",
      "other",
    ]);
    for (const code of RESOLUTION_CODES) expect(RESOLUTION_CODE_LABELS[code]).toBeTruthy();
    expect(isResolutionCode("shipped")).toBe(true);
    expect(isResolutionCode("Shipped")).toBe(false);
    expect(isResolutionCode("")).toBe(false);
  });
});

describe("parseResolutionInput", () => {
  it("accepts a code with a trimmed note, and an empty note as null", () => {
    expect(
      parseResolutionInput({ code: "delivered", note: "  signed for at reception  " }),
    ).toEqual({
      ok: true,
      value: { code: "delivered", note: "signed for at reception" },
    });
    expect(parseResolutionInput({ code: "shipped", note: "   " })).toEqual({
      ok: true,
      value: { code: "shipped", note: null },
    });
  });

  it("refuses an unknown code before looking at the note", () => {
    expect(parseResolutionInput({ code: "lost", note: "x".repeat(10_000) })).toEqual({
      ok: false,
      error: "Unknown resolution code.",
    });
  });

  it("refuses a note over the cap rather than cutting it", () => {
    expect(RESOLUTION_NOTE_MAX_CHARS).toBe(500);
    expect(parseResolutionInput({ code: "shipped", note: "x".repeat(500) }).ok).toBe(true);
    expect(parseResolutionInput({ code: "shipped", note: `${"x".repeat(501)}` })).toEqual({
      ok: false,
      error: "The note is 501 characters; the limit is 500.",
    });
    // Whitespace around the note does not count.
    expect(parseResolutionInput({ code: "shipped", note: `  ${"x".repeat(500)}  ` }).ok).toBe(true);
  });

  it('requires a note for "other"', () => {
    expect(parseResolutionInput({ code: "other", note: "" })).toEqual({
      ok: false,
      error: 'A note is required when the code is "other".',
    });
    expect(parseResolutionInput({ code: "other", note: "store credit issued" }).ok).toBe(true);
  });
});
