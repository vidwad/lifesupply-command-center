/**
 * Deletes one product from a BigCommerce store, and nothing else.
 *
 * The only module that deletes a listing. It exists for one repair (docs/46
 * §5.5.3): the first live supplier update created hidden drafts beside
 * listings the stores already had, under a SKU written differently, and the
 * owner instructed that those duplicates be removed. Its one caller reads
 * each product from the store first and deletes only a hidden, not
 * purchasable draft that this feature itself created and whose twin listing
 * the store still has.
 *
 * It makes DELETE requests to one product by its id, with no body and no
 * query: there is no filter that could match more than one product, and a
 * test fails if a request to the product collection appears here.
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;

export type ProductDeleteOutcome =
  | { ok: true; status: number }
  | { ok: false; status: number | "network" | "shape"; message: string; response?: unknown };

const productPath = (productId: string): string =>
  "/v3/catalog/products/" + encodeURIComponent(productId);

/** The exact request sent, recorded before the call. */
export function buildProductDeleteRequestPayload(productId: string): {
  method: "DELETE";
  path: string;
} {
  return { method: "DELETE", path: productPath(productId) };
}

export async function deleteBigCommerceDraftProduct(args: {
  credentials: StoreCredentials;
  productId: string;
}): Promise<ProductDeleteOutcome> {
  if (!/^[1-9]\d*$/.test(args.productId)) {
    return { ok: false, status: "shape", message: "Refusing to delete without one product id." };
  }

  let response: Response;
  try {
    response = await fetch(
      BC_BASE +
        "/stores/" +
        encodeURIComponent(args.credentials.storeHash) +
        productPath(args.productId),
      {
        method: "DELETE",
        headers: { "X-Auth-Token": args.credentials.apiToken, Accept: "application/json" },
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

  if (response.ok) return { ok: true, status: response.status };
  let body: unknown = null;
  try {
    body = await response.json();
  } catch {
    body = null;
  }
  return {
    ok: false,
    status: response.status,
    message: "BigCommerce returned HTTP " + String(response.status) + " deleting the product.",
    response: body,
  };
}
