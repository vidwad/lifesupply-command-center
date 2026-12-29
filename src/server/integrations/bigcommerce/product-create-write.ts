/**
 * Creates a product in a BigCommerce store as a hidden draft, and nothing
 * else.
 *
 * The only module that creates a listing. It stands beside the writers that
 * each change one thing on a listing the store already has (the regular
 * price, the promotional price, visibility); none of those can create, and
 * this one can change nothing that exists: it makes POST requests to the
 * product collection only, and a test fails if a PUT or a DELETE appears in
 * it, or a path that names a product.
 *
 * What a new product carries is fixed here (docs/46 §5.5): its name, SKU,
 * regular price, the supplier's marker, the supplier's own description as
 * escaped paragraphs (owner decision, 2026-12-28), and the supplier's cost
 * and barcode when the sheet gave them, and at most one category, by the
 * store's own id for it (owner decision, 2026-12-28: a store may refuse a
 * product without one). It is always created hidden and not purchasable, as
 * a physical product with no weight and no image: those are a person's, or
 * Product Studio's, to add before it is shown. No caller can pass a field through, none can pass markup, and none
 * can ask for a visible product.
 */
import { descriptionHtmlOf, isSendableDraft, type NewProductDraft } from "@/lib/new-product-draft";

import { BC_BASE, type StoreCredentials } from "./store-credentials";

const REQUEST_TIMEOUT_MS = 20_000;
const PRODUCTS_PATH = "/v3/catalog/products";

export type CreatedProduct = {
  id: string | null;
  sku: string | null;
  name: string | null;
  isVisible: boolean | null;
  availability: string | null;
};

export type ProductCreateOutcome =
  | { ok: true; created: CreatedProduct; response: unknown }
  | { ok: false; status: number | "network" | "shape"; message: string; response?: unknown };

/**
 * The whole body of the request. Written out key by key from checked values:
 * there is no object a later edit could add a field to, and the three that
 * keep a new product away from shoppers are constants.
 */
const bodyOf = (draft: NewProductDraft) => ({
  name: draft.name,
  type: "physical" as const,
  sku: draft.sku,
  price: draft.price,
  weight: 0 as const,
  is_visible: false as const,
  availability: "disabled" as const,
  bin_picking_number: draft.binPickingNumber,
  description: descriptionHtmlOf(draft.descriptionLines),
  ...(draft.costPrice === null ? {} : { cost_price: draft.costPrice }),
  ...(draft.upc === null ? {} : { upc: draft.upc }),
  ...(draft.categoryId === null ? {} : { categories: [draft.categoryId] }),
});

/** The exact request sent, recorded on the log before the call. */
export function buildProductCreateRequestPayload(draft: NewProductDraft): {
  method: "POST";
  path: string;
  body: ReturnType<typeof bodyOf>;
} {
  return { method: "POST", path: PRODUCTS_PATH, body: bodyOf(draft) };
}

export async function createBigCommerceDraftProduct(args: {
  credentials: StoreCredentials;
  draft: NewProductDraft;
}): Promise<ProductCreateOutcome> {
  if (!isSendableDraft(args.draft)) {
    return {
      ok: false,
      status: "shape",
      message:
        "Refusing to create a product without a name, a SKU, a price, a description and a supplier marker that fit the store's limits.",
    };
  }

  let response: Response;
  try {
    response = await fetch(
      BC_BASE + "/stores/" + encodeURIComponent(args.credentials.storeHash) + PRODUCTS_PATH,
      {
        method: "POST",
        headers: {
          "X-Auth-Token": args.credentials.apiToken,
          Accept: "application/json",
          "Content-Type": "application/json",
        },
        body: JSON.stringify(bodyOf(args.draft)),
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
      message: "BigCommerce returned HTTP " + String(response.status) + " creating the product.",
      response: body,
    };
  }

  const data = (body as { data?: unknown })?.data;
  const record =
    data && typeof data === "object" && !Array.isArray(data)
      ? (data as Record<string, unknown>)
      : {};
  const id =
    typeof record.id === "number" && Number.isInteger(record.id) && record.id > 0
      ? String(record.id)
      : null;
  return {
    ok: true,
    created: {
      id,
      sku: typeof record.sku === "string" ? record.sku : null,
      name: typeof record.name === "string" ? record.name : null,
      isVisible: typeof record.is_visible === "boolean" ? record.is_visible : null,
      availability: typeof record.availability === "string" ? record.availability : null,
    },
    response: body,
  };
}
