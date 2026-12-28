/**
 * Reads one listing's identity and prices from a BigCommerce store.
 *
 * A read and nothing else: this file makes GET requests only, and a test
 * fails if a mutating method appears in it. It exists beside the regular
 * price writer (regular-price-write.ts) so that the writer never has to name
 * any field but the one it sets.
 *
 * Used by the supplier price send (docs/46 §5) to prove, just before a
 * write, which listing it is about to change and what that listing costs the
 * shopper now.
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;

export type ListingReadFailure = {
  ok: false;
  status: number | "network" | "shape";
  message: string;
};

export type LiveProduct = {
  id: string;
  sku: string | null;
  name: string | null;
  price: number | null;
  salePrice: number | null;
  /** The variant BigCommerce keeps for a product without options. */
  baseVariantId: string | null;
  /**
   * Whether the answer carried the field at all. An answer that leaves it out
   * says nothing about where a price belongs, and must not be read as "the
   * product has no base variant".
   */
  baseVariantStated: boolean;
  /** Whether the store shows the listing to shoppers; null when not stated. */
  isVisible: boolean | null;
  /** "available", "disabled" or "preorder"; null when not stated. */
  availability: string | null;
};

export type LiveVariant = {
  id: string;
  sku: string | null;
  /** Null when the variant takes its price from its product. */
  price: number | null;
  salePrice: number | null;
};

const numberOrNull = (value: unknown): number | null => {
  if (value == null || value === "") return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const stringOrNull = (value: unknown): string | null =>
  typeof value === "string" && value.trim() ? value : null;

const idOrNull = (value: unknown): string | null =>
  typeof value === "number" && Number.isInteger(value) && value > 0
    ? String(value)
    : typeof value === "string" && /^\d+$/.test(value)
      ? value
      : null;

async function readRecord(
  credentials: StoreCredentials,
  path: string,
): Promise<{ ok: true; record: Record<string, unknown> } | ListingReadFailure> {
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
      message: "BigCommerce returned HTTP " + String(response.status) + " reading the listing.",
    };
  }
  let body: unknown;
  try {
    body = await response.json();
  } catch {
    return { ok: false, status: "shape", message: "BigCommerce returned unreadable JSON." };
  }
  const data = (body as { data?: unknown })?.data;
  if (!data || typeof data !== "object" || Array.isArray(data)) {
    return {
      ok: false,
      status: "shape",
      message: "BigCommerce returned no listing where one was expected.",
    };
  }
  return { ok: true, record: data as Record<string, unknown> };
}

export async function readLiveProduct(args: {
  credentials: StoreCredentials;
  productId: string;
}): Promise<{ ok: true; product: LiveProduct } | ListingReadFailure> {
  const read = await readRecord(
    args.credentials,
    "/v3/catalog/products/" + encodeURIComponent(args.productId),
  );
  if (!read.ok) return read;
  const id = idOrNull(read.record.id);
  // The store must say which product it answered with: an answer that cannot
  // be tied to the id asked for proves nothing about the listing.
  if (id !== args.productId) {
    return { ok: false, status: "shape", message: "BigCommerce answered with another product." };
  }
  return {
    ok: true,
    product: {
      id,
      sku: stringOrNull(read.record.sku),
      name: stringOrNull(read.record.name),
      price: numberOrNull(read.record.price),
      salePrice: numberOrNull(read.record.sale_price),
      baseVariantId: idOrNull(read.record.base_variant_id),
      baseVariantStated: "base_variant_id" in read.record,
      isVisible: typeof read.record.is_visible === "boolean" ? read.record.is_visible : null,
      availability: stringOrNull(read.record.availability),
    },
  };
}

export async function readLiveVariant(args: {
  credentials: StoreCredentials;
  productId: string;
  variantId: string;
}): Promise<{ ok: true; variant: LiveVariant } | ListingReadFailure> {
  const read = await readRecord(
    args.credentials,
    "/v3/catalog/products/" +
      encodeURIComponent(args.productId) +
      "/variants/" +
      encodeURIComponent(args.variantId),
  );
  if (!read.ok) return read;
  const id = idOrNull(read.record.id);
  if (id !== args.variantId || idOrNull(read.record.product_id) !== args.productId) {
    return { ok: false, status: "shape", message: "BigCommerce answered with another variant." };
  }
  return {
    ok: true,
    variant: {
      id,
      sku: stringOrNull(read.record.sku),
      price: numberOrNull(read.record.price),
      salePrice: numberOrNull(read.record.sale_price),
    },
  };
}
