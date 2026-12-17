/**
 * Supplier price update: turning an uploaded file into a grid of cell text.
 *
 * Accepts a workbook (.xlsx) or CSV. No network, no database: bytes in, text
 * grid out.
 *
 * The workbook is read as a stream, one row at a time, and only one worksheet
 * is ever unpacked. Loading a workbook whole costs hundreds of times its size
 * on disk: independent review measured about 850 MB for a 2.6 MB file, on a
 * web service that has 512 MB in all. Streaming still costs many times the
 * file, so the size limits below are set from measurement, and the grid kept
 * here is trimmed as it is built.
 */
import { Readable } from "node:stream";

import ExcelJS from "exceljs";
import Papa from "papaparse";

import { PriceSheetError, type SheetGrid } from "./price-sheet";

/** Rows past this are refused: nobody sized a larger list, and the review page pages. */
export const MAX_SHEET_ROWS = 60_000;
/**
 * Measured on this reader (December 17, 2026), streamed, as memory added at
 * the peak: a real supplier catalogue of 15,500 rows by 9 columns, 1.0 MB on
 * disk, about 40 MB; a made-up 0.9 MB workbook of 12,000 rows by 12 columns,
 * about 80 MB; a 1.9 MB one of 25,000 by 12, about 180 MB. A 4.8 MB CSV of
 * 52,000 rows adds about 65 MB. The web service idles near 270 MB of its
 * 512 MB, so a workbook is capped at 1.5 MB and anything larger goes up as CSV.
 */
export const MAX_WORKBOOK_BYTES = 1_500_000;
export const MAX_CSV_BYTES = 5_000_000;
/**
 * The ceiling for reading a workbook whole, when it cannot be streamed.
 * Independent review measured about 125 MB added for a 0.33 MB workbook read
 * that way, so the fallback stops well short of it.
 */
export const MAX_WHOLE_WORKBOOK_BYTES = 250_000;
/** Columns past this are not read: a price list's SKU and cost are never that far right. */
export const MAX_SHEET_COLUMNS = 40;
/** Longer cell text is cut: nothing this reader needs is longer than a product name. */
export const MAX_CELL_CHARS = 200;

const clip = (text: string): string =>
  text.length > MAX_CELL_CHARS ? text.slice(0, MAX_CELL_CHARS) : text;

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (typeof value === "string") return clip(value.trim());
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const record = value as unknown as Record<string, unknown>;
    // A formula cell: the cached result is what the supplier saw.
    if ("result" in record) return cellText(record.result as ExcelJS.CellValue);
    if (Array.isArray(record.richText)) {
      return clip(
        (record.richText as { text?: string }[])
          .map((part) => part.text ?? "")
          .join("")
          .trim(),
      );
    }
    if (typeof record.text === "string") return clip(record.text.trim());
  }
  return "";
}

const tooManyRows = (): PriceSheetError =>
  new PriceSheetError(
    `The sheet has more than ${MAX_SHEET_ROWS.toLocaleString("en-CA")} rows, which is the limit.`,
  );

type StreamedSheet = AsyncIterable<ExcelJS.Row> & { name?: string; state?: string };
type SheetModel = { name?: string; state?: string };

/** Keeps a row's cells as trimmed text, at the row's own number in the grid. */
function pushRow(rows: string[][], row: ExcelJS.Row): void {
  if (row.number > MAX_SHEET_ROWS) throw tooManyRows();
  // Row numbers are kept: an empty line in the sheet stays an empty line in
  // the grid, so the number shown to the operator is the sheet's own.
  while (rows.length < row.number - 1) rows.push([]);
  const cells: string[] = [];
  row.eachCell({ includeEmpty: false }, (cell, column) => {
    if (column > MAX_SHEET_COLUMNS) return;
    while (cells.length < column - 1) cells.push("");
    cells[column - 1] = cellText(cell.value);
  });
  rows.push(cells);
}

const sameName = (a: string | undefined, b: string): boolean =>
  (a ?? "").trim().toLowerCase() === b;

const noSuchSheet = (sheetName: string, names: readonly (string | undefined)[]): PriceSheetError =>
  new PriceSheetError(
    `No worksheet named "${sheetName}". The workbook has: ${
      names.map((name) => `"${name ?? ""}"`).join(", ") || "no worksheets"
    }.`,
  );

/**
 * Reads the wanted worksheet as a stream, one row at a time.
 *
 * Returns null when the stream could not tell the worksheets apart. A
 * workbook is a zip and nothing fixes the order of its parts: when the part
 * that names the worksheets comes after the worksheets themselves, the stream
 * hands them over unnamed, and with this library may stop before the end.
 * Excel writes the naming part first, so its files stream; some generators do
 * not, and theirs fall back to the whole-file reader below.
 */
export async function streamWorkbook(
  bytes: ArrayBuffer,
  wanted: string | null,
): Promise<SheetGrid | null> {
  const reader = new ExcelJS.stream.xlsx.WorkbookReader(Readable.from(Buffer.from(bytes)), {
    worksheets: "emit",
    sharedStrings: "cache",
    hyperlinks: "ignore",
    styles: "ignore",
    entries: "ignore",
  });
  const internals = reader as unknown as { model?: { sheets?: SheetModel[] } };
  // The library reads `model.sheets` for every worksheet and throws when the
  // naming part has not arrived yet. An empty model makes that a non-match.
  internals.model = { sheets: [] };

  let grid: string[][] | null = null;
  for await (const entry of reader) {
    const sheet = entry as unknown as StreamedSheet;
    // Names are only to be trusted once the naming part has been read.
    if ((internals.model?.sheets ?? []).length === 0) return null;
    const isTarget = wanted ? sameName(sheet.name, wanted) : sheet.state !== "hidden";
    if (grid == null && isTarget) {
      const rows: string[][] = [];
      for await (const row of sheet) pushRow(rows, row);
      grid = rows;
    } else {
      // Drain without keeping anything: the stream cannot skip an entry.
      for await (const row of sheet) void row;
    }
  }
  const sheets = internals.model?.sheets ?? [];
  if (sheets.length === 0) return null;
  if (grid) return grid;
  if (wanted)
    throw noSuchSheet(
      wanted,
      sheets.map((sheet) => sheet.name),
    );
  throw new PriceSheetError("The workbook has no visible worksheet.");
}

/**
 * Reads the workbook whole. Costs hundreds of times the file's size in
 * memory, so it is only reached for a workbook the stream could not read, and
 * only below MAX_WHOLE_WORKBOOK_BYTES.
 */
async function loadWholeWorkbook(bytes: ArrayBuffer, wanted: string | null): Promise<SheetGrid> {
  const workbook = new ExcelJS.Workbook();
  await workbook.xlsx.load(bytes);
  const sheet = wanted
    ? workbook.worksheets.find((candidate) => sameName(candidate.name, wanted))
    : workbook.worksheets.find((candidate) => candidate.state !== "hidden");
  if (!sheet) {
    if (wanted)
      throw noSuchSheet(
        wanted,
        workbook.worksheets.map((candidate) => candidate.name),
      );
    throw new PriceSheetError("The workbook has no visible worksheet.");
  }
  if (sheet.rowCount > MAX_SHEET_ROWS) throw tooManyRows();
  const rows: string[][] = [];
  sheet.eachRow({ includeEmpty: false }, (row) => pushRow(rows, row));
  return rows;
}

async function gridFromWorkbook(bytes: ArrayBuffer, sheetName: string | null): Promise<SheetGrid> {
  const wanted = sheetName?.trim().toLowerCase() || null;
  try {
    const streamed = await streamWorkbook(bytes, wanted);
    if (streamed) return streamed;
    if (bytes.byteLength > MAX_WHOLE_WORKBOOK_BYTES) {
      throw new PriceSheetError(
        "This workbook is laid out in a way that cannot be read row by row, and it is too large to read whole. Save the price sheet as CSV and upload that instead.",
      );
    }
    return await loadWholeWorkbook(bytes, wanted);
  } catch (error) {
    if (error instanceof PriceSheetError) throw error;
    throw new PriceSheetError(
      "The file could not be read as an Excel workbook. Save it as .xlsx or .csv and upload it again.",
    );
  }
}

function gridFromCsv(text: string): SheetGrid {
  const grid: string[][] = [];
  let overflow = false;
  Papa.parse<string[]>(text.replace(/^﻿/, ""), {
    header: false,
    skipEmptyLines: false,
    step: (result, parser) => {
      if (grid.length >= MAX_SHEET_ROWS) {
        overflow = true;
        parser.abort();
        return;
      }
      grid.push(
        result.data.slice(0, MAX_SHEET_COLUMNS).map((value) => clip(String(value ?? "").trim())),
      );
    },
  });
  if (overflow) throw tooManyRows();
  return grid;
}

export async function loadSheetGrid(args: {
  fileName: string;
  bytes: ArrayBuffer;
  sheetName?: string | null;
}): Promise<SheetGrid> {
  if (args.bytes.byteLength === 0) throw new PriceSheetError("The file is empty.");
  const name = args.fileName.toLowerCase();
  if (name.endsWith(".xlsx")) {
    if (args.bytes.byteLength > MAX_WORKBOOK_BYTES) {
      throw new PriceSheetError(
        "The workbook is larger than 1.5 MB. Save the price sheet as CSV and upload that instead.",
      );
    }
    return gridFromWorkbook(args.bytes, args.sheetName?.trim() || null);
  }
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    if (args.bytes.byteLength > MAX_CSV_BYTES) {
      throw new PriceSheetError("The file is larger than 5 MB. Remove unused columns or split it.");
    }
    return gridFromCsv(new TextDecoder("utf-8").decode(args.bytes));
  }
  if (name.endsWith(".xls")) {
    throw new PriceSheetError(
      "The old .xls format is not supported. Open the file and save it as .xlsx or .csv.",
    );
  }
  throw new PriceSheetError("Upload an Excel workbook (.xlsx) or a CSV file.");
}

let reading = false;

/**
 * One price sheet at a time in this process. Reading a sheet and building its
 * drafts is the most memory this feature uses, and two at once could take the
 * web service past its limit; the second caller is told to try again.
 */
export async function withSheetSlot<T>(work: () => Promise<T>): Promise<T> {
  if (reading) {
    throw new PriceSheetError(
      "Another price sheet is being read at the moment. Try again in a minute.",
    );
  }
  reading = true;
  try {
    return await work();
  } finally {
    reading = false;
  }
}
