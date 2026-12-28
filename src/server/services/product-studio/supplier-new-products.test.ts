/**
 * The list of products created from a supplier's sheet that still need
 * Product Studio: what it shows for each state, and that the module and its
 * page only read, apart from the page's use of the existing bulk action.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildSupplierNewProducts } from "./supplier-new-products";

const log = (storeProductId: string | null, sku: string) => ({
  bigcommerceProductId: storeProductId,
  sku,
  name: `Product ${sku}`,
  completedAt: new Date("2026-12-28T12:00:00Z"),
  supplierPriceUpdateId: "u1",
});

const product = (
  id: string,
  sourceId: string,
  overrides: Partial<{
    deletedAt: Date | null;
    studioProjects: { id: string; status: string }[];
  }> = {},
) => ({ id, sourceId, deletedAt: null, studioProjects: [], ...overrides });

describe("products created from a supplier's sheet, for Product Studio", () => {
  it("separates those ready to open, those in Studio and those not yet synced", () => {
    const list = buildSupplierNewProducts(
      [log("501", "A"), log("502", "B"), log("503", "C")],
      [
        product("pA", "501"),
        product("pB", "502", { studioProjects: [{ id: "proj1", status: "needs_review" }] }),
      ],
    );
    expect(list.rows).toEqual([
      expect.objectContaining({ sku: "A", productId: "pA", studioProjectId: null }),
      expect.objectContaining({
        sku: "B",
        productId: "pB",
        studioProjectId: "proj1",
        studioStatus: "needs_review",
      }),
      expect.objectContaining({ sku: "C", productId: null, studioProjectId: null }),
    ]);
    expect(list).toMatchObject({ ready: 1, inStudio: 1, waitingForSync: 1, truncated: false });
  });

  it("leaves out a product the store no longer lists, and one with no store id", () => {
    const list = buildSupplierNewProducts(
      [log("501", "A"), log(null, "B")],
      [product("pA", "501", { deletedAt: new Date() })],
    );
    expect(list.rows).toEqual([]);
    expect(list).toMatchObject({ ready: 0, inStudio: 0, waitingForSync: 0 });
  });

  it("lists a product once when the record names it twice, newest first", () => {
    const list = buildSupplierNewProducts(
      [log("501", "A"), log("501", "A")],
      [product("pA", "501")],
      true,
    );
    expect(list.rows).toHaveLength(1);
    expect(list.truncated).toBe(true);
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

  it("the service reads a store's own rows: products are looked up by store", () => {
    const code = stripComments(read(SERVICE)).replace(/\s+/g, " ");
    expect(code).toContain(
      'where: { storeId, sourceSystem: "bigcommerce", sourceId: { in: sourceIds } }',
    );
    expect(code).toContain(
      'where: { storeId, status: "sent", bigcommerceProductId: { not: null } }',
    );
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
