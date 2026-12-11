/**
 * The assistant's page context keeps the seed label whole (DAT-01o): filter
 * values are capped at 120 characters, except `dataSource`, which carries the
 * sample-data notice and its row count.
 */
import { describe, expect, it, vi } from "vitest";

vi.mock("@/server/auth", () => ({ auth: vi.fn() }));

import { sanitisePageContext } from "./route";

describe("sanitisePageContext", () => {
  const notice =
    "Sample data: revenue, gross profit, gross margin, operating income, cash and the six-period trend come from seed rows, not QuickBooks; QuickBooks is not configured. 16 of 16 rows are seed.";

  it("keeps the data-source notice whole", () => {
    const ctx = sanitisePageContext({ route: "/dashboard", filters: { dataSource: notice } });
    expect(ctx?.filters?.dataSource).toBe(notice);
  });

  it("still caps other filters at 120 characters", () => {
    const ctx = sanitisePageContext({ route: "/dashboard", filters: { period: "x".repeat(300) } });
    expect(ctx?.filters?.period).toHaveLength(120);
  });

  it("caps the data source too, at 260", () => {
    const ctx = sanitisePageContext({
      route: "/dashboard",
      filters: { dataSource: "y".repeat(400) },
    });
    expect(ctx?.filters?.dataSource).toHaveLength(260);
  });
});
