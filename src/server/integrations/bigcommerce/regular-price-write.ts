/**
 * Sets a listing's regular price in a BigCommerce store, and nothing else.
 *
 * The only module that sends a regular price to a store. It stands beside
 * price-writeback.ts, which sets the promotional price and nothing else; the
 * two are kept apart so that neither can be widened by accident into a
 * general "update the listing" helper.
 *
 * The request body is one key, built here from a number. No caller can pass
 * a field through: not a name, a description, a cost, stock, visibility or
 * an image. The owner's rule for a listing the store already has is that
 * only its price changes (docs/46 §7.6.1), and this file is where that rule
 * is physical. Reading a listing lives in listing-read.ts.
 */
import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;

/** The largest regular price this writer will send. */
export const MAX_REGULAR_PRICE = 1_000_000;

export type RegularPriceTarget =
  | { scope: "product"; productId: string }
  | { scope: "variant"; productId: string; variantId: string };

function targetPath(target: RegularPriceTarget): string {
  return target.scope === "variant"
    ? "/v3/catalog/products/" +
        encodeURIComponent(target.productId) +
        "/variants/" +
        encodeURIComponent(target.variantId)
    : "/v3/catalog/products/" + encodeURIComponent(target.productId);
}

export type RegularPriceWriteOutcome =
  | { ok: true; priceAfter: number | null; response: unknown }
  | { ok: false; status: number | "network" | "shape"; message: string; response?: unknown };

const validPrice = (price: number): boolean =>
  Number.isFinite(price) &&
  price > 0 &&
  price <= MAX_REGULAR_PRICE &&
  Math.abs(price * 100 - Math.round(price * 100)) < 1e-6;

/** The exact request sent, recorded on the log before the call. */
export function buildRegularPriceRequestPayload(args: {
  target: RegularPriceTarget;
  price: number;
}): { method: "PUT"; path: string; body: { price: number } } {
  return { method: "PUT", path: targetPath(args.target), body: { price: args.price } };
}

export async function writeBigCommerceRegularPrice(args: {
  credentials: StoreCredentials;
  target: RegularPriceTarget;
  price: number;
}): Promise<RegularPriceWriteOutcome> {
  if (!validPrice(args.price)) {
    return {
      ok: false,
      status: "shape",
      message: "Refusing to write a price that is not a positive amount in whole cents.",
    };
  }

  let response: Response;
  try {
    response = await fetch(
      BC_BASE +
        "/stores/" +
        encodeURIComponent(args.credentials.storeHash) +
        targetPath(args.target),
      {
        method: "PUT",
        headers: {
          "X-Auth-Token": args.credentials.apiToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        // Written out here, one key from one number: there is no object a
        // later edit could add a field to.
        body: JSON.stringify({ price: args.price }),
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
      message: "BigCommerce returned HTTP " + String(response.status) + " writing the price.",
      response: body,
    };
  }

  const data = (body as { data?: unknown })?.data;
  const raw =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>).price
      : null;
  const parsed = raw == null || raw === "" ? null : Number(raw);
  return {
    ok: true,
    priceAfter: parsed != null && Number.isFinite(parsed) ? parsed : null,
    response: body,
  };
}
