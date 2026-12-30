import { describe, expect, it } from "vitest";

import {
  mentionsPrice,
  noteForReader,
  projectWithoutPricing,
  reportWithoutPricing,
  warningsForReader,
} from "./market-access";
import type { ProductStudioReport, ProjectReport } from "./report";

function project(): ProjectReport {
  return {
    id: "p1",
    title: "Digital thermometer",
    shortDescription: "",
    status: "approved",
    createdAt: new Date("2026-12-01T00:00:00Z"),
    updatedAt: new Date("2026-12-02T00:00:00Z"),
    createdBy: null,
    batchId: null,
    product: { name: "Thermometer", sku: "T-1", store: "Store A", bigCommerceId: "10" },
    identity: {
      brand: "Brand",
      model: "M1",
      confidence: 0.9,
      mode: "new",
      identifiers: [],
      conditionNotes: [],
    },
    description: [],
    keyDetails: ["Pack of 12"],
    market: {
      currency: "CAD",
      low: 10,
      high: 30,
      median: 20,
      basis: "New units, CAD",
      observationCount: 2,
      observations: [
        { seller: "Seller A", price: 10, currency: "CAD", condition: "new" },
        { seller: "Seller B", price: 30, currency: "CAD", condition: "new" },
      ],
      store: {
        storeName: "Store A",
        currency: "CAD",
        price: 25,
        cost: 12,
        margin: 0.52,
        position: "within",
        vsMedian: 0.25,
        cheaperSellers: 1,
        observedSellers: 2,
      },
    },
    sources: [{ seller: "Seller A", title: null, url: "https://example.com/a" }],
    sourcePhotos: [],
    sourcePhotoCount: 0,
    sourcePhotosPending: 0,
    compositions: [],
    publishing: { descriptionUploadApproved: false, descriptionPublishedAt: null, history: [] },
    warnings: ["Model number not printed on the box.", "One seller asks $95, an outlier."],
    counts: { sourceCount: 1, approvedSlots: 0, publishedSlots: 0 },
  };
}

describe("mentionsPrice", () => {
  it("finds amounts with a currency sign, code or word", () => {
    for (const text of [
      "asks $95",
      "C$12.50 at one seller",
      "about 40 dollars",
      "listed at 1,200 CAD",
      "USD 18 shipped",
      "€9 in Europe",
    ]) {
      expect(mentionsPrice(text), text).toBe(true);
    }
  });

  it("leaves bare numbers alone", () => {
    for (const text of ["Pack of 12", "Model 300 only", "Two sellers disagree on size", ""]) {
      expect(mentionsPrice(text), text).toBe(false);
    }
    expect(mentionsPrice(null)).toBe(false);
  });
});

describe("warningsForReader and noteForReader", () => {
  it("withholds only the warnings that name an amount", () => {
    const warnings = project().warnings;
    expect(warningsForReader(warnings, true)).toEqual({ shown: warnings, withheld: 0 });
    expect(warningsForReader(warnings, false)).toEqual({
      shown: ["Model number not printed on the box."],
      withheld: 1,
    });
  });

  it("drops a note that names an amount for a reader without pricing.view", () => {
    expect(noteForReader("Ships from Ontario", false)).toBe("Ships from Ontario");
    expect(noteForReader("Lowest at $12", false)).toBeNull();
    expect(noteForReader("Lowest at $12", true)).toBe("Lowest at $12");
    expect(noteForReader(null, true)).toBeNull();
  });
});

describe("projectWithoutPricing", () => {
  it("removes every market figure, the cost and margin, and keeps the store's own price", () => {
    const stripped = projectWithoutPricing(project());
    expect(stripped.market).toMatchObject({
      low: null,
      high: null,
      median: null,
      basis: null,
      observationCount: 0,
      observations: [],
    });
    expect(stripped.market.store).toEqual({
      storeName: "Store A",
      currency: "CAD",
      price: 25,
      cost: null,
      margin: null,
      position: null,
      vsMedian: null,
      cheaperSellers: null,
      observedSellers: null,
    });
    expect(stripped.warnings).toEqual(["Model number not printed on the box."]);
    // Nothing else is touched.
    expect(stripped.keyDetails).toEqual(["Pack of 12"]);
    expect(stripped.sources).toEqual(project().sources);
  });

  it("leaves no observed seller price anywhere in a stripped report", () => {
    const report: ProductStudioReport = {
      generatedAt: new Date("2026-12-30T00:00:00Z"),
      preparedBy: "tester",
      projects: [project(), project()],
      missing: [],
    };
    const json = JSON.stringify(reportWithoutPricing(report));
    expect(json).not.toContain("Seller B");
    expect(json).not.toContain('"median":20');
    expect(json).not.toContain("$95");
    expect(json).not.toContain('"cost":12');
    expect(json).toContain('"price":25');
  });
});
