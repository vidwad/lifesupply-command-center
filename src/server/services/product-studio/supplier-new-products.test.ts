/**
 * The list of products created from a supplier's sheet that still need
 * Product Studio: what it shows for each state, and that the module and its
 * page only read, apart from the page's use of the existing bulk action.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSupplierNewProducts } from "./supplier-new-products";

const pending = (storeProductId: string, sku: string, productId: string | null) => ({
  bigcommerceProductId: storeProductId,
  sku,
  name: `Product ${sku}`,
  completedAt: new Date("2026-12-28T12:00:00Z"),
  supplierPriceUpdateId: "u1",
  productId,
});

describe("products created from a supplier's sheet, for Product Studio", () => {
  it("separates those ready to open from those not yet synced, and counts those in Studio", () => {
    const list = buildSupplierNewProducts(
      [pending("501", "A", "pA"), pending("503", "C", null)],
      7,
    );
    expect(list.rows).toEqual([
      expect.objectContaining({ sku: "A", productId: "pA" }),
      expect.objectContaining({ sku: "C", productId: null }),
    ]);
    expect(list).toMatchObject({ ready: 1, inStudio: 7, waitingForSync: 1, truncated: false });
  });

  it("lists a product once when the record names it twice", () => {
    const list = buildSupplierNewProducts(
      [pending("501", "A", "pA"), pending("501", "A", "pA")],
      0,
    );
    expect(list.rows).toHaveLength(1);
    expect(list.truncated).toBe(false);
  });

  it("says so when more products need Studio than it lists", () => {
    const many = Array.from({ length: 5 }, (_, i) => pending(String(600 + i), `S${i}`, `p${i}`));
    const list = buildSupplierNewProducts(many, 0, 3);
    expect(list.rows.map((row) => row.sku)).toEqual(["S0", "S1", "S2"]);
    expect(list).toMatchObject({ ready: 3, truncated: true });
  });
});

describe("the list only reads", () => {
  const ROOT = join(__dirname, "../../..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");
  const SERVICE = "server/services/product-studio/supplier-new-products.ts";
  const PAGE = "app/(dashboard)/products/studio/supplier-new/page.tsx";

  it.each([SERVICE, PAGE])("%s reaches no store, model or job and writes nothing", (file) => {
    const code = stripComments(read(file));
    expect(code).not.toMatch(/@\/server\/integrations\//);
    expect(code).not.toMatch(/@\/server\/inngest/);
    expect(code).not.toMatch(/getOpenAiClient|openai/i);
    expect(code).not.toMatch(/\bfetch\(/);
    expect(code).not.toMatch(
      /prisma\.\w+\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\b/,
    );
    expect(code).not.toMatch(/\$executeRaw|\$queryRawUnsafe|\$transaction/);
    expect(code).not.toMatch(
      /product-studio\/(publish|publish-eligibility|autopilot[a-z-]*|generation-chain|openai|jobs)["']/,
    );
  });

  it("the service reads a store's own rows, and leaves out retired products and those in Studio", () => {
    const code = stripComments(read(SERVICE)).replace(/\s+/g, " ");
    expect(code).toContain('ON p."storeId" = l."storeId" AND p."sourceSystem" = \'bigcommerce\'');
    expect(code).toContain('WHERE l."storeId" = ${storeId} AND l."status" = \'sent\'');
    expect(code).toContain('p."deletedAt" IS NULL AND NOT EXISTS');
    expect(code).not.toMatch(/\$queryRawUnsafe|INSERT|UPDATE |DELETE /);
  });

  it("the page is behind Product Studio's permissions and offers creation only", () => {
    const page = read(PAGE);
    expect(page).toContain("await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);");
    expect(page).toContain("await requirePermission(PERMISSIONS.AI_USE);");
    // The bulk bar without the unattended-run button: no AI spend starts here.
    expect(page).toContain("<BulkStudioBar />");
    expect(page).not.toContain("canAutopilot");
  });
});
