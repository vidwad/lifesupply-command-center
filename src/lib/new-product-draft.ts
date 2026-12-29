/**
 * What a product created from a supplier's sheet carries, and the limits it
 * must fit. Pure definitions, shared by the rules that build a draft and the
 * store writer that sends one (docs/46 §5.5). Kept out of the BigCommerce
 * integration so the pricing rules can use them without a route to a store.
 */

/** BigCommerce's own limits for these fields (its catalogue reference). */
export const MAX_PRODUCT_NAME = 250;
export const MAX_PRODUCT_SKU = 255;
export const MAX_PRODUCT_UPC = 32;
export const MAX_BIN_PICKING_NUMBER = 255;
/** Lines of the supplier's own words a new product's description may carry. */
export const MAX_DESCRIPTION_LINES = 4;
export const MAX_DESCRIPTION_LINE = 500;
/** No regular price above this is created from a sheet. */
export const MAX_NEW_PRODUCT_PRICE = 1_000_000;

export type NewProductDraft = {
  name: string;
  sku: string;
  /** The regular price, in the store's currency. */
  price: number;
  /** The supplier's marker, as the store's listings carry it. */
  binPickingNumber: string;
  /** The supplier's cost for the unit; null when the sheet gave none. */
  costPrice: number | null;
  /** The barcode on the supplier's line; null when there is none that fits. */
  upc: string | null;
  /**
   * The supplier's description of the product, as plain text, a line to a
   * paragraph: the sheet's own words and nothing written here. The store
   * writer turns it into escaped paragraphs; no markup passes through.
   */
  descriptionLines: string[];
  /**
   * The store's own id for the one category the product is filed under, or
   * null to send none. Chosen from the store's categories by the supplier's
   * category name, with the store's "Unassigned" category when nothing
   * matches (owner decision, 2026-12-28).
   */
  categoryId: number | null;
};

const HTML_ESCAPES: Record<string, string> = {
  "&": "&amp;",
  "<": "&lt;",
  ">": "&gt;",
  '"': "&quot;",
  "'": "&#39;",
};

/** The description as the store holds it: one escaped paragraph per line. */
export function descriptionHtmlOf(lines: readonly string[]): string {
  return lines
    .map((line) => "<p>" + line.replace(/[&<>"']/g, (char) => HTML_ESCAPES[char]!) + "</p>")
    .join("");
}

const text = (value: unknown, max: number): boolean =>
  typeof value === "string" && value.trim() === value && value.length >= 1 && value.length <= max;

const amount = (value: unknown, min: number): boolean =>
  typeof value === "number" &&
  Number.isFinite(value) &&
  value >= min &&
  value <= MAX_NEW_PRODUCT_PRICE;

/** Whether a draft is something this writer will send at all. */
export function isSendableDraft(draft: NewProductDraft): boolean {
  return (
    text(draft.name, MAX_PRODUCT_NAME) &&
    text(draft.sku, MAX_PRODUCT_SKU) &&
    amount(draft.price, 0.01) &&
    text(draft.binPickingNumber, MAX_BIN_PICKING_NUMBER) &&
    (draft.costPrice === null || amount(draft.costPrice, 0)) &&
    (draft.upc === null || text(draft.upc, MAX_PRODUCT_UPC)) &&
    Array.isArray(draft.descriptionLines) &&
    draft.descriptionLines.length >= 1 &&
    draft.descriptionLines.length <= MAX_DESCRIPTION_LINES &&
    draft.descriptionLines.every((line) => text(line, MAX_DESCRIPTION_LINE)) &&
    (draft.categoryId === null ||
      (typeof draft.categoryId === "number" &&
        Number.isSafeInteger(draft.categoryId) &&
        draft.categoryId > 0))
  );
}
