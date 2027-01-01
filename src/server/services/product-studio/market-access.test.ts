import { describe, expect, it } from "vitest";

import {
  mentionsPrice,
  noteForReader,
  projectWithoutPricing,
  reportWithoutPricing,
  warningsForReader,
} from "./market-access";
import type { ProductStudioReport, ProjectReport } from "./report";
import { ProductStudioReportDocument } from "./report-document";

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
        { seller: "Seller A", price: 10, currency: "CAD", condition: "new", cad: 10 },
        { seller: "Seller B", price: 30, currency: "CAD", condition: "new", cad: 30 },
      ],
      cad: {
        low: 10,
        high: 30,
        median: 20,
        original: null,
        observations: [],
        unconverted: 0,
        conversion: null,
      },
      conversionNote: null,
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
        market: {
          low: 10,
          high: 30,
          median: 20,
          original: null,
          observations: [],
          unconverted: 0,
          conversion: null,
        },
      },
    },
    sources: [
      { seller: "Seller A", title: null, url: "https://example.com/a" },
      {
        seller: "Seller B",
        title: "Thermometer – $29.99 | Seller B",
        url: "https://example.com/b",
      },
    ],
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
      // Trailing signs, as Canadian French sources write them.
      "59,99 $ chez un vendeur",
      "12.99$",
      "1 000 $",
      "9 €",
      // No currency marker, but plainly a price.
      "Priced at 45.99",
      "range from 40 to 60",
      "Seller B (95.00) is an outlier",
      "Median of 42.50",
      "MSRP 129",
      "12 CDN",
      "CDN 12",
      "12 euros",
      "20 bucks",
      "twenty dollars",
      "30% above the median",
    ]) {
      expect(mentionsPrice(text), text).toBe(true);
    }
  });

  it("leaves bare numbers alone", () => {
    for (const text of [
      "Pack of 12",
      "Model 300 only",
      "2 x 10 mL",
      "Two sellers disagree on size",
      "Model number not printed on the box.",
      "",
    ]) {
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
      market: {
        low: null,
        high: null,
        median: null,
        original: null,
        observations: [],
        unconverted: 0,
        conversion: null,
      },
    });
    // The withheld warning is counted, not silently dropped.
    expect(stripped.warnings).toEqual([
      "Model number not printed on the box.",
      "1 warning names a price and is shown to people with pricing access.",
    ]);
    // A retailer title that carries a price loses it; the rest of the source stays.
    expect(stripped.sources).toEqual([
      { seller: "Seller A", title: null, url: "https://example.com/a" },
      { seller: "Seller B", title: null, url: "https://example.com/b" },
    ]);
    // Nothing else is touched.
    expect(stripped.keyDetails).toEqual(["Pack of 12"]);
  });

  it("leaves no observed seller price anywhere in a stripped report", () => {
    const report: ProductStudioReport = {
      generatedAt: new Date("2026-12-30T00:00:00Z"),
      preparedBy: "tester",
      projects: [project(), project()],
      missing: [],
    };
    const json = JSON.stringify(reportWithoutPricing(report));
    expect(json).not.toContain('"seller":"Seller B","price"');
    expect(json).not.toContain("29.99");
    expect(json).not.toContain('"median":20');
    expect(json).not.toContain("$95");
    expect(json).not.toContain('"cost":12');
    expect(json).toContain('"price":25');
  });
});

/** Every piece of text a react-pdf element tree would print, components rendered. */
function textOf(node: unknown): string {
  if (node == null || typeof node === "boolean") return "";
  if (typeof node === "string" || typeof node === "number") return String(node);
  if (Array.isArray(node)) return node.map(textOf).join(" ");
  if (typeof node === "object" && "props" in node) {
    const element = node as { type: unknown; props: Record<string, unknown> };
    if (typeof element.type === "function") {
      return textOf((element.type as (props: unknown) => unknown)(element.props));
    }
    return textOf(element.props.children);
  }
  return "";
}

describe("Studio PDF", () => {
  const report = (): ProductStudioReport => ({
    generatedAt: new Date("2026-12-30T00:00:00Z"),
    preparedBy: "tester",
    projects: [project()],
    missing: [],
  });

  it("prints market prices, cost and margin for a pricing.view reader", () => {
    const text = textOf(ProductStudioReportDocument({ report: report(), showCost: true }));
    expect(text).toContain("Seller B");
    expect(text).toMatch(/30\.00/);
    expect(text).toMatch(/12\.00/);
    expect(text).toContain("52%");
  });

  it("prints none of them for a reader without it, as the route renders it", () => {
    const text = textOf(
      ProductStudioReportDocument({ report: reportWithoutPricing(report()), showCost: false }),
    );
    expect(text).toContain("25.00"); // the store's own listed price
    expect(text).toContain("Market asking prices are shown to people with pricing access.");
    expect(text).not.toMatch(/10\.00|20\.00|30\.00/); // low, median, high
    expect(text).not.toMatch(/12\.00/); // cost
    expect(text).not.toContain("52%");
    expect(text).not.toContain("$95");
    expect(text).not.toContain("29.99");
    expect(text).not.toContain("researched range");
    expect(text).not.toContain("Market figures are asking prices");
  });

  it("hides them by layout alone too, should the route ever skip the strip", () => {
    const text = textOf(ProductStudioReportDocument({ report: report(), showCost: false }));
    expect(text).not.toMatch(/10\.00|20\.00|30\.00/);
    expect(text).not.toMatch(/12\.00/);
    expect(text).not.toContain("Price observations");
  });
});
