/**
 * Tiny zero-dep CSV serializer. RFC-4180-ish; each cell goes through
 * `escapeCsvCell` in src/lib/csv-cell.ts, which guards against formula
 * injection and quotes commas, semicolons, quotes and line breaks. Decimal
 * values from Prisma serialize via toString() — callers should map them.
 */
import { escapeCsvCell, type CsvCellValue } from "@/lib/csv-cell";

export { neutraliseFormula } from "@/lib/csv-cell";

export type CsvCell = CsvCellValue;

const escapeCell = (value: CsvCell): string => escapeCsvCell(value);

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
