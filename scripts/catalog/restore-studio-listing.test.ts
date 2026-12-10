/**
 * The listing-restore script's argument rules and production guard (DAT-01n).
 */
import { describe, expect, it } from "vitest";

import { isProductionEnvironment, parseArgs, PRODUCTION_ACK } from "./restore-studio-listing";

describe("parseArgs", () => {
  it("dry-runs by default and collects every id", () => {
    expect(
      parseArgs([
        "--actor-email",
        "owner@example.com",
        "--store",
        "LifeSupply.ca",
        "--bigcommerce-id",
        "39656",
        "--bigcommerce-id",
        "42414",
      ]),
    ).toEqual({
      actorEmail: "owner@example.com",
      store: "LifeSupply.ca",
      bigCommerceIds: ["39656", "42414"],
      apply: false,
      acknowledged: false,
    });
  });

  it("needs an actor, a store and at least one id", () => {
    expect(parseArgs(["--store", "LifeSupply.ca", "--bigcommerce-id", "1"])).toHaveProperty(
      "error",
    );
    expect(parseArgs(["--actor-email", "a@b.c", "--bigcommerce-id", "1"])).toMatchObject({
      error: expect.stringMatching(/ids repeat across stores/),
    });
    expect(parseArgs(["--actor-email", "a@b.c", "--store", "LifeSupply.ca"])).toHaveProperty(
      "error",
    );
  });

  it("rejects a non-numeric id and unknown arguments", () => {
    const base = ["--actor-email", "a@b.c", "--store", "LifeSupply.ca"];
    expect(parseArgs([...base, "--bigcommerce-id", "abc"])).toHaveProperty("error");
    expect(parseArgs([...base, "--bigcommerce-id", "1", "--everything"])).toHaveProperty("error");
  });

  it("records --apply and the production acknowledgement separately", () => {
    const parsed = parseArgs([
      "--actor-email",
      "a@b.c",
      "--store",
      "LifeSupply.ca",
      "--bigcommerce-id",
      "1",
      "--apply",
      PRODUCTION_ACK,
    ]);
    expect(parsed).toMatchObject({ apply: true, acknowledged: true });
  });
});

describe("isProductionEnvironment", () => {
  it("treats Render and production settings as production", () => {
    expect(isProductionEnvironment({ RENDER: "true" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "production" })).toBe(true);
    expect(isProductionEnvironment({ NODE_ENV: "development" })).toBe(false);
  });
});
