import { describe, expect, it } from "vitest";

import { parseReconciliationRequest } from "./reconciliation-request";

const now = new Date("2026-12-10T01:00:00Z");

describe("parseReconciliationRequest", () => {
  it("defaults to no range (the worker's last 30 days) when no month is given", () => {
    expect(parseReconciliationRequest(null, now)).toEqual({ range: undefined });
    expect(parseReconciliationRequest({}, now)).toEqual({ range: undefined });
    expect(parseReconciliationRequest({ month: "" }, now)).toEqual({ range: undefined });
  });

  it("turns a month into an inclusive UTC range with its label", () => {
    const parsed = parseReconciliationRequest({ month: "2026-10" }, now);
    expect(parsed).toEqual({
      range: {
        rangeStart: new Date("2026-10-01T00:00:00.000Z"),
        rangeEnd: new Date("2026-10-31T23:59:59.999Z"),
        label: "October 2026",
      },
    });
  });

  it("refuses a future month, a malformed key, a non-string and a non-object body", () => {
    expect(parseReconciliationRequest({ month: "2027-03" }, now)).toMatchObject({
      error: /2027-03/,
    });
    expect(parseReconciliationRequest({ month: "Oct 2026" }, now)).toMatchObject({
      error: /YYYY-MM/,
    });
    expect(parseReconciliationRequest({ month: 202610 }, now)).toMatchObject({ error: /string/ });
    expect(parseReconciliationRequest([], now)).toMatchObject({ error: /object/ });
    expect(parseReconciliationRequest("2026-10", now)).toMatchObject({ error: /object/ });
  });
});
