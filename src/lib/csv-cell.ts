/**
 * One CSV cell, written safely (docs/49 §3, MI-04). Pure; shared by every CSV
 * writer in the application so none of them can forget the guard.
 *
 * Formula injection: a cell a spreadsheet would read as a formula (starting
 * with =, +, -, @, a tab or a carriage return) is written with a leading
 * apostrophe, so a name, company or note an outsider typed cannot run when
 * someone opens the export. Numbers, booleans, dates and text that is
 * exactly a number (such as "-12.50") are left as they are.
 *
 * Quoting: a cell holding a comma, a semicolon (the list separator of
 * French-locale spreadsheets, common in Canada), a quote or a line break is
 * quoted, with inner quotes doubled, so it can never split into a new cell
 * that starts with a formula.
 */
const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;
const NEEDS_QUOTES = /[",;\r\n]/;

/** Neutralises text a spreadsheet would evaluate as a formula. */
export function neutraliseFormula(s: string): string {
  return FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

export type CsvCellValue = string | number | boolean | Date | null | undefined;

/** The cell's text: empty for null, ISO for a date, the value otherwise. */
export function csvCellText(value: unknown): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

/** A cell ready to join with commas: guarded, then quoted when needed. */
export function escapeCsvCell(value: unknown): string {
  const text = csvCellText(value);
  if (text === "") return "";
  // Guard everything that is not a number, a boolean or a date: a getter
  // handing back an array or an object stringifies to text like any other.
  const safe =
    typeof value === "number" || typeof value === "boolean" || value instanceof Date
      ? text
      : neutraliseFormula(text);
  return NEEDS_QUOTES.test(safe) ? `"${safe.replace(/"/g, '""')}"` : safe;
}
