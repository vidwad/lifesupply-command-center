import { describe, expect, it } from "vitest";

import {
  ACTIVE_ORDER_STATUSES,
  assembleServiceExceptionWorklist,
  classifyServiceException,
  NEXT_ACTIONS,
  PAYMENT_REVIEW_DAYS,
  SERVICE_EXCEPTIONS_ROW_LIMIT,
  SERVICE_EXCEPTIONS_WINDOW_DAYS,
  serviceExceptionOrdersSql,
  serviceExceptionsWindowStart,
  type ServiceExceptionOrderRow,
} from "./service-exceptions";

const NOW = new Date("2026-12-09T12:00:00Z");
const DAY_MS = 24 * 60 * 60 * 1000;
const daysAgo = (n: number) => new Date(NOW.getTime() - n * DAY_MS);
const iso = (d: Date) => d.toISOString().replace(/\.\d{3}Z$/, "Z");

function row(overrides: Partial<ServiceExceptionOrderRow> = {}): ServiceExceptionOrderRow {
  return {
    id: "ord_1",
    orderNumber: "100001",
    storeId: "store_ca",
    storeName: "LifeSupply.ca",
    status: "processing",
    paymentStatus: "paid",
    fulfillmentStatus: "unfulfilled",
    supplierStatus: "not_required",
    orderDate: daysAgo(1),
    updatedAt: daysAgo(0),
    exceptionStatus: "none",
    exceptionReason: null,
    bcStatusId: "11",
    shipments: null,
    taskCount: 0,
    openTaskId: null,
    exceptionCount: 0,
    ...overrides,
  };
}

describe("pinned constants", () => {
  it("window, limit and payment review threshold", () => {
    expect(SERVICE_EXCEPTIONS_WINDOW_DAYS).toBe(120);
    expect(SERVICE_EXCEPTIONS_ROW_LIMIT).toBe(500);
    expect(PAYMENT_REVIEW_DAYS).toBe(3);
    expect(ACTIVE_ORDER_STATUSES).toEqual([
      "received",
      "processing",
      "awaiting_supplier",
      "in_supplier_queue",
      "awaiting_human_review",
      "shipped",
    ]);
    expect(NEXT_ACTIONS).toEqual([
      "confirm shipment",
      "contact supplier",
      "review payment",
      "confirm delivery",
      "complete review",
      "resolve exception",
    ]);
  });

  it("the window starts 120 days before now", () => {
    expect(serviceExceptionsWindowStart(NOW)).toEqual(daysAgo(120));
  });
});

describe("classifyServiceException — what is left out", () => {
  it("a fresh paid order in processing needs nothing", () => {
    expect(classifyServiceException(row(), NOW)).toBeNull();
  });

  it("a received order awaiting payment for a day is normal", () => {
    expect(
      classifyServiceException(
        row({ status: "received", paymentStatus: "pending", orderDate: daysAgo(1) }),
        NOW,
      ),
    ).toBeNull();
  });

  it("an Incomplete checkout (status_id 0) is not a service case unless flagged", () => {
    const abandoned = row({
      status: "received",
      paymentStatus: "pending",
      orderDate: daysAgo(30),
      bcStatusId: "0",
    });
    expect(classifyServiceException(abandoned, NOW)).toBeNull();
    const flagged = classifyServiceException(
      { ...abandoned, exceptionStatus: "flagged", exceptionReason: "Customer asked about it" },
      NOW,
    );
    expect(flagged?.kinds).toContain("exception");
  });

  it("cancelled and delivered orders are not listed unless flagged", () => {
    expect(
      classifyServiceException(
        row({ status: "cancelled", paymentStatus: "failed", orderDate: daysAgo(40) }),
        NOW,
      ),
    ).toBeNull();
    expect(
      classifyServiceException(row({ status: "delivered", orderDate: daysAgo(40) }), NOW),
    ).toBeNull();
    const flaggedDelivered = classifyServiceException(
      row({ status: "delivered", orderDate: daysAgo(40), exceptionStatus: "in_review" }),
      NOW,
    );
    expect(flaggedDelivered).toMatchObject({
      kinds: ["exception"],
      primaryKind: "exception",
      nextAction: "resolve exception",
      daysOutstanding: 40,
      delayKind: "none",
    });
  });
});

describe("classifyServiceException — delayed, aged, exception, supplier, payment", () => {
  it("unshipped 8 days in processing: delayed, confirm shipment", () => {
    const entry = classifyServiceException(row({ orderDate: daysAgo(8) }), NOW);
    expect(entry).toMatchObject({
      kinds: ["delayed"],
      primaryKind: "delayed",
      nextAction: "confirm shipment",
      delayKind: "unshipped",
      daysOutstanding: 8,
      isSale: true,
      repeatContact: false,
    });
    expect(entry?.delayReason).toMatch(/^Unshipped 8 days/);
  });

  it("unshipped 8 days awaiting the supplier: delayed, contact supplier", () => {
    const entry = classifyServiceException(
      row({ status: "awaiting_supplier", supplierStatus: "assigned", orderDate: daysAgo(8) }),
      NOW,
    );
    expect(entry).toMatchObject({ primaryKind: "delayed", nextAction: "contact supplier" });
  });

  it("unshipped 4 days: aged, not delayed, confirm shipment", () => {
    const entry = classifyServiceException(row({ orderDate: daysAgo(4) }), NOW);
    expect(entry).toMatchObject({
      kinds: ["aged"],
      primaryKind: "aged",
      nextAction: "confirm shipment",
      delayKind: "unshipped",
      daysOutstanding: 4,
    });
  });

  it("shipped 15 days ago without delivery: delayed, confirm delivery", () => {
    const entry = classifyServiceException(
      row({
        status: "shipped",
        fulfillmentStatus: "fulfilled",
        orderDate: daysAgo(20),
        shipments: [
          { shippedAt: iso(daysAgo(18)), carrier: "Canada Post", trackingNumber: "CP1" },
          { shippedAt: iso(daysAgo(15)), carrier: "Canada Post", trackingNumber: "CP2" },
        ],
      }),
      NOW,
    );
    expect(entry).toMatchObject({
      primaryKind: "delayed",
      nextAction: "confirm delivery",
      delayKind: "delivery",
      daysOutstanding: 15,
      lastShippedAt: daysAgo(15).toISOString(),
    });
    expect(entry?.shipments).toHaveLength(2);
  });

  it("shipped 3 days ago is fine", () => {
    expect(
      classifyServiceException(
        row({
          status: "shipped",
          orderDate: daysAgo(5),
          shipments: [{ shippedAt: iso(daysAgo(3)), carrier: null, trackingNumber: null }],
        }),
        NOW,
      ),
    ).toBeNull();
  });

  it("awaiting human review for 3 days: delayed, complete review", () => {
    const entry = classifyServiceException(
      row({ status: "awaiting_human_review", paymentStatus: "pending", orderDate: daysAgo(3) }),
      NOW,
    );
    expect(entry).toMatchObject({
      primaryKind: "delayed",
      nextAction: "complete review",
      delayKind: "in_review",
    });
  });

  it("a disputed order (review + payment failed) goes to payment review and is not a sale", () => {
    const entry = classifyServiceException(
      row({ status: "awaiting_human_review", paymentStatus: "failed", orderDate: daysAgo(1) }),
      NOW,
    );
    expect(entry).toMatchObject({
      kinds: ["payment"],
      primaryKind: "payment",
      nextAction: "review payment",
      isSale: false,
    });
  });

  it("payment failed outranks the delay for the next action but the delay still ranks the row", () => {
    const entry = classifyServiceException(
      row({ status: "awaiting_human_review", paymentStatus: "failed", orderDate: daysAgo(5) }),
      NOW,
    );
    expect(entry).toMatchObject({
      kinds: ["delayed", "payment"],
      primaryKind: "payment",
      nextAction: "review payment",
    });
  });

  it("awaiting payment for 3 days: review payment, still a sale in flight", () => {
    const entry = classifyServiceException(
      row({ status: "received", paymentStatus: "pending", orderDate: daysAgo(3), bcStatusId: "7" }),
      NOW,
    );
    expect(entry).toMatchObject({
      kinds: ["payment", "aged"],
      primaryKind: "payment",
      nextAction: "review payment",
      isSale: true,
    });
  });

  it("a failed supplier workflow: contact supplier, whatever else holds", () => {
    const entry = classifyServiceException(
      row({
        status: "awaiting_supplier",
        supplierStatus: "failed",
        orderDate: daysAgo(9),
        exceptionStatus: "flagged",
        exceptionReason: "Supplier portal rejected the SKU",
      }),
      NOW,
    );
    expect(entry).toMatchObject({
      kinds: ["delayed", "supplier", "exception"],
      primaryKind: "supplier",
      nextAction: "contact supplier",
    });
  });

  it("a flagged fresh order: resolve exception", () => {
    const entry = classifyServiceException(
      row({ exceptionStatus: "flagged", exceptionReason: "Address does not match" }),
      NOW,
    );
    expect(entry).toMatchObject({
      kinds: ["exception"],
      nextAction: "resolve exception",
      exceptionReason: "Address does not match",
    });
    expect(entry?.delayReason).toBeNull();
  });
});

describe("classifyServiceException — repeat contact and tasks", () => {
  it("a task ever raised on the order marks it a repeat contact", () => {
    const entry = classifyServiceException(
      row({ orderDate: daysAgo(8), taskCount: 1, openTaskId: null }),
      NOW,
    );
    expect(entry).toMatchObject({ repeatContact: true, openTaskId: null, taskCount: 1 });
  });

  it("more than one exception on the order marks it a repeat contact; one does not", () => {
    expect(
      classifyServiceException(
        row({ orderDate: daysAgo(8), exceptionStatus: "flagged", exceptionCount: 1 }),
        NOW,
      ),
    ).toMatchObject({ repeatContact: false });
    expect(
      classifyServiceException(
        row({ orderDate: daysAgo(8), exceptionStatus: "flagged", exceptionCount: 2 }),
        NOW,
      ),
    ).toMatchObject({ repeatContact: true });
  });

  it("the open task id is carried through for the link", () => {
    expect(
      classifyServiceException(
        row({ orderDate: daysAgo(8), taskCount: 2, openTaskId: "task_9" }),
        NOW,
      ),
    ).toMatchObject({ openTaskId: "task_9" });
  });

  it("the entry carries no customer field", () => {
    const entry = classifyServiceException(row({ orderDate: daysAgo(8) }), NOW)!;
    const keys = Object.keys(entry).join(",");
    expect(keys).not.toMatch(/customer|email|firstName|lastName|companyName|phone|address/i);
  });
});

describe("assembleServiceExceptionWorklist", () => {
  const rows: ServiceExceptionOrderRow[] = [
    row({ id: "fresh", orderNumber: "1", orderDate: daysAgo(1) }),
    row({ id: "aged", orderNumber: "2", orderDate: daysAgo(4) }),
    row({ id: "delayed_short", orderNumber: "3", orderDate: daysAgo(8) }),
    row({ id: "delayed_long", orderNumber: "4", orderDate: daysAgo(20), taskCount: 1 }),
    row({
      id: "flagged",
      orderNumber: "5",
      exceptionStatus: "flagged",
      exceptionReason: "x",
      openTaskId: "t1",
      taskCount: 1,
    }),
    row({
      id: "disputed",
      orderNumber: "6",
      status: "awaiting_human_review",
      paymentStatus: "failed",
    }),
    row({
      id: "supplier",
      orderNumber: "7",
      status: "in_supplier_queue",
      supplierStatus: "failed",
      orderDate: daysAgo(2),
    }),
  ];
  const worklist = assembleServiceExceptionWorklist({
    rows,
    now: NOW,
    windowStart: daysAgo(120),
    storeId: null,
    rowLimit: 500,
  });

  it("drops rows that need nothing and ranks the rest: delayed, supplier, exception, payment, aged", () => {
    expect(worklist.entries.map((e) => e.orderId)).toEqual([
      "delayed_long",
      "delayed_short",
      "supplier",
      "flagged",
      "disputed",
      "aged",
    ]);
  });

  it("counts by kind, by action, repeat contact, open tasks and non-sales", () => {
    expect(worklist.counts.byKind).toEqual({
      delayed: 2,
      supplier: 1,
      exception: 1,
      payment: 1,
      aged: 1,
    });
    expect(worklist.counts.byAction).toEqual({
      "confirm shipment": 3,
      "contact supplier": 1,
      "review payment": 1,
      "confirm delivery": 0,
      "complete review": 0,
      "resolve exception": 1,
    });
    expect(worklist.counts.repeatContact).toBe(2);
    expect(worklist.counts.withOpenTask).toBe(1);
    expect(worklist.counts.nonSale).toBe(1);
  });

  it("stamps the computation and reports the row cap", () => {
    expect(worklist).toMatchObject({
      computedAt: NOW.toISOString(),
      windowStart: daysAgo(120).toISOString(),
      storeId: null,
      rowCount: 7,
      rowLimitReached: false,
    });
    expect(
      assembleServiceExceptionWorklist({
        rows,
        now: NOW,
        windowStart: daysAgo(120),
        storeId: "store_ca",
        rowLimit: 7,
      }).rowLimitReached,
    ).toBe(true);
  });
});

describe("serviceExceptionOrdersSql", () => {
  const since = daysAgo(120);

  it("is bounded by orderDate and a LIMIT, reads active or flagged orders, and names no customer column", () => {
    const sql = serviceExceptionOrdersSql({ since, storeId: null, limit: 500 });
    expect(sql.text).toMatch(/o\."orderDate" >= \$1/);
    expect(sql.text).toMatch(/LIMIT \$2/);
    expect(sql.values).toEqual([since, 500]);
    expect(sql.text).toContain(
      "o.status IN ('received', 'processing', 'awaiting_supplier', 'in_supplier_queue', 'awaiting_human_review', 'shipped')",
    );
    expect(sql.text).toContain(`o."exceptionStatus" IN ('flagged', 'in_review')`);
    // Incomplete checkouts are active by status; without this they could fill the LIMIT.
    expect(sql.text.replace(/\s+/g, " ")).toContain(
      `AND NOT ( (o.metadata -> 'bcRaw' ->> 'status_id') = '0' AND o."exceptionStatus" NOT IN ('flagged', 'in_review') )`,
    );
    expect(sql.text).toMatch(/ORDER BY o\."orderDate" ASC, o\.id ASC/);
    expect(sql.text).not.toMatch(/customers|"customerId"|email|firstName|lastName|billing/);
  });

  it("scopes to a store when asked", () => {
    const sql = serviceExceptionOrdersSql({ since, storeId: "store_ca", limit: 500 });
    expect(sql.text).toMatch(/AND o\."storeId" = \$2/);
    expect(sql.values).toEqual([since, "store_ca", 500]);
  });

  it("reads one order by id for the assign path", () => {
    const sql = serviceExceptionOrdersSql({ orderId: "ord_1" });
    expect(sql.text).toMatch(/WHERE o\.id = \$1/);
    expect(sql.text).toMatch(/LIMIT \$2/);
    expect(sql.values).toEqual(["ord_1", 1]);
    expect(sql.text).not.toMatch(/"orderDate" >=/);
  });

  it("builds shipment timestamps as UTC ISO strings in SQL", () => {
    const sql = serviceExceptionOrdersSql({ since, storeId: null, limit: 500 });
    expect(sql.text).toContain(`to_char(x."shippedAt", 'YYYY-MM-DD"T"HH24:MI:SS"Z"')`);
  });
});
