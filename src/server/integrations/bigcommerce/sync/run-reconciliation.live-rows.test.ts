/**
 * The reconciliation holds BigCommerce's lifetime totals against live rows
 * only (DAT-01p): a product retired here, or a customer soft-deleted, is no
 * longer in the store, so counting it shows a gap that is not there.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const source = readFileSync(join(__dirname, "run-reconciliation.ts"), "utf8");

function countCall(model: "customer" | "product"): string {
  const match = source.match(
    new RegExp(
      `prisma\\.${model}\\.count\\(\\{ where: \\{[^}]*sourceSystem: SOURCE_SYSTEM\\b[^}]*\\} \\}\\)`,
    ),
  );
  expect(match, `prisma.${model}.count with SOURCE_SYSTEM`).not.toBeNull();
  return match![0];
}

describe("reconciliation lifetime counts", () => {
  it("counts live products only", () => {
    expect(countCall("product")).toContain("deletedAt: null");
  });

  it("counts live registered customers only", () => {
    expect(countCall("customer")).toContain("deletedAt: null");
  });
});
