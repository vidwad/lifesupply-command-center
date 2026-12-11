import { describe, expect, it } from "vitest";
import {
  classifyReading,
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
  it("maps each store answer", () => {
    expect(classifyReading({ kind: "not_found" })).toBe("gone");
    expect(classifyReading({ kind: "failed", status: 401 })).toBe("unreadable");
    expect(classifyReading({ kind: "found", statusId: 0, isDeleted: true })).toBe("archived");
    expect(classifyReading({ kind: "found", statusId: 0, isDeleted: false })).toBe("incomplete");
    expect(classifyReading({ kind: "found", statusId: 10, isDeleted: false })).toBe("listed");
    expect(classifyReading({ kind: "found", statusId: null, isDeleted: false })).toBe("listed");
  });
});

describe("readingFromResponse", () => {
  it("reads 404, 200 and failures", () => {
    expect(readingFromResponse(404, "")).toEqual({ kind: "not_found" });
    expect(readingFromResponse(200, '{"status_id":0,"is_deleted":true}')).toEqual({
      kind: "found",
      statusId: 0,
      isDeleted: true,
    });
    expect(readingFromResponse(200, '{"status_id":"x"}')).toEqual({
      kind: "found",
      statusId: null,
      isDeleted: false,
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
