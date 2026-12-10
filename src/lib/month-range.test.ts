import { describe, expect, it } from "vitest";

import { monthRange, recentMonths } from "./month-range";

const now = new Date("2026-12-10T01:00:00Z");

describe("monthRange", () => {
  it("covers a whole UTC month, inclusive at both ends", () => {
    const r = monthRange("2026-09", now)!;
    expect(r.rangeStart.toISOString()).toBe("2026-09-01T00:00:00.000Z");
    expect(r.rangeEnd.toISOString()).toBe("2026-09-30T23:59:59.999Z");
    expect(r.label).toBe("September 2026");
    expect(r.month).toBe("2026-09");
  });

  it("handles December and a leap February", () => {
    expect(monthRange("2025-12", now)!.rangeEnd.toISOString()).toBe("2025-12-31T23:59:59.999Z");
    expect(monthRange("2024-02", now)!.rangeEnd.toISOString()).toBe("2024-02-29T23:59:59.999Z");
  });

  it("allows the current month and refuses a future one or a malformed key", () => {
    expect(monthRange("2026-12", now)).not.toBeNull();
    expect(monthRange("2027-01", now)).toBeNull();
    expect(monthRange("2026-13", now)).toBeNull();
    expect(monthRange("2026-9", now)).toBeNull();
    expect(monthRange("september", now)).toBeNull();
    expect(monthRange("", now)).toBeNull();
  });
});

describe("recentMonths", () => {
  it("lists the newest first, marks the open month, and crosses the year", () => {
    const months = recentMonths(now, 4);
    expect(months).toEqual([
      { month: "2026-12", label: "December 2026 (month to date)" },
      { month: "2026-11", label: "November 2026" },
      { month: "2026-10", label: "October 2026" },
      { month: "2026-09", label: "September 2026" },
    ]);
    expect(recentMonths(new Date("2027-01-15T00:00:00Z"), 2)[1]!.month).toBe("2026-12");
  });
});
