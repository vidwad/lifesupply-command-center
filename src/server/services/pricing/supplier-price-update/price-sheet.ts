/**
 * Supplier price update: reading the supplier's sheet.
 *
 * A supplier's price list is not written for us. It may open with a title and
 * a date above the column headings, call the SKU "Item #" and the cost "Dealer
 * Price", and arrive as a workbook or as CSV. This module finds the heading
 * row, picks the SKU and cost columns, and says which it picked, so the
 * operator can see the choice and name the columns outright when it is wrong.
 *
 * Pure over a grid of cell text. Loading a file into that grid is in
 * load-sheet.ts.
 */

export type SheetGrid = readonly (readonly string[])[];

export type SheetRow = {
  /** 1-based row number as it appears in the supplier's file. */
  line: number;
  sku: string | null;
  productName: string | null;
  cost: number | null;
  /** The cost cell as written, kept when it could not be read as a number. */
  costText: string | null;
  /** The supplier's heavy-item fee, when the sheet has such a column. */
  heavyFee: number | null;
  /**
   * The fee cell as written, kept when it is not empty and could not be read
   * as an amount of zero or more. Such a line must not be priced: leaving the
   * fee out would price it below what the owner decided.
   */
  heavyFeeText: string | null;
  manufacturer: string | null;
  category: string | null;
  upc: string | null;
  /**
   * Every cell of the line that has a heading and a value, by heading, as
   * written. A product the store does not have yet is added from this, so no
   * column the supplier sent is lost: the ones this reader has no name for
   * (a suggested retail price, a tax marker, a size) are kept here.
   */
  details: Record<string, string>;
};

/** The most text one line's details may hold; values past it are cut. */
export const MAX_DETAILS_CHARS = 1_200;

/** A heading for each column: the heading as written, numbered when repeated. */
function detailKeys(headers: readonly string[]): (string | null)[] {
  const seen = new Map<string, number>();
  return headers.map((header) => {
    const name = header.trim();
    if (!name) return null;
    const count = (seen.get(name.toLowerCase()) ?? 0) + 1;
    seen.set(name.toLowerCase(), count);
    return count === 1 ? name : `${name} (${count})`;
  });
}

function rowDetails(
  row: readonly string[],
  keys: readonly (string | null)[],
): Record<string, string> {
  const details: Record<string, string> = {};
  let used = 0;
  for (let index = 0; index < keys.length && used < MAX_DETAILS_CHARS; index += 1) {
    const key = keys[index];
    const value = cell(row, index);
    if (!key || !value) continue;
    const room = MAX_DETAILS_CHARS - used - key.length;
    if (room <= 0) break;
    const kept = value.length > room ? value.slice(0, room) : value;
    details[key] = kept;
    used += key.length + kept.length;
  }
  return details;
}

export type SheetReadResult = {
  rows: SheetRow[];
  headerLine: number;
  columns: {
    sku: string;
    cost: string;
    name: string | null;
    heavyFee: string | null;
    manufacturer: string | null;
    category: string | null;
    upc: string | null;
  };
  headers: string[];
};

export class PriceSheetError extends Error {}

/** How far down the sheet a heading row is looked for. */
const HEADER_SEARCH_ROWS = 25;

const normalise = (text: string): string => text.toLowerCase().replace(/[^a-z0-9]/g, "");

// Most specific first: the first alias found among the headings wins.
const SKU_ALIASES = [
  "sku",
  "productsku",
  "itemsku",
  "suppliersku",
  "vendorsku",
  "itemnumber",
  "itemno",
  "itemnum",
  "item",
  "itemcode",
  "productcode",
  "productnumber",
  "partnumber",
  "partno",
  "part",
  "catalognumber",
  "catalogno",
  "modelnumber",
  "model",
  "code",
];

// "price" alone comes last: on a supplier's list it is usually our cost, but a
// sheet with both a cost column and a list price must pick the cost.
const COST_ALIASES = [
  "costprice",
  "cost",
  "unitcost",
  "ourcost",
  "yourcost",
  "dealercost",
  "suppliercost",
  "netcost",
  "yourprice",
  "dealerprice",
  "netprice",
  "net",
  "wholesaleprice",
  "wholesale",
  "unitprice",
  "price",
];

const NAME_ALIASES = [
  "productname",
  "itemname",
  "name",
  "title",
  "itemdescription",
  "productdescription",
  "description",
  "desc",
  // Last: a sheet with ITEMNO and ITEM uses the second for the description.
  "item",
];

// A per-unit charge the supplier adds for heavy or oversized items.
const HEAVY_FEE_ALIASES = [
  "heavyfee",
  "heavyitemfee",
  "heavyitemsurcharge",
  "heavysurcharge",
  "heavycharge",
  "heavyitemcharge",
  "heavyitem",
  "oversizefee",
  "oversizesurcharge",
  "oversizecharge",
  "oversize",
  "heavy",
];
const MANUFACTURER_ALIASES = ["manufacturer", "mfr", "mfg", "brand", "make"];
const CATEGORY_ALIASES = ["category", "productcategory", "department", "dept"];
const UPC_ALIASES = ["upc", "upccode", "barcode", "gtin", "ean"];

function findColumn(
  headers: readonly string[],
  aliases: readonly string[],
  exclude: readonly number[] = [],
): number {
  const normalised = headers.map(normalise);
  for (const alias of aliases) {
    const index = normalised.findIndex(
      (header, position) => header === alias && !exclude.includes(position),
    );
    if (index !== -1) return index;
  }
  return -1;
}

function findNamedColumn(headers: readonly string[], name: string): number {
  const wanted = normalise(name);
  return headers.findIndex((header) => normalise(header) === wanted);
}

/**
 * "$1,234.50", "1234.5", "CAD 12.00" and "(3.00)" as numbers; anything else null.
 *
 * A comma is accepted only as a thousands separator, followed by exactly three
 * digits. "12,50" and "1.234,56" are decimal commas: read the other way they
 * would come out a hundred times too high or a thousand times too low, so
 * they are refused and the line is blocked for a person to look at.
 */
export function parseMoney(raw: string | null | undefined): number | null {
  if (raw == null) return null;
  const text = String(raw).trim();
  if (!text) return null;
  const cleaned = text
    .replace(/^(cad|usd|ca\$|us\$)\s*/i, "")
    .replace(/[$\s]/g, "")
    .replace(/^\((.+)\)$/, "-$1");
  if (!/^-?(\d+|\d{1,3}(,\d{3})+)(\.\d+)?$/.test(cleaned)) return null;
  const value = Number(cleaned.replace(/,/g, ""));
  return Number.isFinite(value) ? value : null;
}

const cell = (row: readonly string[], index: number): string =>
  index >= 0 && index < row.length ? String(row[index] ?? "").trim() : "";

const NO_FEE = new Set(["-", "\u2013", "\u2014", "n/a", "na", "none", "nil", "no"]);

/**
 * A heavy-item fee cell. Empty is no fee, and so is a dash or "n/a". Anything else must be an amount of
 * zero or more; "5,00", "yes" and "5.00 per unit" are kept as written so the
 * line can be blocked instead of priced without its fee.
 */
function readHeavyFee(text: string): { heavyFee: number | null; heavyFeeText: string | null } {
  // The ways a sheet writes "nothing here" in a column of amounts.
  if (!text || NO_FEE.has(text.toLowerCase())) return { heavyFee: null, heavyFeeText: null };
  const amount = parseMoney(text);
  if (amount == null || amount < 0) return { heavyFee: null, heavyFeeText: text };
  return { heavyFee: amount, heavyFeeText: null };
}

export function readPriceSheet(
  grid: SheetGrid,
  options: {
    skuColumn?: string | null;
    costColumn?: string | null;
    heavyFeeColumn?: string | null;
  } = {},
): SheetReadResult {
  const skuName = options.skuColumn?.trim() || null;
  const costName = options.costColumn?.trim() || null;

  let headerIndex = -1;
  let skuIndex = -1;
  let costIndex = -1;
  const limit = Math.min(grid.length, HEADER_SEARCH_ROWS);
  for (let index = 0; index < limit; index += 1) {
    const headers = grid[index] ?? [];
    const sku = skuName ? findNamedColumn(headers, skuName) : findColumn(headers, SKU_ALIASES);
    const cost = costName ? findNamedColumn(headers, costName) : findColumn(headers, COST_ALIASES);
    if (sku !== -1 && cost !== -1 && sku !== cost) {
      headerIndex = index;
      skuIndex = sku;
      costIndex = cost;
      break;
    }
  }

  if (headerIndex === -1) {
    const named = [skuName ? `"${skuName}"` : null, costName ? `"${costName}"` : null].filter(
      Boolean,
    );
    throw new PriceSheetError(
      named.length
        ? `No heading row in the first ${HEADER_SEARCH_ROWS} rows has the column${named.length > 1 ? "s" : ""} ${named.join(" and ")}${named.length < 2 ? " together with a recognisable " + (skuName ? "cost" : "SKU") + " column" : ""}. Check the spelling against the sheet.`
        : `Could not find a heading row with both a SKU column and a cost column in the first ${HEADER_SEARCH_ROWS} rows. Name the two columns in the form.`,
    );
  }

  const headers = (grid[headerIndex] ?? []).map((header) => String(header ?? "").trim());
  const nameIndex = findColumn(headers, NAME_ALIASES, [skuIndex, costIndex]);
  const taken = [skuIndex, costIndex, nameIndex];
  const heavyName = options.heavyFeeColumn?.trim() || null;
  const heavyIndex = heavyName
    ? findNamedColumn(headers, heavyName)
    : findColumn(headers, HEAVY_FEE_ALIASES, taken);
  if (heavyName && (heavyIndex === -1 || taken.includes(heavyIndex))) {
    throw new PriceSheetError(
      `The heading row has no separate column called "${heavyName}" for the heavy-item fee. Check the spelling against the sheet.`,
    );
  }
  const manufacturerIndex = findColumn(headers, MANUFACTURER_ALIASES, taken);
  const categoryIndex = findColumn(headers, CATEGORY_ALIASES, taken);
  const upcIndex = findColumn(headers, UPC_ALIASES, taken);
  const headerAt = (index: number): string | null =>
    index === -1 ? null : (headers[index] ?? null);

  const keys = detailKeys(headers);
  const rows: SheetRow[] = [];
  for (let index = headerIndex + 1; index < grid.length; index += 1) {
    const row = grid[index] ?? [];
    const sku = cell(row, skuIndex);
    const costText = cell(row, costIndex);
    const name = cell(row, nameIndex);
    const cost = parseMoney(costText);
    // A line with no SKU and no cost above zero is layout, not a product: an
    // empty line, a section heading's blank cells, or a formatting row of
    // zeros that some exports put under the headings.
    if (!sku && (cost == null || cost <= 0) && (!costText || cost != null)) continue;
    rows.push({
      line: index + 1,
      sku: sku || null,
      productName: name || null,
      cost,
      costText: cost == null && costText ? costText : null,
      ...readHeavyFee(cell(row, heavyIndex)),
      manufacturer: cell(row, manufacturerIndex) || null,
      category: cell(row, categoryIndex) || null,
      upc: cell(row, upcIndex) || null,
      details: rowDetails(row, keys),
    });
  }

  if (rows.length === 0) {
    throw new PriceSheetError("The sheet has headings but no rows under them.");
  }

  return {
    rows,
    headerLine: headerIndex + 1,
    columns: {
      sku: headers[skuIndex] ?? "",
      cost: headers[costIndex] ?? "",
      name: headerAt(nameIndex),
      heavyFee: headerAt(heavyIndex),
      manufacturer: headerAt(manufacturerIndex),
      category: headerAt(categoryIndex),
      upc: headerAt(upcIndex),
    },
    headers: headers.filter(Boolean),
  };
}
