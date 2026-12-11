import { describe, expect, it } from "vitest";
import {
  classifyReading,
  excessLine,
  lifetimeOrderExcess,
  copyKey,
  copyKeys,
  formatSurvey,
  readingFromResponse,
  summarise,
  type SurveyedCandidate,
} from "./unreturned-orders";

const row = (over: Partial<SurveyedCandidate>): SurveyedCandidate => ({
  id: "o1",
  sourceId: "100",
  orderDate: new Date("2026-03-01T00:00:00Z"),
  status: "received",
  paymentStatus: "failed",
  customerLinked: false,
  copyOfOtherStore: false,
  answer: "archived",
  ...over,
});

describe("classifyReading", () => {
  const stored = new Date("2026-03-01T10:00:00Z");
  const found = (over: {
    statusId?: number | null;
    isDeleted?: boolean;
    createdAt?: Date | null;
  }) => ({
    kind: "found" as const,
    statusId: 0,
    isDeleted: false,
    createdAt: stored,
    ...over,
  });
  it("maps each store answer", () => {
    expect(classifyReading({ kind: "not_found" }, stored)).toBe("gone");
    expect(classifyReading({ kind: "failed", status: 401 }, stored)).toBe("unreadable");
    expect(classifyReading(found({ isDeleted: true }), stored)).toBe("archived");
    expect(classifyReading(found({}), stored)).toBe("incomplete");
    expect(classifyReading(found({ statusId: 10 }), stored)).toBe("listed");
    expect(classifyReading(found({ statusId: null }), stored)).toBe("listed");
  });
  it("calls an order created at another time a different order", () => {
    const other = new Date("2014-02-12T00:00:00Z");
    expect(classifyReading(found({ isDeleted: true, createdAt: other }), stored)).toBe(
      "different_order",
    );
    expect(classifyReading(found({ createdAt: new Date(stored.getTime() + 1000) }), stored)).toBe(
      "incomplete",
    );
    expect(classifyReading(found({ createdAt: null }), stored)).toBe("incomplete");
  });
});

describe("readingFromResponse", () => {
  it("reads 404, 200 and failures", () => {
    expect(readingFromResponse(404, "")).toEqual({ kind: "not_found" });
    expect(
      readingFromResponse(
        200,
        '{"status_id":0,"is_deleted":true,"date_created":"Tue, 01 Mar 2026 10:00:00 +0000"}',
      ),
    ).toEqual({
      kind: "found",
      statusId: 0,
      isDeleted: true,
      createdAt: new Date("2026-03-01T10:00:00Z"),
    });
    expect(readingFromResponse(200, '{"status_id":"x","date_created":"nonsense"}')).toEqual({
      kind: "found",
      statusId: null,
      isDeleted: false,
      createdAt: null,
    });
    expect(readingFromResponse(200, "not json")).toEqual({ kind: "failed", status: 200 });
    expect(readingFromResponse(500, "")).toEqual({ kind: "failed", status: 500 });
    expect(readingFromResponse("network", "")).toEqual({ kind: "failed", status: "network" });
  });
});

describe("copy detection", () => {
  it("matches on id, date and total to the cent", () => {
    const d = new Date("2014-02-12T00:00:00Z");
    const keys = copyKeys([{ sourceId: "7", orderDate: d, grandTotal: "12.5" }]);
    expect(keys.has(copyKey("7", d, "12.50"))).toBe(true);
    expect(keys.has(copyKey("7", d, "12.51"))).toBe(false);
    expect(keys.has(copyKey("8", d, "12.50"))).toBe(false);
    expect(keys.has(copyKey("7", new Date("2014-02-13T00:00:00Z"), "12.50"))).toBe(false);
  });
});

describe("summarise", () => {
  it("counts by answer, sale rule and year", () => {
    const survey = summarise([
      row({ id: "a", answer: "archived" }),
      row({ id: "b", answer: "archived", paymentStatus: "pending", customerLinked: true }),
      row({
        id: "c",
        answer: "gone",
        status: "shipped",
        paymentStatus: "paid",
        copyOfOtherStore: true,
        orderDate: new Date("2014-05-01T00:00:00Z"),
      }),
    ]);
    expect(survey.candidates).toBe(3);
    expect(survey.sales).toBe(2);
    expect(survey.copies).toBe(1);
    expect(survey.byAnswer.find((r) => r.answer === "archived")).toEqual({
      answer: "archived",
      orders: 2,
      sales: 1,
      copies: 0,
      linked: 1,
    });
    expect(survey.byAnswer.find((r) => r.answer === "listed")?.orders).toBe(0);
    expect(survey.byYear).toEqual([
      { year: 2014, orders: 1, sales: 1 },
      { year: 2026, orders: 2, sales: 1 },
    ]);
    expect(survey.firstOrderDate?.toISOString().slice(0, 10)).toBe("2014-05-01");
  });

  it("prints counts and no amounts", () => {
    const lines = formatSurvey(
      "Store",
      new Date("2026-12-10T15:00:00Z"),
      summarise([row({ answer: "gone" })]),
    );
    expect(lines[0]).toContain("1 order(s) not returned");
    const text = lines.join("\n").replace(/\d{4}-\d{2}-\d{2}T[\d:.]+Z/g, "");
    expect(text).not.toMatch(/\$|\d+\.\d{2}/);
  });
});

describe("reconciliation tie-out", () => {
  it("reads the lifetime order excess", () => {
    expect(
      lifetimeOrderExcess([
        { metric: "orders.range.count", ccValue: 1, bcValue: 1 },
        { metric: "orders.lifetime.count", ccValue: 96269, bcValue: 95726 },
      ]),
    ).toBe(543);
    expect(lifetimeOrderExcess(null)).toBeNull();
    expect(lifetimeOrderExcess([{ metric: "orders.lifetime.count", ccValue: "x" }])).toBeNull();
  });
  it("says whether the candidates account for it", () => {
    const at = new Date("2026-12-11T08:44:00Z");
    expect(excessLine(543, 543, at)).toContain("equal");
    expect(excessLine(540, 543, at)).toContain("differ");
    expect(excessLine(1, null, null)).toContain("no reconciliation report");
  });
});
