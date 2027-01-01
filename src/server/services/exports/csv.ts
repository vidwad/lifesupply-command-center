/**
 * Tiny zero-dep CSV serializer. RFC-4180-ish: quote any field containing
 * a comma, quote, CR, or LF; escape inner quotes by doubling them. Decimal
 * values from Prisma serialize via toString() — callers should map them.
 *
 * Formula injection (docs/49 §3, MI-04): a text cell that a spreadsheet
 * would read as a formula (starting with =, +, -, @, a tab or a carriage
 * return) is written with a leading apostrophe, so a product name or a note
 * an outsider wrote cannot run when someone opens the export. Numbers, and
 * text that is exactly a number (such as "-12.50"), are left as they are.
 */
export type CsvCell = string | number | boolean | Date | null | undefined;

function formatCell(value: CsvCell): string {
  if (value == null) return "";
  if (value instanceof Date) return value.toISOString();
  if (typeof value === "boolean") return value ? "true" : "false";
  return String(value);
}

const FORMULA_START = /^[=+\-@\t\r]/;
const PLAIN_NUMBER = /^[+-]?(\d+(\.\d*)?|\.\d+)([eE][+-]?\d+)?$/;

/** Neutralises a text cell a spreadsheet would evaluate as a formula. */
export function neutraliseFormula(s: string): string {
  return FORMULA_START.test(s) && !PLAIN_NUMBER.test(s) ? `'${s}` : s;
}

function escapeCell(value: CsvCell): string {
  const formatted = formatCell(value);
  if (formatted === "") return "";
  const s = typeof value === "string" ? neutraliseFormula(formatted) : formatted;
  if (/[",\r\n]/.test(s)) {
    return `"${s.replace(/"/g, '""')}"`;
  }
  return s;
}

export function toCsv<Row>(args: {
  headers: { key: string; label: string; get: (row: Row) => CsvCell }[];
  rows: Iterable<Row>;
}): string {
  const lines: string[] = [];
  lines.push(args.headers.map((h) => escapeCell(h.label)).join(","));
  for (const row of args.rows) {
    lines.push(args.headers.map((h) => escapeCell(h.get(row))).join(","));
  }
  return lines.join("\r\n") + "\r\n";
}

export function csvResponse(filename: string, body: string): Response {
  return new Response(body, {
    status: 200,
    headers: {
      "Content-Type": "text/csv; charset=utf-8",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
    },
  });
}
