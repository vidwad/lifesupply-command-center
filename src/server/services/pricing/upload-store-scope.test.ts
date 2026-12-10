/**
 * Uploaded pricing lists match SKUs within the run's store only (DAT-01k):
 * since DAT-01j the same SKU in two stores is two variant rows.
 */
import { beforeEach, describe, expect, it, vi } from "vitest";

const findMany = vi.fn();

vi.mock("@/server/db/client", () => ({
  prisma: { productVariant: { findMany: (...a: unknown[]) => findMany(...a) } },
}));

import { candidatesFromUpload } from "./runs";

beforeEach(() => {
  findMany.mockReset().mockResolvedValue([]);
});

describe("candidatesFromUpload", () => {
  it("looks SKUs up within the run's store", async () => {
    await candidatesFromUpload({
      storeId: "store-ls",
      rows: [{ line: 2, sku: "DRV-14700", errors: [] } as never],
    });
    expect(findMany.mock.calls[0]![0]).toMatchObject({
      where: { sku: { in: ["DRV-14700"] }, product: { storeId: "store-ls" } },
    });
  });
});
