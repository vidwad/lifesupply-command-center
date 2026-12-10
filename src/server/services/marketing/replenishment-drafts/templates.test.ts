/**
 * The templates are pure: three variants chosen by the due date, the facts
 * carried verbatim, no customer name or email, no price, and no health or
 * condition language in any template or in the rendered output of neutral
 * fixtures (docs/45 DP-7). A product whose own name carries a canary term
 * is flagged, not silently rendered.
 */
import { describe, expect, it } from "vitest";

import type { ReplenishmentWorklistEntry } from "@/server/services/marketing/cohorts";

import {
  chooseDraftVariant,
  daysFromNow,
  DRAFT_TEMPLATES,
  DRAFT_VARIANTS,
  draftReplenishmentReminder,
  DUE_NOW_TOLERANCE_DAYS,
  findForbiddenTerms,
  FORBIDDEN_HEALTH_TERMS,
  formatUtcDate,
  renderTemplateSkeletons,
  type ReplenishmentDraftFacts,
} from "./templates";

const DAY = 86_400_000;
const now = new Date("2026-12-09T15:00:00Z");
const inDays = (days: number) => new Date(now.getTime() + days * DAY);

function entry(overrides: Partial<ReplenishmentWorklistEntry> = {}): ReplenishmentWorklistEntry {
  return {
    customerId: "cust_01HZX4R8Q2M7",
    productId: "prod_42",
    productName: "Nitrile examination gloves, box of 100",
    sku: "GLV-NTR-100-M",
    lastPurchaseAt: inDays(-85).toISOString(),
    medianGapDays: 90,
    dueAt: inDays(5).toISOString(),
    confidence: "high",
    ...overrides,
  };
}

const STORE = "LifeSupply.ca";

describe("chooseDraftVariant", () => {
  it("is due_soon beyond the tolerance ahead, overdue beyond it behind, due_now between", () => {
    expect(DUE_NOW_TOLERANCE_DAYS).toBe(3);
    expect(chooseDraftVariant(inDays(4), now)).toBe("due_soon");
    expect(chooseDraftVariant(inDays(30), now)).toBe("due_soon");
    expect(chooseDraftVariant(inDays(3), now)).toBe("due_now");
    expect(chooseDraftVariant(inDays(0), now)).toBe("due_now");
    expect(chooseDraftVariant(inDays(-3), now)).toBe("due_now");
    expect(chooseDraftVariant(inDays(-4), now)).toBe("overdue");
    expect(chooseDraftVariant(inDays(-30), now)).toBe("overdue");
  });

  it("floors part days, so half a day past is already a day past", () => {
    expect(daysFromNow(inDays(-0.5), now)).toBe(-1);
    expect(daysFromNow(inDays(0.5), now)).toBe(0);
    expect(daysFromNow(inDays(-3.5), now)).toBe(-4);
    expect(chooseDraftVariant(inDays(-3.5), now)).toBe("overdue");
  });
});

describe("formatUtcDate", () => {
  it("renders the UTC calendar date in words, whatever the hour", () => {
    expect(formatUtcDate("2026-12-14T23:30:00Z")).toBe("December 14, 2026");
    expect(formatUtcDate(new Date("2026-01-01T00:00:00Z"))).toBe("January 1, 2026");
  });
});

describe("draftReplenishmentReminder", () => {
  it("drafts the due_soon variant with the product, SKU, cadence, due date and store, and the facts used", () => {
    const draft = draftReplenishmentReminder(entry(), { storeName: STORE, now });
    expect(draft.variant).toBe("due_soon");
    expect(draft.customerId).toBe("cust_01HZX4R8Q2M7");
    expect(draft.productId).toBe("prod_42");
    expect(draft.subject).toBe(
      "Reorder reminder: Nitrile examination gloves, box of 100 from LifeSupply.ca",
    );
    expect(draft.body).toBe(
      [
        "Hello,",
        "",
        "Your order history at LifeSupply.ca shows you reorder Nitrile examination gloves, box of 100 (SKU GLV-NTR-100-M) about every 90 days. At that pace your next order would fall around December 14, 2026.",
        "",
        "If you would like to keep it on hand, you can reorder Nitrile examination gloves, box of 100 at LifeSupply.ca whenever it suits you.",
        "",
        "Thank you for shopping with LifeSupply.ca.",
      ].join("\n"),
    );
    expect(draft.facts).toEqual({
      storeName: STORE,
      productName: "Nitrile examination gloves, box of 100",
      sku: "GLV-NTR-100-M",
      cadenceDays: 90,
      lastPurchaseAt: inDays(-85).toISOString(),
      dueAt: inDays(5).toISOString(),
      daysFromNow: 5,
      confidence: "high",
    });
    expect(draft.forbiddenTermsFound).toEqual([]);
    expect(draft.reviewFlags).toEqual([]);
  });

  it("drafts the due_now variant", () => {
    const draft = draftReplenishmentReminder(entry({ dueAt: inDays(0).toISOString() }), {
      storeName: STORE,
      now,
    });
    expect(draft.variant).toBe("due_now");
    expect(draft.subject).toBe(
      "Nitrile examination gloves, box of 100 is due for a reorder at LifeSupply.ca",
    );
    expect(draft.body).toContain("That cycle comes around now (December 9, 2026).");
    expect(draft.body).toContain(
      "you can reorder Nitrile examination gloves, box of 100 at LifeSupply.ca today.",
    );
  });

  it("drafts the overdue variant", () => {
    const draft = draftReplenishmentReminder(entry({ dueAt: inDays(-10).toISOString() }), {
      storeName: STORE,
      now,
    });
    expect(draft.variant).toBe("overdue");
    expect(draft.subject).toBe(
      "Still stocked on Nitrile examination gloves, box of 100? A reminder from LifeSupply.ca",
    );
    expect(draft.body).toContain("Your usual reorder point was around November 29, 2026.");
    expect(draft.body).toContain(
      "If your routine has changed, you can simply ignore this reminder.",
    );
    expect(draft.facts.daysFromNow).toBe(-10);
  });

  it("omits the SKU clause when no SKU is on file", () => {
    const draft = draftReplenishmentReminder(entry({ sku: null }), { storeName: STORE, now });
    expect(draft.body).not.toContain("SKU");
    expect(draft.body).toContain(
      "reorder Nitrile examination gloves, box of 100 about every 90 days",
    );
    expect(draft.facts.sku).toBeNull();
  });

  it("never puts the customer id, a name, an email or a price in the text", () => {
    for (const dueAt of [inDays(10), inDays(0), inDays(-10)]) {
      const draft = draftReplenishmentReminder(entry({ dueAt: dueAt.toISOString() }), {
        storeName: STORE,
        now,
      });
      const text = `${draft.subject}\n${draft.body}`;
      expect(text).not.toContain(draft.customerId);
      expect(text).not.toContain(draft.productId);
      expect(text).not.toMatch(/@/);
      expect(text).not.toMatch(/\$|\bprice|\bdiscount|\bsave\b|% off|free shipping/i);
      expect(text).not.toMatch(/\bdear\b/i);
    }
  });

  it("flags a product whose own name carries a canary term instead of dropping it", () => {
    const draft = draftReplenishmentReminder(
      entry({ productName: "Sterile wound dressing, 10 x 10 cm", sku: "WND-10" }),
      { storeName: STORE, now },
    );
    expect(draft.forbiddenTermsFound).toEqual(["wound"]);
    expect(draft.reviewFlags).toEqual(["canary_term"]);
  });

  it("flags a product the store no longer lists", () => {
    const draft = draftReplenishmentReminder(
      entry({ productName: "Product no longer listed", sku: null }),
      { storeName: STORE, now },
    );
    expect(draft.reviewFlags).toEqual(["product_not_listed"]);
  });
});

describe("forbidden-word canary", () => {
  it("names the brief's terms and a generic set of disease and condition names", () => {
    for (const term of [
      "condition",
      "diagnosis",
      "treat",
      "symptom",
      "medical need",
      "prescription",
      "diabetes",
      "cancer",
      "incontinence",
      "wound",
      "ostomy",
      "asthma",
      "hypertension",
      "dementia",
      "glp-1",
    ]) {
      expect(FORBIDDEN_HEALTH_TERMS).toContain(term);
    }
  });

  it("matches whole words and phrases, case-insensitively, and not inside other words", () => {
    expect(findForbiddenTerms("Please TREAT this as urgent")).toEqual(["treat"]);
    expect(findForbiddenTerms("a medical need arises")).toEqual(["medical need"]);
    expect(findForbiddenTerms("air conditioner filter")).toEqual([]);
    expect(findForbiddenTerms("retreat centre")).toEqual([]);
    expect(findForbiddenTerms("Alzheimer's care")).toContain("alzheimer's");
    expect(findForbiddenTerms("Nitrile gloves, box of 100")).toEqual([]);
  });

  it("finds no term in any template's static text", () => {
    const skeletons = renderTemplateSkeletons();
    for (const variant of DRAFT_VARIANTS) {
      const { subject, body } = skeletons[variant];
      expect(findForbiddenTerms(subject), `${variant} subject`).toEqual([]);
      expect(findForbiddenTerms(body), `${variant} body`).toEqual([]);
      expect(body).toContain("{product}");
      expect(body).toContain("{store}");
      expect(body).toContain("about every {N} days");
      expect(body).toContain("{due date}");
    }
  });

  it("finds no term in the rendered output of neutral fixtures across every variant and store", () => {
    const products = [
      { productName: "Nitrile examination gloves, box of 100", sku: "GLV-NTR-100-M" },
      { productName: "Disposable underpads, 23 x 36 in, case of 150", sku: null },
      { productName: "Alcohol prep pads, 200 count", sku: "APP-200" },
      { productName: "Paper towel rolls, 12 pack", sku: "PT-12" },
    ];
    for (const storeName of ["LifeSupply.ca", "Wellmart Medical"]) {
      for (const product of products) {
        for (const days of [20, 0, -20]) {
          const draft = draftReplenishmentReminder(
            entry({ ...product, dueAt: inDays(days).toISOString() }),
            { storeName, now },
          );
          expect(draft.forbiddenTermsFound, `${storeName} ${product.productName} ${days}`).toEqual(
            [],
          );
          expect(draft.reviewFlags).toEqual([]);
        }
      }
    }
  });

  it("every template function renders the slots it is given and nothing about the person", () => {
    const facts: ReplenishmentDraftFacts = {
      storeName: "Store",
      productName: "Widget",
      sku: "W-1",
      cadenceDays: 45,
      lastPurchaseAt: "2026-10-25T00:00:00.000Z",
      dueAt: "2026-12-09T00:00:00.000Z",
      daysFromNow: 0,
      confidence: "medium",
    };
    for (const variant of DRAFT_VARIANTS) {
      const t = DRAFT_TEMPLATES[variant];
      expect(t.variant).toBe(variant);
      const body = t.body(facts);
      expect(body).toContain("Widget (SKU W-1)");
      expect(body).toContain("about every 45 days");
      expect(body).toContain("December 9, 2026");
      expect(body).toContain("Store");
      expect(t.subject(facts)).toContain("Widget");
    }
  });
});
