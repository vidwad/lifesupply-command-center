/**
 * Reads how one product stands in a BigCommerce store, for the verification
 * check of a supplier price update (docs/46 §5.6): its identity, prices,
 * visibility, supplier marker and description.
 *
 * A read and nothing else: this file makes GET requests only, and a test
 * fails if a mutating method appears in it. It is separate from the reader
 * the price send uses (listing-read.ts) so that checking an update can never
 * change what a send reads before it writes.
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;
const FIELDS =
  "sku,name,price,sale_price,is_visible,availability,bin_picking_number,description,base_variant_id";

export type AuditedListing = {
  id: string;
  sku: string | null;
  name: string | null;
  price: number | null;
  salePrice: number | null;
  isVisible: boolean | null;
  availability: string | null;
  binPickingNumber: string | null;
  /** The description as the store holds it; empty when it has none. */
  description: string;
  /** Null for a product with real variants, or when the store did not say. */
  baseVariantId: string | null;
};

export type AuditReadOutcome =
  | { ok: true; listing: AuditedListing }
  | { ok: false; status: number | "network" | "shape"; message: string };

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

export async function readListingForAudit(args: {
  credentials: StoreCredentials;
  productId: string;
}): Promise<AuditReadOutcome> {
  if (!/^\d+$/.test(args.productId)) {
    return { ok: false, status: "shape", message: "Not a product id." };
  }
  let response: Response;
  try {
    response = await fetch(
      BC_BASE +
        "/stores/" +
        encodeURIComponent(args.credentials.storeHash) +
        "/v3/catalog/products/" +
        encodeURIComponent(args.productId) +
        "?include_fields=" +
        FIELDS,
      {
        method: "GET",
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
  const record = data as Record<string, unknown>;
  const id = idOrNull(record.id);
  // An answer that cannot be tied to the id asked for proves nothing.
  if (id !== args.productId) {
    return { ok: false, status: "shape", message: "BigCommerce answered with another product." };
  }
  return {
    ok: true,
    listing: {
      id,
      sku: stringOrNull(record.sku),
      name: stringOrNull(record.name),
      price: numberOrNull(record.price),
      salePrice: numberOrNull(record.sale_price),
      isVisible: typeof record.is_visible === "boolean" ? record.is_visible : null,
      availability: stringOrNull(record.availability),
      binPickingNumber: stringOrNull(record.bin_picking_number),
      description: typeof record.description === "string" ? record.description : "",
      baseVariantId: idOrNull(record.base_variant_id),
    },
  };
}
