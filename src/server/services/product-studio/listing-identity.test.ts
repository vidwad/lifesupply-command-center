/**
 * The publish identity guard (DAT-01j): the live listing must look like the
 * product a project was started from. The pairs below are production
 * listings: the six failures received another store's product content before
 * the store-scoped keys landed; the passes are ordinary publishes.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { listingMatchesProject } from "./listing-identity";

describe("listingMatchesProject", () => {
  it("refuses the six listings that received another product's content", () => {
    const wrong: [string, string][] = [
      [
        "AMG - AMG 570-584 - EA/1 SPLINTER FORCEPS, FINE, 4IN, STAINLESS",
        "JOBST Opaque Thigh High Compression Stockings",
      ],
      [
        "Wenzelite KA3200S-2GWP Nimbo with Seat Medium Wizard Purple",
        "Avanos Tuohy Epidural Needle 20G x 6.0in",
      ],
      [
        "COL 12036 - BX/10 BRAVA WIDE ADHESIVE PROTECTIVE RINGS 18MM",
        "PolyMem Shapes #8 Oval Dressing",
      ],
      [
        "ROHO 1011LPC LOW PROFILE SINGLE COMPARTMENT CUSHION 18'' X 20''",
        "Ensure High Protein 12 g Chocolate 6 x 235 mL",
      ],
      [
        "SECA 354 - EA/1 DIGITAL BABY AND INFANT CONVERTIBLE SCALE 44LB",
        "Labstix Reagent Strips 100 strips",
      ],
      [
        "Dynarex - DYN 1218 - BX/250 ORAL SWABSTICKS, UNFLAVOURED",
        "Terumo Surshield Safety Winged Blood Collection Set 25G",
      ],
    ];
    for (const [live, recorded] of wrong) {
      expect(listingMatchesProject(live, recorded).ok, live).toBe(false);
    }
  });

  it("passes a listing whose name is the recorded one, or close to it", () => {
    const name = "Drive 14700 Fall Mat 72 x 30 x 2in 1/ea";
    expect(listingMatchesProject(name, name)).toEqual({ ok: true, words: 4, matched: 4 });
    expect(
      listingMatchesProject(
        'Rapid Aid 31246-50 INSTANT PACK COLD 4"x6", Case of 50',
        'CASE - Rapid Aid INSTANT PACK COLD 4"x6", Case of 50',
      ).ok,
    ).toBe(true);
  });

  it("passes at exactly half, fails below it", () => {
    expect(listingMatchesProject("alpha beta gamma delta", "alpha beta").ok).toBe(true);
    expect(listingMatchesProject("alpha beta gamma delta", "alpha").ok).toBe(false);
  });

  it("ignores short and numeric-only words, and passes a name with nothing to judge", () => {
    expect(listingMatchesProject("12 x 30 ml", "something else")).toEqual({
      ok: true,
      words: 0,
      matched: 0,
    });
    expect(listingMatchesProject(null, "anything").ok).toBe(true);
    expect(listingMatchesProject("Glove", null).ok).toBe(false);
  });
});

describe("the guard sits before every write", () => {
  it("publish.ts checks the identity after the live read and before the first BigCommerce write", () => {
    const source = readFileSync(join(__dirname, "publish.ts"), "utf8");
    const check = source.indexOf("listingMatchesProject(before.snapshot.name, row.title)");
    const read = source.indexOf("await readBigCommerceProductContent(");
    expect(check).toBeGreaterThan(read);
    for (const write of [
      "await uploadBigCommerceProductImage(",
      "await updateBigCommerceProductImage(",
      "await writeBigCommerceProductDescription(",
    ]) {
      const at = source.indexOf(write);
      expect(at, write).toBeGreaterThan(check);
    }
    expect(source).toContain('reason: "listing_identity_mismatch"');
  });
});
