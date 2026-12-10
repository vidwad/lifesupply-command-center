/**
 * Draft customer update for one order (OPS-01a, December 2026). A pure
 * function from the order record to a message a service agent can review,
 * edit and send through whatever channel they already use. It is never sent
 * from the Command Center and no language model is involved: every sentence
 * comes from one of six fixed templates, chosen by the next action, and every
 * figure in it is a field of the record, quoted with its source timestamp.
 *
 * What the draft will not say: when the order will arrive (no promise, no
 * estimate, no date the record does not hold), that anything is guaranteed,
 * or that the store was at fault. "Thank you for your patience" is the only
 * courtesy. `findDraftViolations` checks a finished draft against those
 * rules, and the tests run it over every template.
 *
 * Dates are written as the UTC calendar day of the stored timestamp, and the
 * record's own "as of" time in UTC, until DAT-POL-5 decides the reporting
 * timezone. The draft carries nothing that identifies the customer: the agent
 * adds the salutation when they paste it into the customer's thread.
 */
import type { DelayKind } from "./delay-rules";
import type { NextAction } from "./service-exceptions";

export type DraftShipment = {
  shippedAt: Date | string | null;
  carrier: string | null;
  trackingNumber: string | null;
};

export type DraftInput = {
  orderNumber: string;
  storeName: string;
  status: string;
  paymentStatus: string;
  orderDate: Date | string;
  /** When the synced order record last changed. */
  recordAsOf: Date | string;
  shipments: readonly DraftShipment[];
  nextAction: NextAction;
  delayKind: DelayKind;
};

/** One fact the draft quotes: the column it came from and the timestamp it carries, if any. */
export type DraftFact = {
  field: string;
  label: string;
  value: string;
  /** ISO timestamp the fact is dated by, or null for a value with no clock of its own. */
  at: string | null;
};

export type CustomerUpdateDraft = {
  template: NextAction;
  subject: string;
  body: string;
  facts: DraftFact[];
};

/** Order statuses in the words a customer reads. */
export const STATUS_WORDING: Record<string, string> = {
  received: "received",
  processing: "being prepared",
  awaiting_supplier: "with our supplier for fulfilment",
  in_supplier_queue: "in our supplier's queue",
  awaiting_human_review: "under review by our team",
  shipped: "shipped",
  delivered: "delivered",
  completed: "completed",
  cancelled: "cancelled",
  refunded: "refunded",
};

export const PAYMENT_WORDING: Record<string, string> = {
  pending: "awaiting payment",
  paid: "paid",
  failed: "not completed",
  refunded: "refunded",
  partially_refunded: "partially refunded",
};

/**
 * Words a factual update never contains. Delivery promises and estimates,
 * guarantees, and apologies that admit fault.
 */
export const FORBIDDEN_DRAFT_PATTERNS: readonly RegExp[] = [
  /will arrive/i,
  /guarantee/i,
  /\barrives? (on|by)\b/i,
  /\bdeliver(ed|y)? (on|by)\b/i,
  /\bestimated?\b/i,
  /\bETA\b/,
  /\bexpect(ed)? (on|by|to arrive)\b/i,
  /\bwithin \d+ (business )?days?\b/i,
  /apolog/i,
  /\bsorry\b/i,
  /\bregret\b/i,
  /\bour (error|fault|mistake)\b/i,
];

const toDate = (value: Date | string): Date => (value instanceof Date ? value : new Date(value));

/** The UTC calendar day, `YYYY-MM-DD`. */
export function utcDay(value: Date | string): string {
  return toDate(value).toISOString().slice(0, 10);
}

/** The UTC minute, `YYYY-MM-DD HH:MM UTC`. */
export function utcMinute(value: Date | string): string {
  const iso = toDate(value).toISOString();
  return `${iso.slice(0, 10)} ${iso.slice(11, 16)} UTC`;
}

function shipmentSentence(shipment: DraftShipment): string {
  const parts: string[] = [];
  parts.push(
    shipment.shippedAt
      ? `A shipment left on ${utcDay(shipment.shippedAt)}`
      : "A shipment is recorded without a dispatch date",
  );
  if (shipment.carrier?.trim()) parts.push(`with ${shipment.carrier.trim()}`);
  if (shipment.trackingNumber?.trim()) parts.push(`(tracking ${shipment.trackingNumber.trim()})`);
  return `${parts.join(" ")}.`;
}

/** The sentence after the facts: what is outstanding and what the store is doing, by template. */
const OUTSTANDING_BY_ACTION: Record<NextAction, (input: DraftInput) => string> = {
  "confirm shipment": () =>
    "It has not yet shipped according to our records. We are checking its progress with our fulfilment team and will send a further update once the status changes.",
  "contact supplier": () =>
    "It has not yet shipped according to our records. We have asked our supplier for its current position and will send a further update once we have their answer.",
  "review payment": (input) =>
    `Our records show the payment as ${PAYMENT_WORDING[input.paymentStatus] ?? input.paymentStatus}. If you have already arranged payment, nothing more is needed and we will confirm once our records update; if anything looks wrong, reply to this message and we will check it.`,
  "confirm delivery": () =>
    "Our records do not yet show it as delivered. If it has reached you, a reply to this message lets us close the order; if not, we are checking with the carrier and will send a further update once we have their answer.",
  "complete review": () =>
    "Our team is reviewing the order before it is released for fulfilment. We will send a further update once the review is complete.",
  "resolve exception": () =>
    "Our team is looking into this order. We will send a further update once we know more.",
};

/**
 * Which template a record gets. A payment that failed (a dispute, a declined
 * card on an order still open) is the team's to review, not the customer's
 * to arrange, so it takes the review wording rather than "nothing more is
 * needed"; the next action on the worklist stays "review payment".
 */
export function draftTemplateFor(
  input: Pick<DraftInput, "nextAction" | "paymentStatus">,
): NextAction {
  if (input.nextAction === "review payment" && input.paymentStatus === "failed") {
    return "complete review";
  }
  return input.nextAction;
}

/** The draft for one order, from its record alone. */
export function draftCustomerUpdate(input: DraftInput): CustomerUpdateDraft {
  const orderDate = toDate(input.orderDate);
  const recordAsOf = toDate(input.recordAsOf);
  const statusWords = STATUS_WORDING[input.status] ?? input.status.replace(/_/g, " ");
  const template = draftTemplateFor(input);

  const facts: DraftFact[] = [
    { field: "orders.orderNumber", label: "Order number", value: input.orderNumber, at: null },
    {
      field: "orders.orderDate",
      label: "Order placed",
      value: utcDay(orderDate),
      at: orderDate.toISOString(),
    },
    {
      field: "orders.status",
      label: "Order status",
      value: input.status,
      at: recordAsOf.toISOString(),
    },
    {
      field: "orders.updatedAt",
      label: "Record as of",
      value: utcMinute(recordAsOf),
      at: recordAsOf.toISOString(),
    },
  ];
  if (template === "review payment") {
    facts.push({
      field: "orders.paymentStatus",
      label: "Payment status",
      value: input.paymentStatus,
      at: recordAsOf.toISOString(),
    });
  }

  const shipmentLines: string[] = [];
  input.shipments.forEach((shipment, index) => {
    const n = input.shipments.length > 1 ? ` ${index + 1}` : "";
    shipmentLines.push(shipmentSentence(shipment));
    facts.push({
      field: "order_shipments.shippedAt",
      label: `Shipment${n} dispatched`,
      value: shipment.shippedAt ? utcDay(shipment.shippedAt) : "no date recorded",
      at: shipment.shippedAt ? toDate(shipment.shippedAt).toISOString() : null,
    });
    if (shipment.carrier?.trim()) {
      facts.push({
        field: "order_shipments.carrier",
        label: `Shipment${n} carrier`,
        value: shipment.carrier.trim(),
        at: null,
      });
    }
    if (shipment.trackingNumber?.trim()) {
      facts.push({
        field: "order_shipments.trackingNumber",
        label: `Shipment${n} tracking`,
        value: shipment.trackingNumber.trim(),
        at: null,
      });
    }
  });

  const paragraphs = [
    `Hello,`,
    `This is an update on your ${input.storeName} order ${input.orderNumber}, placed on ${utcDay(orderDate)}. As of ${utcMinute(recordAsOf)} our records show it as ${statusWords}.`,
    ...(shipmentLines.length > 0 ? [shipmentLines.join(" ")] : []),
    OUTSTANDING_BY_ACTION[template](input),
    `Thank you for your patience.`,
    input.storeName,
  ];

  return {
    template,
    subject: `Update on your order ${input.orderNumber}`,
    body: paragraphs.join("\n\n"),
    facts,
  };
}

/**
 * Pure check of a finished draft: every forbidden pattern it matches, and
 * every calendar date in the text that is not the UTC day of a quoted fact.
 * Empty for a draft this module produced from a record.
 */
export function findDraftViolations(draft: CustomerUpdateDraft): string[] {
  const violations: string[] = [];
  const text = `${draft.subject}\n${draft.body}`;
  for (const pattern of FORBIDDEN_DRAFT_PATTERNS) {
    const match = text.match(pattern);
    if (match) violations.push(`forbidden phrase: "${match[0]}"`);
  }
  const knownDays = new Set(
    draft.facts.flatMap((fact) => [
      fact.value.slice(0, 10),
      ...(fact.at ? [fact.at.slice(0, 10)] : []),
    ]),
  );
  for (const day of text.match(/\b\d{4}-\d{2}-\d{2}\b/g) ?? []) {
    if (!knownDays.has(day)) violations.push(`date not in the record: ${day}`);
  }
  return violations;
}
