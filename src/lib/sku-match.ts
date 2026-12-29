/**
 * How a supplier's SKU is recognised in a store that writes it differently.
 *
 * A sheet and a store agree on a SKU letter for letter nearly always, and
 * that exact form is tried first everywhere. Two differences were found in
 * the first live update (December 28, 2026), and both made the app take a
 * product the store already listed for a new one:
 *
 * - spaces and punctuation: "DYND 11554" on the sheet, "DYND11554" in the
 *   store; "WA 777-PM2WAS" against "WA-777-PM2WAS";
 * - a prefix the store adds: every 3M product is "3M 1527-0" on the sheet and
 *   "A3M 1527-0" in both stores.
 *
 * Pure definitions, with no route to a store or a database.
 */

/** A SKU reduced to its letters and digits, in lower case. */
export const looseSkuKey = (sku: string | null | undefined): string =>
  (sku ?? "").toLowerCase().replace(/[^a-z0-9]/g, "");

/**
 * Prefixes a store is known to write where the supplier's sheet writes
 * another, as loose keys. Added to only when a store's own listings show the
 * pattern: a guess here would join products that are not the same.
 */
export const STORE_SKU_PREFIXES: readonly { sheet: string; store: string }[] = [
  { sheet: "3m", store: "a3m" },
];

/**
 * Every loose form a store might hold a sheet's SKU under: the SKU itself
 * and, where a known prefix applies, the store's way of writing it. Empty
 * for a SKU with no letter or digit.
 */
export function storeSkuForms(sheetSku: string | null | undefined): string[] {
  const key = looseSkuKey(sheetSku);
  if (!key) return [];
  const forms = [key];
  for (const prefix of STORE_SKU_PREFIXES) {
    if (key.startsWith(prefix.sheet) && key.length > prefix.sheet.length) {
      forms.push(prefix.store + key.slice(prefix.sheet.length));
    }
  }
  return forms;
}
