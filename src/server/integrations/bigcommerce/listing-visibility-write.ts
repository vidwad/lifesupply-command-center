/**
 * Sets whether a BigCommerce listing is shown and can be bought, and nothing
 * else.
 *
 * The only module that changes a listing's visibility or purchasability. It
 * stands beside regular-price-write.ts (the regular price and nothing else)
 * and price-writeback.ts (the promotional price and nothing else); the three
 * are kept apart so that none can be widened by accident into a general
 * "update the listing" helper.
 *
 * The request body is two keys, built here from a boolean and one of three
 * words. No caller can pass a field through: not a name, a description, a
 * price, stock or an image. Nothing is deleted: this file makes PUT requests
 * only, and a test fails if a DELETE appears in it. Used to hide a listing a
 * supplier no longer lists, and to put it back as it was (docs/46 §5.4).
 */
import {
  isListingAvailability,
  type ListingAvailability,
  type ListingState,
} from "@/lib/listing-state";

import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;

export type ListingStateWriteOutcome =
  | {
      ok: true;
      stateAfter: { isVisible: boolean | null; availability: string | null };
      response: unknown;
    }
  | { ok: false; status: number | "network" | "shape"; message: string; response?: unknown };

const productPath = (productId: string): string =>
  "/v3/catalog/products/" + encodeURIComponent(productId);

/** The exact request sent, recorded on the log before the call. */
export function buildListingStateRequestPayload(args: { productId: string; state: ListingState }): {
  method: "PUT";
  path: string;
  body: { is_visible: boolean; availability: ListingAvailability };
} {
  return {
    method: "PUT",
    path: productPath(args.productId),
    body: { is_visible: args.state.isVisible, availability: args.state.availability },
  };
}

export async function writeBigCommerceListingState(args: {
  credentials: StoreCredentials;
  productId: string;
  state: ListingState;
}): Promise<ListingStateWriteOutcome> {
  if (
    !/^\d+$/.test(args.productId) ||
    typeof args.state.isVisible !== "boolean" ||
    !isListingAvailability(args.state.availability)
  ) {
    return {
      ok: false,
      status: "shape",
      message:
        "Refusing to write a listing state that is not a product id, yes or no, and a known availability.",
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
        // Written out here, two keys from two checked values: there is no
        // object a later edit could add a field to.
        body: JSON.stringify({
          is_visible: args.state.isVisible,
          availability: args.state.availability,
        }),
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
      message: "BigCommerce returned HTTP " + String(response.status) + " writing the listing.",
      response: body,
    };
  }

  const data = (body as { data?: unknown })?.data;
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  return {
    ok: true,
    stateAfter: {
      isVisible: typeof record.is_visible === "boolean" ? record.is_visible : null,
      availability: typeof record.availability === "string" ? record.availability : null,
    },
    response: body,
  };
}
