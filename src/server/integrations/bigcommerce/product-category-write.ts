/**
 * Files a BigCommerce product under one category, and nothing else.
 *
 * The only module that sets a listing's categories. It stands beside the
 * writers that each change one thing on a listing (the regular price, the
 * promotional price, visibility) and the one that creates a hidden draft;
 * they are kept apart so that none can be widened by accident into a general
 * "update the listing" helper.
 *
 * The request body is one key holding one id, built here from a checked
 * positive integer. No caller can pass a field through: not a name, a
 * description, a price, visibility, stock or an image, and not a second
 * category. Nothing is created or deleted: this file makes PUT requests to
 * one product only, and a test fails if a POST or a DELETE appears in it.
 * Used to give a category to products created from a supplier's sheet
 * before a category was sent with them (docs/46 §5.5.1).
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;

export type ProductCategoryWriteOutcome =
  | { ok: true; categoryIdsAfter: number[] | null; response: unknown }
  | { ok: false; status: number | "network" | "shape"; message: string; response?: unknown };

const productPath = (productId: string): string =>
  "/v3/catalog/products/" + encodeURIComponent(productId);

const isCategoryId = (value: unknown): value is number =>
  typeof value === "number" && Number.isSafeInteger(value) && value > 0;

/** The exact request sent, recorded before the call. */
export function buildProductCategoryRequestPayload(args: {
  productId: string;
  categoryId: number;
}): { method: "PUT"; path: string; body: { categories: [number] } } {
  return {
    method: "PUT",
    path: productPath(args.productId),
    body: { categories: [args.categoryId] },
  };
}

export async function writeBigCommerceProductCategory(args: {
  credentials: StoreCredentials;
  productId: string;
  categoryId: number;
}): Promise<ProductCategoryWriteOutcome> {
  if (!/^\d+$/.test(args.productId) || !isCategoryId(args.categoryId)) {
    return {
      ok: false,
      status: "shape",
      message: "Refusing to file a product without a product id and one category id.",
    };
  }

  let response: Response;
  try {
    response = await fetch(
      BC_BASE +
        "/stores/" +
        encodeURIComponent(args.credentials.storeHash) +
        productPath(args.productId),
      {
        method: "PUT",
        headers: {
          "X-Auth-Token": args.credentials.apiToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        // Written out here, one key from one checked value: there is no
        // object a later edit could add a field to.
        body: JSON.stringify({ categories: [args.categoryId] }),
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

  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }

  if (!response.ok) {
    return {
      ok: false,
      status: response.status,
      message: "BigCommerce returned HTTP " + String(response.status) + " filing the product.",
      response: body,
    };
  }

  const data = (body as { data?: unknown })?.data;
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const after =
    Array.isArray(record.categories) && record.categories.every(isCategoryId)
      ? (record.categories as number[])
      : null;
  return { ok: true, categoryIdsAfter: after, response: body };
}
