/**
 * Store-scoped source keys (DAT-01j, December 10, 2026). BigCommerce ids are
 * unique only within a store; keyed by (sourceSystem, sourceId) alone, the
 * LifeSupply.ca and WellmartMedical.com syncs overwrote each other's rows.
 * These checks pin the scoped keys in the schema, the migration, and every
 * upsert the BigCommerce sync and the CSV import make.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "..", "..", "..", "..", "..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const SCOPED: Record<string, string> = {
  Customer: "storeId",
  Category: "storeId",
  Product: "storeId",
  Order: "storeId",
  ProductVariant: "productId",
  OrderShipment: "orderId",
  OrderItem: "orderId",
};

function modelBlock(schema: string, model: string): string {
  const start = schema.indexOf(`\nmodel ${model} {`);
  expect(start, model).toBeGreaterThan(-1);
  return schema.slice(start, schema.indexOf("\n}", start));
}

describe("store-scoped source keys", () => {
  const schema = read("prisma/schema.prisma");

  it("keys every synced model by its scope, never by (sourceSystem, sourceId) alone", () => {
    for (const [model, scope] of Object.entries(SCOPED)) {
      const block = modelBlock(schema, model);
      expect(block, model).toContain(`@@unique([${scope}, sourceSystem, sourceId])`);
      expect(block, model).not.toContain("@@unique([sourceSystem, sourceId])");
    }
  });

  it("ships a migration that creates the scoped keys and drops the old ones", () => {
    const sql = read("prisma/migrations/20261210140000_store_scoped_source_keys/migration.sql");
    for (const table of [
      "customers",
      "categories",
      "products",
      "product_variants",
      "orders",
      "order_shipments",
      "order_items",
    ]) {
      expect(sql).toContain(`DROP INDEX "${table}_sourceSystem_sourceId_key"`);
      expect(sql).toMatch(
        new RegExp(`CREATE UNIQUE INDEX "${table}_\\w+_sourceSystem_sourceId_key"`),
      );
    }
  });

  it("every BigCommerce sync and import upsert uses a scoped key", () => {
    const dir = "src/server/integrations/bigcommerce/sync";
    const files = [
      ...readdirSync(join(ROOT, dir))
        .filter((f) => f.endsWith(".ts") && !f.endsWith(".test.ts"))
        .map((f) => `${dir}/${f}`),
      "src/server/services/imports/bigcommerce.ts",
    ];
    for (const file of files) {
      expect(read(file), file).not.toMatch(/\bsourceSystem_sourceId\b/);
    }
    expect(read(`${dir}/sync-customers.ts`)).toContain("storeId_sourceSystem_sourceId");
    expect(read(`${dir}/sync-products.ts`)).toContain("storeId_sourceSystem_sourceId");
    expect(read(`${dir}/sync-products.ts`)).toContain("productId_sourceSystem_sourceId");
    const orders = read(`${dir}/sync-orders.ts`);
    expect(orders).toContain("storeId_sourceSystem_sourceId");
    expect(orders.match(/orderId_sourceSystem_sourceId/g)?.length).toBe(2);
  });
});
