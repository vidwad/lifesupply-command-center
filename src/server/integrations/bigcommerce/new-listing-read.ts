/**
 * Reads what a BigCommerce store holds under a SKU, and how a product
 * created as a hidden draft stands now.
 *
 * A read and nothing else: this file makes GET requests only, and a test
 * fails if a mutating method appears in it. It stands beside the product
 * creator (product-create-write.ts) so that, before a product is created,
 * the store itself is asked whether it already has the SKU; the Command
 * Center's copy of the catalogue can be hours behind (docs/46 §5.5).
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

import type { ListingReadFailure } from "./listing-read";

const REQUEST_TIMEOUT_MS = 20_000;
/** A SKU is unique in a store; a page this full is not an answer about one SKU. */
const SKU_PAGE = 50;

export type SkuMatch = { productId: string; variantId: string; sku: string };

export type DraftListing = {
  id: string;
  sku: string | null;
  name: string | null;
  isVisible: boolean | null;
  availability: string | null;
  binPickingNumber: string | null;
};

const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

const idOrNull = (value: unknown): string | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? String(value)
    : typeof value === "string" && /^\d+$/.test(value)
      ? value
      : null;

const sameSku = (a: string, b: string): boolean =>
  a.trim().toLowerCase() === b.trim().toLowerCase();

async function readData(
  credentials: StoreCredentials,
  path: string,
): Promise<{ ok: true; data: unknown } | ListingReadFailure> {
  let response: Response;
  try {
    response = await fetch(
      BC_BASE + "/stores/" + encodeURIComponent(credentials.storeHash) + path,
      {
        method: "GET",
        headers: { "X-Auth-Token": credentials.apiToken, Accept: "application/json" },
        signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
        cache: "no-store",
      },
    );
  } catch (error) {
    return {
      ok: false,
      status: "network",
      message: error instanceof Error ? error.message : "Network error",
    };
  }
  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      message: "BigCommerce returned HTTP " + String(response.status) + " reading the catalogue.",
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: "shape", message: "BigCommerce returned unreadable JSON." };
  }
  return { ok: true, data: (body as { data?: unknown })?.data };
}

/**
 * Every listing the store holds under this SKU: a product without options
 * (whose base variant carries the product's SKU) or one option of a product
 * with several. An empty list is the store saying it has none.
 *
 * Only rows whose SKU is this one, ignoring case and outer spaces, are
 * returned, whatever the store's filter let through. A full page is refused
 * as no answer: nothing is concluded from part of a list.
 */
export async function findStoreListingsBySku(args: {
  credentials: StoreCredentials;
  sku: string;
}): Promise<{ ok: true; matches: SkuMatch[] } | ListingReadFailure> {
  const sku = args.sku.trim();
  if (!sku) return { ok: false, status: "shape", message: "No SKU to look for." };
  const read = await readData(
    args.credentials,
    "/v3/catalog/variants?sku=" +
      encodeURIComponent(sku) +
      "&limit=" +
      String(SKU_PAGE) +
      "&include_fields=sku,product_id",
  );
  if (!read.ok) return read;
  if (!Array.isArray(read.data)) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce returned no list where one was expected.",
    };
  }
  if (read.data.length >= SKU_PAGE) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce returned too many listings for one SKU to be sure of the answer.",
    };
  }
  const matches: SkuMatch[] = [];
  for (const row of read.data) {
    if (!row || typeof row !== "object") {
      return { ok: false, status: "shape", message: "BigCommerce returned an unreadable listing." };
    }
    const record = row as Record<string, unknown>;
    const rowSku = stringOrNull(record.sku);
    if (rowSku == null || !sameSku(rowSku, sku)) continue;
    const productId = idOrNull(record.product_id);
    const variantId = idOrNull(record.id);
    // A row under this SKU that cannot be tied to a product proves the SKU
    // is taken and says nothing more: no answer is better than half of one.
    if (productId == null || variantId == null) {
      return { ok: false, status: "shape", message: "BigCommerce returned an unreadable listing." };
    }
    matches.push({ productId, variantId, sku: rowSku });
  }
  return { ok: true, matches };
}

export type FiledListing = DraftListing & {
  /** The store's ids for the categories the product is filed under. */
  categoryIds: number[];
};

/**
 * How one product stands in the store, with the categories it is filed
 * under: read before a created product is given a category, so one that has
 * a category, or is no longer the draft that was created, is left alone.
 */
export async function readFiledListing(args: {
  credentials: StoreCredentials;
  productId: string;
}): Promise<{ ok: true; listing: FiledListing } | ListingReadFailure> {
  if (!/^\d+$/.test(args.productId)) {
    return { ok: false, status: "shape", message: "Not a product id." };
  }
  const read = await readData(
    args.credentials,
    "/v3/catalog/products/" +
      encodeURIComponent(args.productId) +
      "?include_fields=sku,name,is_visible,availability,bin_picking_number,categories",
  );
  if (!read.ok) return read;
  if (!read.data || typeof read.data !== "object" || Array.isArray(read.data)) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce returned no listing where one was expected.",
    };
  }
  const record = read.data as Record<string, unknown>;
  const id = idOrNull(record.id);
  if (id !== args.productId) {
    return { ok: false, status: "shape", message: "BigCommerce answered with another product." };
  }
  // No list of categories is no answer: a product is never taken to have
  // none because the store left the field out.
  if (
    !Array.isArray(record.categories) ||
    !record.categories.every((value) => typeof value === "number" && Number.isInteger(value))
  ) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce did not say which categories the product is in.",
    };
  }
  return {
    ok: true,
    listing: {
      id,
      sku: stringOrNull(record.sku),
      name: stringOrNull(record.name),
      isVisible: typeof record.is_visible === "boolean" ? record.is_visible : null,
      availability: stringOrNull(record.availability),
      binPickingNumber: stringOrNull(record.bin_picking_number),
      categoryIds: record.categories as number[],
    },
  };
}

/** How one product stands in the store: what a draft created here is compared with. */
export async function readDraftListing(args: {
  credentials: StoreCredentials;
  productId: string;
}): Promise<{ ok: true; listing: DraftListing } | ListingReadFailure> {
  if (!/^\d+$/.test(args.productId)) {
    return { ok: false, status: "shape", message: "Not a product id." };
  }
  const read = await readData(
    args.credentials,
    "/v3/catalog/products/" +
      encodeURIComponent(args.productId) +
      "?include_fields=sku,name,is_visible,availability,bin_picking_number",
  );
  if (!read.ok) return read;
  if (!read.data || typeof read.data !== "object" || Array.isArray(read.data)) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce returned no listing where one was expected.",
    };
  }
  const record = read.data as Record<string, unknown>;
  const id = idOrNull(record.id);
  if (id !== args.productId) {
    return { ok: false, status: "shape", message: "BigCommerce answered with another product." };
  }
  return {
    ok: true,
    listing: {
      id,
      sku: stringOrNull(record.sku),
      name: stringOrNull(record.name),
      isVisible: typeof record.is_visible === "boolean" ? record.is_visible : null,
      availability: stringOrNull(record.availability),
      binPickingNumber: stringOrNull(record.bin_picking_number),
    },
  };
}
