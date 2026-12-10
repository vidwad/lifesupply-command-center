/**
 * The hold-out is stable (the same id lands in the same bucket every time)
 * and proportionate (18 to 22% of a thousand structured ids) — the two
 * properties a no-contact control needs before anyone measures against it.
 */
import { describe, expect, it } from "vitest";

import {
  assignControlGroup,
  CONTROL_GROUP_BUCKETS,
  CONTROL_GROUP_SHARE,
  hashCustomerId,
} from "./control-group";

/** Ids shaped like the ones in the database: a prefix, then a counter or a cuid-like tail. */
function fixtureIds(count: number, shape: "counter" | "cuid"): string[] {
  const ids: string[] = [];
  for (let i = 0; i < count; i += 1) {
    if (shape === "counter") ids.push(`cust-${String(i + 1).padStart(4, "0")}`);
    else {
      // Deterministic pseudo-cuid: 24 lower-case alphanumerics from a linear congruential walk.
      let x = (i + 1) * 2654435761;
      let tail = "";
      for (let k = 0; k < 24; k += 1) {
        x = (Math.imul(x, 1664525) + 1013904223) >>> 0;
        tail += "abcdefghijklmnopqrstuvwxyz0123456789"[x % 36];
      }
      ids.push(`c${tail}`);
    }
  }
  return ids;
}

describe("hashCustomerId", () => {
  it("is deterministic and unsigned 32-bit", () => {
    expect(hashCustomerId("cust-0001")).toBe(hashCustomerId("cust-0001"));
    expect(hashCustomerId("cust-0001")).not.toBe(hashCustomerId("cust-0002"));
    expect(hashCustomerId("")).toBeGreaterThanOrEqual(0);
    expect(hashCustomerId("x")).toBeLessThanOrEqual(0xffffffff);
  });
});

describe("assignControlGroup", () => {
  it("holds out 20% in a hundred buckets, the lowest twenty", () => {
    expect(CONTROL_GROUP_SHARE).toBe(0.2);
    expect(CONTROL_GROUP_BUCKETS).toBe(100);
    for (const id of fixtureIds(50, "counter")) {
      const { bucket, control } = assignControlGroup(id);
      expect(bucket).toBeGreaterThanOrEqual(0);
      expect(bucket).toBeLessThan(100);
      expect(control).toBe(bucket < 20);
    }
  });

  it("is stable across calls and independent of anything but the id", () => {
    const ids = fixtureIds(100, "cuid");
    const first = ids.map((id) => assignControlGroup(id));
    const second = ids.map((id) => assignControlGroup(id));
    expect(second).toEqual(first);
  });

  it.each(["counter", "cuid"] as const)(
    "holds out between 18%% and 22%% of 1,000 %s-shaped ids",
    (shape) => {
      const ids = fixtureIds(1_000, shape);
      const heldOut = ids.filter((id) => assignControlGroup(id).control).length;
      expect(heldOut).toBeGreaterThanOrEqual(180);
      expect(heldOut).toBeLessThanOrEqual(220);
    },
  );

  it("honours another share when asked", () => {
    const ids = fixtureIds(1_000, "counter");
    const heldOut = ids.filter((id) => assignControlGroup(id, 0.5).control).length;
    expect(heldOut).toBeGreaterThanOrEqual(450);
    expect(heldOut).toBeLessThanOrEqual(550);
    expect(ids.some((id) => assignControlGroup(id, 0).control)).toBe(false);
  });
});
