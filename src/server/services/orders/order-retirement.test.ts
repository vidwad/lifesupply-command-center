/**
 * Retiring orders the store no longer has (DAT-01q, December 11, 2026).
 *
 * Behaviour: only a 404 from the order's own store, read in the run, retires
 * it; every other answer leaves it live; the write re-asserts the walk's
 * evidence; a dry run writes nothing; linked customers are recomputed
 * through the shared path. Canaries: this module is the only writer of an
 * order's deletedAt, nothing in the application hard-deletes an order, and
 * the sync reinstates an order the store returns again.
 */
import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";

import { beforeEach, describe, expect, it, vi } from "vitest";

import type {
  CandidateRow,
  FullOrderWalk,
} from "@/server/services/data-quality/unreturned-orders-reads";
import type { StoreAnswer, StoreReading } from "@/server/services/data-quality/unreturned-orders";

const mocks = vi.hoisted(() => ({
  storeFindMany: vi.fn(),
  orderCount: vi.fn(),
  orderUpdateMany: vi.fn(),
  exceptionCount: vi.fn(),
  customerFindMany: vi.fn(),
  latestFullOrderWalk: vi.fn(),
  selectUnreturnedCandidates: vi.fn(),
  countUnreturnedCandidates: vi.fn(),
  latestWalkedOrder: vi.fn(),
  storeOrderReader: vi.fn(),
  writeAudit: vi.fn(),
  recompute: vi.fn(),
}));

vi.mock("@/server/db/client", () => ({
  prisma: {
    store: { findMany: mocks.storeFindMany },
    order: { count: mocks.orderCount, updateMany: mocks.orderUpdateMany },
    exception: { count: mocks.exceptionCount },
    customer: { findMany: mocks.customerFindMany },
  },
}));
vi.mock("@/server/services/data-quality/unreturned-orders-reads", () => ({
  latestFullOrderWalk: mocks.latestFullOrderWalk,
  selectUnreturnedCandidates: mocks.selectUnreturnedCandidates,
  countUnreturnedCandidates: mocks.countUnreturnedCandidates,
  latestWalkedOrder: mocks.latestWalkedOrder,
  storeOrderReader: mocks.storeOrderReader,
}));
vi.mock("@/server/audit", () => ({ writeAudit: mocks.writeAudit }));
vi.mock("@/server/services/customers/lifetime-metrics", () => ({
  recomputeCustomerLifetimeMetrics: mocks.recompute,
}));

import {
  controlRefusal,
  ORDER_RETIREMENT_AUDIT_ROW_CAP,
  orderRetirementDecision,
  retireUnreturnedOrders,
  retiresOnAnswer,
} from "./order-retirement";

const WALK: FullOrderWalk = {
  syncLogId: "log_1",
  startedAt: new Date("2026-12-10T12:00:00Z"),
  recordsFailed: 0,
  ordersScanned: 95_000,
};

const candidate = (sourceId: string, over: Partial<CandidateRow> = {}): CandidateRow => ({
  id: `ord_${sourceId}`,
  sourceId,
  orderDate: new Date("2026-03-01T10:00:00Z"),
  status: "received",
  paymentStatus: "pending",
  customerId: `cus_${sourceId}`,
  customerLinked: true,
  copyOfOtherStore: false,
  ...over,
});

/** A store reading that classifies as `answer` for a candidate dated 2026-03-01T10:00Z. */
function readingFor(answer: StoreAnswer): StoreReading {
  const same = new Date("2026-03-01T10:00:00Z");
  switch (answer) {
    case "gone":
      return { kind: "not_found" };
    case "unreadable":
      return { kind: "failed", status: 500 };
    case "different_order":
      return {
        kind: "found",
        statusId: 10,
        isDeleted: false,
        createdAt: new Date("2015-01-01T00:00:00Z"),
      };
    case "archived":
      return { kind: "found", statusId: 10, isDeleted: true, createdAt: same };
    case "incomplete":
      return { kind: "found", statusId: 0, isDeleted: false, createdAt: same };
    case "listed":
      return { kind: "found", statusId: 10, isDeleted: false, createdAt: same };
  }
}

/** The positive control: the store's newest order the walk wrote. */
const CONTROL = { sourceId: "ctl", orderDate: new Date("2026-12-10T09:30:00Z") };
const CONTROL_FOUND: StoreReading = {
  kind: "found",
  statusId: 10,
  isDeleted: false,
  createdAt: CONTROL.orderDate,
};

/** A reader that returns the control order as the store would, and `inner` for the rest. */
function withControl(inner: (sourceId: string) => Promise<StoreReading>) {
  return async (sourceId: string) =>
    sourceId === CONTROL.sourceId ? CONTROL_FOUND : inner(sourceId);
}

beforeEach(() => {
  vi.clearAllMocks();
  mocks.latestWalkedOrder.mockResolvedValue(CONTROL);
  mocks.storeFindMany.mockResolvedValue([{ id: "store_ca" }, { id: "store_wm" }]);
  mocks.orderCount.mockResolvedValue(10_000);
  mocks.orderUpdateMany.mockResolvedValue({ count: 1 });
  mocks.exceptionCount.mockResolvedValue(0);
  mocks.customerFindMany.mockResolvedValue([{ storeId: "store_ca" }]);
  mocks.latestFullOrderWalk.mockResolvedValue(WALK);
  mocks.recompute.mockResolvedValue(3);
});

describe("retiresOnAnswer", () => {
  it("retires on a 404 and on nothing else", () => {
    expect(retiresOnAnswer("gone")).toBe(true);
    for (const answer of [
      "different_order",
      "listed",
      "archived",
      "incomplete",
      "unreadable",
    ] as const) {
      expect(retiresOnAnswer(answer)).toBe(false);
    }
  });
});

describe("orderRetirementDecision", () => {
  it("refuses without a walk, with failed records, or without a recorded count", () => {
    expect(orderRetirementDecision({ walk: null, liveCount: 10, candidateCount: 1 }).retire).toBe(
      false,
    );
    expect(
      orderRetirementDecision({
        walk: { ...WALK, recordsFailed: 2 },
        liveCount: 10,
        candidateCount: 1,
      }).retire,
    ).toBe(false);
    expect(
      orderRetirementDecision({
        walk: { ...WALK, ordersScanned: null },
        liveCount: 10,
        candidateCount: 1,
      }).retire,
    ).toBe(false);
  });

  it("refuses when more than a fifth of the store's live orders are absent", () => {
    expect(orderRetirementDecision({ walk: WALK, liveCount: 100, candidateCount: 21 })).toEqual({
      retire: false,
      reason: expect.stringContaining("21 of 100"),
    });
    expect(orderRetirementDecision({ walk: WALK, liveCount: 100, candidateCount: 20 })).toEqual({
      retire: true,
    });
  });
});

describe("retireUnreturnedOrders", () => {
  const answers: StoreAnswer[] = [
    "gone",
    "different_order",
    "listed",
    "archived",
    "incomplete",
    "unreadable",
  ];

  it("retires only the order the store answers 404 to, and leaves every other answer live", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue(answers.map((_, i) => candidate(String(i))));
    const read = vi.fn(async (sourceId: string) => readingFor(answers[Number(sourceId)]!));

    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      actorUserId: "usr_1",
      readOrder: withControl(read),
    });

    expect(read).toHaveBeenCalledTimes(answers.length);
    expect(mocks.orderUpdateMany).toHaveBeenCalledTimes(1);
    expect(mocks.orderUpdateMany).toHaveBeenCalledWith({
      where: {
        id: "ord_0",
        storeId: "store_ca",
        deletedAt: null,
        updatedAt: { lt: WALK.startedAt },
      },
      data: { deletedAt: expect.any(Date) },
    });
    expect(run).toMatchObject({ refused: null, gone: 1, goneSales: 1, retired: 1, applied: true });
    expect(Object.fromEntries(run.survey.byAnswer.map((r) => [r.answer, r.orders]))).toEqual(
      Object.fromEntries(answers.map((a) => [a, 1])),
    );
  });

  it("reads each candidate before writing it", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1"), candidate("2")]);
    const events: string[] = [];
    const read = vi.fn(async (sourceId: string) => {
      events.push(`read ${sourceId}`);
      return readingFor("gone");
    });
    mocks.orderUpdateMany.mockImplementation(async (q: { where: { id: string } }) => {
      events.push(`write ${q.where.id}`);
      return { count: 1 };
    });
    await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(read),
    });
    expect(events).toEqual(["read 1", "write ord_1", "read 2", "write ord_2"]);
  });

  it("writes nothing on a dry run, and reports what it would retire", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([
      candidate("1"),
      candidate("2", { paymentStatus: "failed" }),
    ]);
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: false,
      readOrder: withControl(async () => readingFor("gone")),
    });
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
    expect(mocks.writeAudit).not.toHaveBeenCalled();
    expect(mocks.recompute).not.toHaveBeenCalled();
    expect(run).toMatchObject({ gone: 2, goneSales: 1, retired: 0, applied: false });
  });

  it("leaves an order the sync touched between the read and the write", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1")]);
    mocks.orderUpdateMany.mockResolvedValue({ count: 0 });
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(async () => readingFor("gone")),
    });
    expect(run).toMatchObject({ gone: 1, retired: 0, leftChanged: 1, applied: false });
    expect(mocks.writeAudit).not.toHaveBeenCalled();
    expect(mocks.recompute).not.toHaveBeenCalled();
  });

  it("refuses the whole run on a bad walk without reading the store", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1")]);
    mocks.latestFullOrderWalk.mockResolvedValue({ ...WALK, recordsFailed: 1 });
    const read = vi.fn();
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(read),
    });
    expect(run.refused).toMatch(/failed to store 1/);
    expect(run.survey.candidates).toBe(1);
    expect(read).not.toHaveBeenCalled();
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
  });

  it("weighs every candidate against the share guard, not only a --limit's", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1"), candidate("2")]);
    mocks.countUnreturnedCandidates.mockResolvedValue(5_000);
    const read = vi.fn();
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      limit: 2,
      readOrder: withControl(read),
    });
    expect(run.refused).toMatch(/5000 of 10000/);
    expect(read).not.toHaveBeenCalled();
  });

  it("refuses when the store cannot be read rather than retiring blind", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1")]);
    mocks.storeOrderReader.mockResolvedValue({ ok: false, reason: "no connection" });
    const run = await retireUnreturnedOrders({ storeId: "store_ca", apply: true });
    expect(run.refused).toMatch(/cannot be read: no connection/);
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
  });

  it("recomputes linked customers through the shared path, per store, and audits each order", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([
      candidate("1"),
      candidate("2", { customerId: null, customerLinked: false }),
    ]);
    mocks.customerFindMany.mockResolvedValue([{ storeId: "store_ca" }, { storeId: "store_wm" }]);
    mocks.exceptionCount.mockResolvedValue(4);
    const run = await retireUnreturnedOrders({
      storeId: "store_wm",
      apply: true,
      actorUserId: "usr_1",
      readOrder: withControl(async () => readingFor("gone")),
    });
    expect(mocks.customerFindMany).toHaveBeenCalledWith({
      where: { id: { in: ["cus_1"] } },
      select: { storeId: true },
    });
    expect(mocks.recompute.mock.calls).toEqual([
      [{ storeId: "store_ca" }],
      [{ storeId: "store_wm" }],
    ]);
    expect(run.customersRecomputed).toBe(6);
    expect(run.openExceptions).toBe(4);
    expect(mocks.writeAudit).toHaveBeenCalledTimes(2);
    const row = mocks.writeAudit.mock.calls[0]![0] as Record<string, unknown>;
    expect(row).toMatchObject({
      action: "order.retired_from_store",
      entityType: "Order",
      entityId: "ord_1",
      actorUserId: "usr_1",
    });
    // Ids, dates and the store's answer: no customer details, no amounts.
    expect(JSON.stringify(row)).not.toMatch(/email|firstName|lastName|grandTotal|cus_/);
  });

  it("writes one summary audit row beyond the cap", async () => {
    const many = Array.from({ length: ORDER_RETIREMENT_AUDIT_ROW_CAP + 3 }, (_, i) =>
      candidate(String(i), { customerId: null, customerLinked: false }),
    );
    mocks.selectUnreturnedCandidates.mockResolvedValue(many);
    mocks.orderCount.mockResolvedValue(100_000);
    await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(async () => readingFor("gone")),
    });
    expect(mocks.writeAudit).toHaveBeenCalledTimes(ORDER_RETIREMENT_AUDIT_ROW_CAP + 1);
    const last = mocks.writeAudit.mock.calls.at(-1)![0] as { afterData: { summaryOf: number } };
    expect(last.afterData.summaryOf).toBe(3);
  });
});

describe("a failure partway through an applied run (F1 of the PR #335 review)", () => {
  it("still audits and recomputes every order already retired, then rethrows", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1"), candidate("2")]);
    mocks.orderUpdateMany
      .mockResolvedValueOnce({ count: 1 })
      .mockRejectedValueOnce(new Error("connection reset"));

    await expect(
      retireUnreturnedOrders({
        storeId: "store_ca",
        apply: true,
        actorUserId: "usr_1",
        readOrder: withControl(async () => readingFor("gone")),
      }),
    ).rejects.toThrow("connection reset");

    expect(mocks.orderUpdateMany).toHaveBeenCalledTimes(2);
    expect(mocks.writeAudit).toHaveBeenCalledTimes(1);
    expect(mocks.writeAudit.mock.calls[0]![0]).toMatchObject({
      action: "order.retired_from_store",
      entityId: "ord_1",
    });
    expect(mocks.customerFindMany).toHaveBeenCalledWith({
      where: { id: { in: ["cus_1"] } },
      select: { storeId: true },
    });
    expect(mocks.recompute).toHaveBeenCalledWith({ storeId: "store_ca" });
  });

  it("writes each per-order audit row before the next order is read", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1"), candidate("2")]);
    const events: string[] = [];
    mocks.writeAudit.mockImplementation(async (row: { entityId: string }) => {
      events.push(`audit ${row.entityId}`);
    });
    await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(async (sourceId) => {
        events.push(`read ${sourceId}`);
        return readingFor("gone");
      }),
    });
    expect(events).toEqual(["read 1", "audit ord_1", "read 2", "audit ord_2"]);
  });
});

describe("the positive control (F2 of the PR #335 review)", () => {
  const read404 = async (): Promise<StoreReading> => ({ kind: "not_found" });

  it("refuses the whole store when the store answers 404 for an order its walk returned", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1"), candidate("2")]);
    const read = vi.fn(read404);
    const run = await retireUnreturnedOrders({ storeId: "store_ca", apply: true, readOrder: read });
    expect(run.refused).toMatch(/^Positive control failed on order ctl: the store answered 404/);
    expect(read).toHaveBeenCalledTimes(1);
    expect(read).toHaveBeenCalledWith("ctl");
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
    expect(run.survey.candidates).toBe(2);
    expect(run.gone).toBe(0);
  });

  it("refuses when the control order comes back with another creation time", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1")]);
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: async (sourceId) =>
        sourceId === "ctl"
          ? { ...CONTROL_FOUND, createdAt: new Date("2015-01-01T00:00:00Z") }
          : readingFor("gone"),
    });
    expect(run.refused).toMatch(/different order/);
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
  });

  it("refuses when there is no order written by the walk to check against", async () => {
    mocks.selectUnreturnedCandidates.mockResolvedValue([candidate("1")]);
    mocks.latestWalkedOrder.mockResolvedValue(null);
    const run = await retireUnreturnedOrders({
      storeId: "store_ca",
      apply: true,
      readOrder: withControl(async () => readingFor("gone")),
    });
    expect(run.refused).toMatch(/no order written by the walk/);
    expect(mocks.orderUpdateMany).not.toHaveBeenCalled();
  });

  it("accepts only a 200 with the stored creation time", () => {
    const at = CONTROL.orderDate;
    expect(controlRefusal(CONTROL_FOUND, at)).toBeNull();
    expect(controlRefusal({ kind: "not_found" }, at)).toMatch(/404/);
    expect(controlRefusal({ kind: "failed", status: 401 }, at)).toMatch(/401/);
    expect(controlRefusal({ ...CONTROL_FOUND, createdAt: null }, at)).toMatch(/creation time/);
  });
});

// ---------------------------------------------------------------------------
// Source canaries
// ---------------------------------------------------------------------------

const ROOT = join(__dirname, "..", "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
const stripComments = (source: string): string =>
  source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
function collectSource(dir: string): string[] {
  const out: string[] = [];
  for (const entry of readdirSync(dir)) {
    if (entry === "node_modules" || entry.startsWith(".")) continue;
    const full = join(dir, entry);
    if (statSync(full).isDirectory()) out.push(...collectSource(full));
    else if (/\.(ts|tsx)$/.test(entry) && !/\.test\.tsx?$/.test(entry)) out.push(full);
  }
  return out;
}
const rel = (file: string) => file.slice(ROOT.length + 1).replace(/\\/g, "/");
const MODULE = "src/server/services/orders/order-retirement.ts";
const sources = () => [
  ...collectSource(join(ROOT, "src")),
  ...collectSource(join(ROOT, "scripts")),
];

describe("retiring an order the store no longer has", () => {
  it("is the only place an order's deletedAt is set, and the sync only ever clears it", () => {
    const offenders: string[] = [];
    for (const file of sources()) {
      if (rel(file) === MODULE) continue;
      const code = stripComments(readFileSync(file, "utf8"));
      const writesOrders = /\.order\.(update|updateMany|upsert|create|createMany)\(/.test(code);
      // A write to an order that names deletedAt with anything but null
      // (the sync's reinstatement) is a retirement happening elsewhere.
      if (writesOrders && /deletedAt:\s*(?!null\b|true\b)[\w.]+/.test(code))
        offenders.push(rel(file));
      if (/UPDATE\s+"?orders"?\b[\s\S]{0,400}?"deletedAt"\s*=/i.test(code))
        offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
    const code = stripComments(read(MODULE));
    expect(code.match(/prisma\.order\.updateMany\(/g)?.length).toBe(1);
    expect(code).toContain("data: { deletedAt: retiredAt }");
    expect(code).toContain("updatedAt: { lt: walk.startedAt }");
    expect(code).toContain("if (!retiresOnAnswer(answer)) continue;");
    expect(code).toContain('return answer === "gone";');
  });

  it("audits every retirement and recomputes through the shared lifetime path", () => {
    const code = stripComments(read(MODULE));
    expect(code).toContain('action: "order.retired_from_store"');
    expect(code).toContain("recomputeCustomerLifetimeMetrics({ storeId })");
    expect(code).not.toMatch(/\$executeRaw|\$queryRaw/);
    const script = stripComments(read("scripts/data-quality/retire-unreturned-orders.ts"));
    expect(script).toContain('action: "orders.retirement_run"');
    expect(script).not.toMatch(/\.order\.(update|updateMany|upsert|create)\(/);
  });

  it("nothing in the application hard-deletes an order", () => {
    const offenders: string[] = [];
    for (const file of collectSource(join(ROOT, "src"))) {
      const code = stripComments(readFileSync(file, "utf8"));
      if (/prisma\.order\.(delete|deleteMany)\(/.test(code)) offenders.push(rel(file));
      if (/DELETE FROM\s+"?orders"?/i.test(code)) offenders.push(rel(file));
    }
    expect(offenders).toEqual([]);
  });

  it("the order sync reinstates an order the store returns again", () => {
    const mapper = stripComments(read("src/server/integrations/bigcommerce/sync/order-mapper.ts"));
    expect(mapper).toContain("deletedAt: null,");
    const sync = stripComments(read("src/server/integrations/bigcommerce/sync/sync-orders.ts"));
    expect(sync).toContain("update: update as Prisma.OrderUncheckedUpdateInput,");
  });
});
