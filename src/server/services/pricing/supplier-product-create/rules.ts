/**
 * The rules for creating, in a store, a product the supplier's sheet has and
 * the store does not. Pure: no database, no request. The create service
 * reads the store, hands what it found to these functions, and does what
 * they say.
 *
 * The owner's decisions these encode (December 17, 2026): a new product is
 * added as a hidden draft, and everything the supplier gives for it is kept.
 * What the store's own fields can hold faithfully is sent (docs/46 §5.5);
 * the rest of the sheet line stays on the reviewed update.
 */
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import {
  isSendableDraft,
  MAX_DESCRIPTION_LINE,
  MAX_NEW_PRODUCT_PRICE,
  MAX_PRODUCT_NAME,
  MAX_PRODUCT_SKU,
  MAX_PRODUCT_UPC,
  type NewProductDraft,
} from "@/lib/new-product-draft";

import { landedCost, tagMatchesMarkers } from "../supplier-price-update/cost-plus";

/**
 * Every flag that must be on to create a product. The feature's own flag is
 * new and off by default; the other two are the module's and the platform's
 * gate for any store write. The feature's flag and the platform's are in the
 * kill-switch set. It is a different switch from the ones for sending prices
 * and for hiding listings: turning either of those on creates nothing.
 */
export const REQUIRED_CREATE_FLAGS = [
  FEATURE_FLAGS.PRICING_INTELLIGENCE,
  FEATURE_FLAGS.PRICING_SUPPLIER_PRODUCT_CREATE,
  FEATURE_FLAGS.EXTERNAL_WRITEBACKS,
] as const;

export const CREATE_PERMISSION = "pricing.writeback_bigcommerce";

/**
 * Products one press may attempt, and the choices offered. Up to 500 by the
 * owner's instruction of December 28, 2026, after the first live batches of
 * fifty on a store with more than a thousand products to add.
 */
export const CREATE_BATCH_SIZES = [10, 50, 200, 500] as const;
export const MAX_CREATE_BATCH = 500;
/**
 * A batch stops taking new lines after this long, whatever its size. The
 * first live batches took about a second a product (a read, then the
 * request), so five hundred need eight or nine minutes; a batch that runs
 * out of time stops cleanly and the next press carries on.
 */
export const CREATE_TIME_BUDGET_MS = 12 * 60_000;

/** Answers that mean the store refused this product and created nothing. */
export const CREATE_REJECTION_STATUSES: readonly number[] = [400, 409, 422];
/** Rejections, or failed reads, in a row after which a batch stops. */
export const MAX_CONSECUTIVE_CREATE_FAILURES = 3;

/** On an attempt the store refused over the category it was given. */
export const CREATE_CATEGORY_REFUSED = "category_refused";
/** On an attempt: the request went out and it is not known whether it landed. */
export const CREATE_UNKNOWN_REASON = "outcome_not_known";
/** On an attempt read again and found not to have landed. */
export const CREATE_NOT_LANDED_REASON = "did_not_land";
/** On an attempt found, by reading the store, to have created its product. */
export const CREATE_LANDED_REASON = "found_to_have_landed";
/**
 * On an attempt whose outcome is not known, when the store holds under the
 * SKU a hidden draft with our marker whose name is not the one asked for.
 * It may be the attempt's product with its name altered; it is not claimed
 * and not disowned. A person looks at it.
 */
export const CREATE_MAYBE_OURS = "draft_may_be_ours";
/** The store refused the request outright: the key may not create products. */
export const CREATE_ACCESS_REFUSED = "store_refused_access";
/** The store said it created the product and did not confirm it is hidden. */
export const CREATE_NOT_CONFIRMED_HIDDEN = "created_not_confirmed_hidden";

export type CreateLine = {
  sku: string;
  productName: string | null;
  proposedPrice: number | null;
  costPrice: number | null;
  heavyFee: number | null;
  upc: string | null;
  manufacturer: string | null;
  /** The store category chosen for the line, or null to send none. */
  categoryId?: number | null;
};

/** A store's category as the catalogue sync holds it. */
export type StoreCategory = {
  sourceSystem: string | null;
  sourceId: string | null;
  name: string;
  isActive: boolean;
  parentCategoryId: string | null;
};

export type CategoryChoice = {
  id: number;
  name: string;
  /** exact: the same name; close: the one category the name begins; unassigned. */
  how: "exact" | "close" | "unassigned";
};

/** The store's holding category for a product nothing else fits. */
export const UNASSIGNED_CATEGORY = "unassigned";

/** A name as it is compared: "Needles & Syringes" and "needles and syringes" are one. */
const categoryKey = (name: string | null | undefined): string =>
  (name ?? "")
    .toLowerCase()
    .replace(/&/g, " and ")
    .replace(/[^a-z0-9]+/g, " ")
    .trim();

/**
 * The supplier's category on a new product's line: the cell under the
 * sheet's "Category" heading, as kept in the line's details.
 */
export function supplierCategoryOf(details: unknown): string | null {
  if (!Array.isArray(details)) return null;
  for (const pair of details) {
    if (!Array.isArray(pair) || typeof pair[0] !== "string" || typeof pair[1] !== "string") {
      continue;
    }
    const heading = pair[0].trim().toLowerCase();
    if (heading !== "category" && heading !== "categories") continue;
    const value = pair[1].trim();
    if (value) return value.slice(0, 200);
  }
  return null;
}

/**
 * The store category a new product is filed under (owner decision,
 * 2026-12-28: match as well as can be, and use "Unassigned" for the rest,
 * which Product Studio then handles).
 *
 * Only the store's own BigCommerce categories are candidates, by their own
 * ids. In order: an active category of the same name; else the single active
 * top-level category whose name begins with the supplier's ("Mobility" gives
 * "Mobility Aids"), and none when two could be meant; else the store's
 * "Unassigned" category, shown or not. Null when the store has none of
 * these: the product is then sent without a category and the store decides.
 * A category switched off in the store is never chosen for its name: it was
 * switched off by someone.
 */
export function chooseCategory(
  supplierCategory: string | null,
  categories: readonly StoreCategory[],
): CategoryChoice | null {
  const usable = categories
    .filter(
      (row) => row.sourceSystem === "bigcommerce" && /^[1-9]\d{0,14}$/.test(row.sourceId ?? ""),
    )
    .map((row) => ({
      id: Number(row.sourceId),
      name: row.name,
      key: categoryKey(row.name),
      active: row.isActive,
      top: row.parentCategoryId == null,
    }))
    // Top-level before nested, then the store's older category first: the
    // same choice every time, whatever order the rows arrive in.
    .sort((a, b) => Number(b.top) - Number(a.top) || a.id - b.id);
  const wanted = categoryKey(supplierCategory);
  if (wanted && wanted !== UNASSIGNED_CATEGORY) {
    // The very name before one that only reads the same: "Needles and
    // Syringes" goes to the category so named when the store has both.
    const literal = (supplierCategory ?? "").trim().toLowerCase();
    const exact =
      usable.find((row) => row.active && row.name.trim().toLowerCase() === literal) ??
      usable.find((row) => row.active && row.key === wanted);
    if (exact) return { id: exact.id, name: exact.name, how: "exact" };
    const close = usable.filter((row) => row.active && row.top && row.key.startsWith(wanted + " "));
    if (close.length === 1) return { id: close[0]!.id, name: close[0]!.name, how: "close" };
  }
  const holding = usable.find((row) => row.key === UNASSIGNED_CATEGORY);
  return holding ? { id: holding.id, name: holding.name, how: "unassigned" } : null;
}

/**
 * The description a new product is created with (owner decision,
 * 2026-12-28): the supplier's description of the item, which is also its
 * name on a sheet with one descriptive column, and the manufacturer the
 * sheet names, under the one label written here ("Manufacturer:"). Otherwise
 * the supplier's words only; Product Studio writes the listing a shopper
 * reads before the product is shown.
 */
export function sheetDescriptionLines(name: string, manufacturer: string | null): string[] {
  const maker = (manufacturer ?? "").replace(/\s+/g, " ").trim();
  const makerLine = maker ? `Manufacturer: ${maker}` : "";
  return [name, makerLine].filter(
    (line) => line.length >= 1 && line.length <= MAX_DESCRIPTION_LINE,
  );
}

export type DraftRefusal =
  | "no_sku"
  | "sku_too_long"
  | "no_name"
  | "name_too_long"
  | "no_price"
  | "price_out_of_range"
  | "no_marker"
  | "not_sendable";

/**
 * What would be created for one line of the sheet. A line is refused, never
 * trimmed to fit: a name cut at the store's limit is a different name, and a
 * product without a price or a marker is not one to create unattended.
 *
 * The cost sent is the supplier's unit cost with the heavy-item fee added,
 * the same cost the multiplier was applied to. A barcode that does not fit
 * the store's field is left out; it stays on the reviewed line.
 */
export function buildDraft(
  line: CreateLine,
  marker: string | null,
): { ok: true; draft: NewProductDraft } | { ok: false; reason: DraftRefusal } {
  const sku = line.sku.trim();
  if (!sku) return { ok: false, reason: "no_sku" };
  if (sku.length > MAX_PRODUCT_SKU) return { ok: false, reason: "sku_too_long" };
  const name = (line.productName ?? "").trim();
  if (!name) return { ok: false, reason: "no_name" };
  if (name.length > MAX_PRODUCT_NAME) return { ok: false, reason: "name_too_long" };
  const price = line.proposedPrice;
  if (price == null || !Number.isFinite(price) || price <= 0) {
    return { ok: false, reason: "no_price" };
  }
  if (price > MAX_NEW_PRODUCT_PRICE) return { ok: false, reason: "price_out_of_range" };
  const binPickingNumber = (marker ?? "").trim();
  if (!binPickingNumber) return { ok: false, reason: "no_marker" };

  const cost = line.costPrice;
  const costPrice =
    cost != null && Number.isFinite(cost) && cost >= 0 ? landedCost(cost, line.heavyFee) : null;
  const upc = (line.upc ?? "").trim();
  const draft: NewProductDraft = {
    name,
    sku,
    price: Math.round(price * 100) / 100,
    binPickingNumber,
    costPrice: costPrice != null && costPrice <= MAX_NEW_PRODUCT_PRICE ? costPrice : null,
    upc: upc && upc.length <= MAX_PRODUCT_UPC ? upc : null,
    descriptionLines: sheetDescriptionLines(name, line.manufacturer),
    categoryId: line.categoryId ?? null,
  };
  return isSendableDraft(draft) ? { ok: true, draft } : { ok: false, reason: "not_sendable" };
}

const same = (a: string | null | undefined, b: string | null | undefined): boolean =>
  !!a && !!b && a.trim().toLowerCase() === b.trim().toLowerCase();

/** Names compared as a person reads them: runs of spaces count as one. */
const sameName = (a: string | null | undefined, b: string | null | undefined): boolean =>
  same((a ?? "").replace(/\s+/g, " "), (b ?? "").replace(/\s+/g, " "));

type StoreDraft = {
  sku: string | null;
  name: string | null;
  isVisible: boolean | null;
  availability: string | null;
  binPickingNumber: string | null;
};

/**
 * Whether a product under the SKU has everything of an attempt of ours but,
 * perhaps, the name: the same SKU and supplier marker, hidden and not
 * purchasable. With the name as asked it is ours; with another name it may
 * still be, if the store or a person altered the name since.
 */
export function mayBeOurDraft(
  listing: StoreDraft,
  asked: { sku: string; binPickingNumber: string },
): boolean {
  return (
    same(listing.sku, asked.sku) &&
    same(listing.binPickingNumber, asked.binPickingNumber) &&
    listing.isVisible === false &&
    listing.availability === "disabled"
  );
}

/**
 * Whether an attempt could have reached the store and created its product
 * without this side knowing: one still open, or one judged not to have
 * landed. An attempt the store plainly refused created nothing, and a
 * product found later under its SKU is not taken for it.
 */
export function attemptMayHaveLanded(attempt: { status: string; reason: string | null }): boolean {
  return (
    attempt.status === "queued" ||
    (attempt.status === "failed" && attempt.reason === CREATE_NOT_LANDED_REASON)
  );
}

/**
 * Whether a product the store holds under a SKU is the one an attempt of
 * ours asked for: the same SKU, name and supplier marker, hidden and not
 * purchasable. Anything else under the SKU is someone else's listing, and
 * is never taken for ours or written to.
 */
export function isOurDraft(
  listing: StoreDraft,
  asked: { sku: string; name: string; binPickingNumber: string },
): boolean {
  return mayBeOurDraft(listing, asked) && sameName(listing.name, asked.name);
}

/** A created product is one the store says is hidden and cannot be bought. */
export const confirmedHidden = (created: {
  isVisible: boolean | null;
  availability: string | null;
}): boolean => created.isVisible === false && created.availability === "disabled";

/** The update's markers as stored: "bbm, bb" gives ["bbm", "bb"]. */
export function storedMarkers(raw: string | null | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .map((part) => part.trim().toLowerCase())
    .filter(Boolean);
}

/**
 * The supplier marker a new product is given, so the next full-catalogue
 * sheet recognises it as this supplier's.
 *
 * The store's own most used way of writing the marker is preferred: among
 * the store's listings whose marker is this supplier's and carries no note
 * ("BBM01", not "BBM01-No Image"), the commonest. When the store has none,
 * the first marker of the update, in capitals. Null when the update has no
 * marker at all: nothing is created unmarked.
 */
export function chooseMarker(
  markers: readonly string[],
  tags: readonly { tag: string | null; count: number }[],
): string | null {
  if (markers.length === 0) return null;
  let best: { tag: string; count: number } | null = null;
  for (const row of tags) {
    const tag = (row.tag ?? "").trim();
    if (!tag || !tagMatchesMarkers(tag, markers)) continue;
    const lower = tag.toLowerCase();
    // The marker and, at most, digits: a tag with a note says something
    // about one listing, and is not a way of writing the supplier.
    const plain = markers.some(
      (marker) => lower.startsWith(marker) && /^\d*$/.test(lower.slice(marker.length)),
    );
    if (!plain) continue;
    if (
      best == null ||
      row.count > best.count ||
      (row.count === best.count && tag.localeCompare(best.tag) < 0)
    ) {
      best = { tag, count: row.count };
    }
  }
  return best?.tag ?? markers[0]!.toUpperCase();
}

/** A short, plain account of what the store said, for the page. */
export function storeMessage(body: unknown): string {
  if (!body || typeof body !== "object" || Array.isArray(body)) return "";
  const record = body as Record<string, unknown>;
  const parts: string[] = [];
  if (typeof record.title === "string") parts.push(record.title);
  if (record.errors && typeof record.errors === "object" && !Array.isArray(record.errors)) {
    for (const [key, value] of Object.entries(record.errors as Record<string, unknown>)) {
      if (typeof value === "string") parts.push(`${key}: ${value}`);
    }
  }
  return parts
    .join(" ")
    .replace(/[\u0000-\u001f\u007f]+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 300);
}

export const CREATE_NOTE_LABELS: Record<string, string> = {
  no_sku: "The line has no SKU",
  sku_too_long: "The SKU is longer than the store allows",
  no_name: "The sheet gave no name for this product",
  name_too_long: "The name is longer than the store allows (250 characters); not shortened",
  no_price: "The line has no price to create it with",
  price_out_of_range: "The price is beyond what is created from a sheet",
  no_marker: "The update has no supplier marker to give the product",
  not_sendable: "The line does not fit the store's limits",
  sku_already_in_store: "The store already has a listing under this SKU; nothing was created",
  similar_sku_in_store:
    "The store already lists this product under a SKU written differently; nothing was created",
  read_failed: "The store could not be read for this SKU",
  store_rejected: "The store rejected the product; see what it said below",
  [CREATE_CATEGORY_REFUSED]:
    "The store refused the category; tried again after the next catalogue sync",
  store_busy: "The store asked for fewer requests",
  [CREATE_UNKNOWN_REASON]:
    "The store did not answer clearly; the SKU is looked for again next time",
  [CREATE_NOT_LANDED_REASON]: "An earlier attempt was read again and had created nothing",
  [CREATE_LANDED_REASON]: "An earlier attempt was read again and had created the product",
  [CREATE_MAYBE_OURS]:
    "A hidden draft with this SKU and marker is in the store under another name; it may be this attempt's. Look at the store id below in BigCommerce",
  [CREATE_ACCESS_REFUSED]:
    "The store refused the request: its API account may not be allowed to create products",
  [CREATE_NOT_CONFIRMED_HIDDEN]:
    "Created, but the store did not confirm it is hidden and not purchasable: look at it in BigCommerce",
};
