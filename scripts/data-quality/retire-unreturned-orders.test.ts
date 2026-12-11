import { describe, expect, it } from "vitest";

import { summarise } from "../../src/server/services/data-quality/unreturned-orders";
import type { OrderRetirementRun } from "../../src/server/services/orders/order-retirement";
import {
  applyRefusal,
  formatRun,
  parseArgs,
  PRODUCTION_ACK,
  type Options,
} from "./retire-unreturned-orders";

describe("parseArgs", () => {
  it("is a dry run over every store by default", () => {
    expect(parseArgs([])).toEqual({
      storeId: null,
      limit: null,
      actorEmail: null,
      apply: false,
      acknowledged: false,
    });
  });

  it("reads the store, the limit and the apply flags", () => {
    expect(
      parseArgs([
        "--store",
        "s1",
        "--limit",
        "50",
        "--actor-email",
        "a@example.com",
        "--apply",
        PRODUCTION_ACK,
      ]),
    ).toEqual({
      storeId: "s1",
      limit: 50,
      actorEmail: "a@example.com",
      apply: true,
      acknowledged: true,
    });
  });

  it("refuses an apply without an actor, bad values and unknown flags", () => {
    expect(parseArgs(["--apply"])).toHaveProperty("error");
    expect(parseArgs(["--limit", "0"])).toHaveProperty("error");
    expect(parseArgs(["--store"])).toHaveProperty("error");
    expect(parseArgs(["--delete"])).toHaveProperty("error");
  });
});

describe("applyRefusal", () => {
  const apply = parseArgs(["--apply", "--actor-email", "a@example.com"]) as Options;
  it("refuses --apply on production without the acknowledgement", () => {
    expect(applyRefusal(apply, { RENDER: "true" })).toMatch(/^REFUSED/);
    expect(applyRefusal(apply, { NODE_ENV: "production" })).toMatch(/^REFUSED/);
    expect(applyRefusal({ ...apply, acknowledged: true }, { RENDER: "true" })).toBeNull();
  });
  it("never refuses a dry run, and lets a local apply through", () => {
    expect(applyRefusal(parseArgs([]) as Options, { RENDER: "true" })).toBeNull();
    expect(applyRefusal(apply, { NODE_ENV: "development" })).toBeNull();
  });
});

describe("formatRun", () => {
  const run: OrderRetirementRun = {
    storeId: "s1",
    applied: false,
    walk: { syncLogId: "log", startedAt: new Date("2026-12-10T12:00:00Z") },
    refused: null,
    survey: summarise([
      {
        id: "o1",
        sourceId: "100",
        orderDate: new Date("2026-03-01T00:00:00Z"),
        status: "received",
        paymentStatus: "pending",
        customerLinked: true,
        copyOfOtherStore: false,
        answer: "gone",
      },
    ]),
    gone: 1,
    goneSales: 1,
    retired: 0,
    leftChanged: 0,
    openExceptions: 2,
    customersRecomputed: 0,
  };

  it("prints counts by store answer and sale rule, and what a dry run would retire", () => {
    const text = formatRun("LifeSupply.ca", run, false).join("\n");
    expect(text).toContain("would retire: 1 answered 404 (1 of them count as sales today)");
    expect(text).toContain("open exceptions naming these orders: 2");
    expect(text).toMatch(/gone\s+1\s+1/);
  });

  it("prints what an apply retired, and a refusal on its own line", () => {
    const applied = formatRun("LifeSupply.ca", { ...run, retired: 1, applied: true }, true);
    expect(applied.join("\n")).toContain("retired: 1 of 1 answered 404");
    const refused = formatRun("LifeSupply.ca", { ...run, refused: "No walk." }, true);
    expect(refused.at(-1)).toBe("  REFUSED, nothing retired: No walk.");
  });

  it("never prints an amount or a customer", () => {
    const text = formatRun("LifeSupply.ca", run, true).join("\n");
    expect(text).not.toMatch(/\$|grandTotal|email|@/);
  });
});
