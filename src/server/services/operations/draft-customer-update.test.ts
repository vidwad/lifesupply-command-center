import { describe, expect, it } from "vitest";

import {
  draftCustomerUpdate,
  draftTemplateFor,
  findDraftViolations,
  FORBIDDEN_DRAFT_PATTERNS,
  utcDay,
  utcMinute,
  type DraftInput,
} from "./draft-customer-update";
import { NEXT_ACTIONS } from "./service-exceptions";

const ORDER_DATE = new Date("2026-11-20T15:30:00Z");
const RECORD_AS_OF = new Date("2026-12-09T08:05:00Z");
const SHIPPED_AT = new Date("2026-11-28T17:45:00Z");

function input(overrides: Partial<DraftInput> = {}): DraftInput {
  return {
    orderNumber: "100245",
    storeName: "LifeSupply.ca",
    status: "processing",
    paymentStatus: "paid",
    orderDate: ORDER_DATE,
    recordAsOf: RECORD_AS_OF,
    shipments: [],
    nextAction: "confirm shipment",
    delayKind: "unshipped",
    ...overrides,
  };
}

/** One representative record per template. */
const FIXTURES: Record<(typeof NEXT_ACTIONS)[number], DraftInput> = {
  "confirm shipment": input(),
  "contact supplier": input({ status: "awaiting_supplier", nextAction: "contact supplier" }),
  "review payment": input({
    status: "received",
    paymentStatus: "pending",
    nextAction: "review payment",
    delayKind: "none",
  }),
  "confirm delivery": input({
    status: "shipped",
    nextAction: "confirm delivery",
    delayKind: "delivery",
    shipments: [{ shippedAt: SHIPPED_AT, carrier: "Canada Post", trackingNumber: "CP123456789CA" }],
  }),
  "complete review": input({
    status: "awaiting_human_review",
    paymentStatus: "pending",
    nextAction: "complete review",
    delayKind: "in_review",
  }),
  "resolve exception": input({
    status: "delivered",
    nextAction: "resolve exception",
    delayKind: "none",
    shipments: [{ shippedAt: SHIPPED_AT, carrier: null, trackingNumber: null }],
  }),
};

describe("utc helpers", () => {
  it("write the UTC day and minute of a timestamp", () => {
    expect(utcDay(ORDER_DATE)).toBe("2026-11-20");
    expect(utcMinute(RECORD_AS_OF)).toBe("2026-12-09 08:05 UTC");
    expect(utcDay("2026-11-28T23:59:59Z")).toBe("2026-11-28");
  });
});

describe("draftCustomerUpdate — every template", () => {
  it.each(NEXT_ACTIONS)("%s quotes the record and nothing else", (action) => {
    const draft = draftCustomerUpdate(FIXTURES[action]);
    expect(draft.template).toBe(action);
    expect(draft.subject).toBe("Update on your order 100245");
    expect(draft.body).toContain("order 100245, placed on 2026-11-20");
    expect(draft.body).toContain("As of 2026-12-09 08:05 UTC our records show it as");
    expect(draft.body).toContain("Thank you for your patience.");
    expect(draft.body.trim().endsWith("LifeSupply.ca")).toBe(true);
    expect(findDraftViolations(draft)).toEqual([]);
    for (const pattern of FORBIDDEN_DRAFT_PATTERNS) expect(draft.body).not.toMatch(pattern);
    expect(draft.body).not.toMatch(/will arrive|guaranteed/i);
  });

  it.each(NEXT_ACTIONS)("%s dates come only from the record", (action) => {
    const draft = draftCustomerUpdate(FIXTURES[action]);
    const days = draft.body.match(/\d{4}-\d{2}-\d{2}/g) ?? [];
    const allowed = new Set(["2026-11-20", "2026-12-09", "2026-11-28"]);
    for (const day of days) expect(allowed.has(day)).toBe(true);
    expect(days.length).toBeGreaterThanOrEqual(2);
  });

  it.each(NEXT_ACTIONS)("%s lists the facts with their source fields and timestamps", (action) => {
    const draft = draftCustomerUpdate(FIXTURES[action]);
    const fields = draft.facts.map((f) => f.field);
    expect(fields).toEqual(
      expect.arrayContaining([
        "orders.orderNumber",
        "orders.orderDate",
        "orders.status",
        "orders.updatedAt",
      ]),
    );
    expect(draft.facts.find((f) => f.field === "orders.orderDate")).toEqual({
      field: "orders.orderDate",
      label: "Order placed",
      value: "2026-11-20",
      at: ORDER_DATE.toISOString(),
    });
    expect(draft.facts.find((f) => f.field === "orders.status")?.at).toBe(
      RECORD_AS_OF.toISOString(),
    );
    const joined = JSON.stringify(draft.facts);
    expect(joined).not.toMatch(/email|firstName|lastName|phone|address/i);
  });
});

describe("draftCustomerUpdate — content by template", () => {
  it("confirm shipment says it has not shipped and promises only a further update", () => {
    const { body } = draftCustomerUpdate(FIXTURES["confirm shipment"]);
    expect(body).toContain("our records show it as being prepared");
    expect(body).toContain("It has not yet shipped according to our records.");
    expect(body).toContain("will send a further update once the status changes");
  });

  it("contact supplier names the supplier position without a date", () => {
    const { body } = draftCustomerUpdate(FIXTURES["contact supplier"]);
    expect(body).toContain("with our supplier for fulfilment");
    expect(body).toContain("asked our supplier for its current position");
  });

  it("review payment quotes the payment status as a fact", () => {
    const draft = draftCustomerUpdate(FIXTURES["review payment"]);
    expect(draft.body).toContain("Our records show the payment as awaiting payment.");
    expect(draft.facts).toContainEqual({
      field: "orders.paymentStatus",
      label: "Payment status",
      value: "pending",
      at: RECORD_AS_OF.toISOString(),
    });
  });

  it("a disputed order (payment failed) gets the review wording, never 'nothing more is needed'", () => {
    const draft = draftCustomerUpdate(
      input({
        status: "awaiting_human_review",
        paymentStatus: "failed",
        nextAction: "review payment",
        delayKind: "none",
      }),
    );
    expect(draft.template).toBe("complete review");
    expect(draft.body).toContain("our records show it as under review by our team");
    expect(draft.body).toContain(
      "Our team is reviewing the order before it is released for fulfilment.",
    );
    expect(draft.body).not.toContain("nothing more is needed");
    expect(draft.body).not.toMatch(/payment/i);
    expect(draft.facts.map((f) => f.field)).not.toContain("orders.paymentStatus");
    expect(findDraftViolations(draft)).toEqual([]);
  });

  it("confirm delivery quotes the shipment, carrier and tracking and no delivery date", () => {
    const draft = draftCustomerUpdate(FIXTURES["confirm delivery"]);
    expect(draft.body).toContain(
      "A shipment left on 2026-11-28 with Canada Post (tracking CP123456789CA).",
    );
    expect(draft.body).toContain("Our records do not yet show it as delivered.");
    expect(draft.facts).toContainEqual({
      field: "order_shipments.shippedAt",
      label: "Shipment dispatched",
      value: "2026-11-28",
      at: SHIPPED_AT.toISOString(),
    });
    expect(draft.facts.map((f) => f.field)).toEqual(
      expect.arrayContaining(["order_shipments.carrier", "order_shipments.trackingNumber"]),
    );
  });

  it("numbers shipments when there are several and tolerates a missing dispatch date", () => {
    const draft = draftCustomerUpdate(
      input({
        status: "shipped",
        nextAction: "confirm delivery",
        delayKind: "delivery",
        shipments: [
          { shippedAt: SHIPPED_AT, carrier: "Purolator", trackingNumber: null },
          { shippedAt: null, carrier: null, trackingNumber: "X1" },
        ],
      }),
    );
    expect(draft.body).toContain("A shipment left on 2026-11-28 with Purolator.");
    expect(draft.body).toContain("A shipment is recorded without a dispatch date (tracking X1).");
    expect(draft.facts.map((f) => f.label)).toEqual(
      expect.arrayContaining([
        "Shipment 1 dispatched",
        "Shipment 2 dispatched",
        "Shipment 2 tracking",
      ]),
    );
    expect(draft.facts.find((f) => f.label === "Shipment 2 dispatched")).toMatchObject({
      value: "no date recorded",
      at: null,
    });
    expect(findDraftViolations(draft)).toEqual([]);
  });

  it("complete review and resolve exception commit only to a further update", () => {
    expect(draftCustomerUpdate(FIXTURES["complete review"]).body).toContain(
      "Our team is reviewing the order before it is released for fulfilment.",
    );
    expect(draftCustomerUpdate(FIXTURES["resolve exception"]).body).toContain(
      "Our team is looking into this order. We will send a further update once we know more.",
    );
  });

  it("falls back to the raw status when it has no wording", () => {
    const { body } = draftCustomerUpdate(input({ status: "some_new_status" }));
    expect(body).toContain("show it as some new status");
  });
});

describe("draftTemplateFor", () => {
  it("maps a failed payment under review payment to the review template and nothing else", () => {
    expect(draftTemplateFor({ nextAction: "review payment", paymentStatus: "failed" })).toBe(
      "complete review",
    );
    expect(draftTemplateFor({ nextAction: "review payment", paymentStatus: "pending" })).toBe(
      "review payment",
    );
    expect(draftTemplateFor({ nextAction: "confirm shipment", paymentStatus: "failed" })).toBe(
      "confirm shipment",
    );
  });
});

describe("findDraftViolations", () => {
  it("names a delivery promise, a guarantee, an apology and a date not in the record", () => {
    const draft = draftCustomerUpdate(FIXTURES["confirm shipment"]);
    const tampered = {
      ...draft,
      body: `${draft.body}\n\nIt will arrive by 2026-12-15, guaranteed. We apologize for the delay.`,
    };
    const violations = findDraftViolations(tampered);
    expect(violations).toContain('forbidden phrase: "will arrive"');
    expect(violations).toContain('forbidden phrase: "guarantee"');
    expect(violations).toContain('forbidden phrase: "apolog"');
    expect(violations).toContain("date not in the record: 2026-12-15");
  });

  it("checks the subject too", () => {
    const draft = draftCustomerUpdate(FIXTURES["confirm shipment"]);
    expect(findDraftViolations({ ...draft, subject: "Sorry about order 100245" })).toContain(
      'forbidden phrase: "Sorry"',
    );
  });
});
