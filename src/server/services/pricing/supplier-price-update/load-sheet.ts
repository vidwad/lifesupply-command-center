/**
 * Supplier price update: turning an uploaded file into a grid of cell text.
 *
 * Accepts a workbook (.xlsx) or CSV. Reads the first worksheet unless one is
 * named. No network, no database: bytes in, text grid out.
 */
import ExcelJS from "exceljs";
import Papa from "papaparse";

import { PriceSheetError, type SheetGrid } from "./price-sheet";

/** Rows past this are refused: nobody sized a larger list, and the review page pages. */
export const MAX_SHEET_ROWS = 60_000;
export const MAX_SHEET_BYTES = 8_000_000;
/**
 * A workbook is unpacked whole in memory, several times its size on disk, and
 * the web service has 512 MB in all. A list too big for this goes up as CSV.
 */
export const MAX_WORKBOOK_BYTES = 3_000_000;

function cellText(value: ExcelJS.CellValue): string {
  if (value == null) return "";
  if (typeof value === "string") return value.trim();
  if (typeof value === "number") return String(value);
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  if (value instanceof Date) return value.toISOString().slice(0, 10);
  if (typeof value === "object") {
    const record = value as unknown as Record<string, unknown>;
    // A formula cell: the cached result is what the supplier saw.
    if ("result" in record) return cellText(record.result as ExcelJS.CellValue);
    if (Array.isArray(record.richText)) {
      return (record.richText as { text?: string }[])
        .map((part) => part.text ?? "")
        .join("")
        .trim();
    }
    if (typeof record.text === "string") return record.text.trim();
    if ("error" in record) return "";
  }
  return "";
}

async function gridFromWorkbook(bytes: ArrayBuffer, sheetName: string | null): Promise<SheetGrid> {
  const workbook = new ExcelJS.Workbook();
  try {
    await workbook.xlsx.load(bytes);
  } catch {
    throw new PriceSheetError(
      "The file could not be read as an Excel workbook. Save it as .xlsx or .csv and upload it again.",
    );
  }
  const sheet = sheetName
    ? workbook.worksheets.find(
        (candidate) => candidate.name.trim().toLowerCase() === sheetName.trim().toLowerCase(),
      )
    : workbook.worksheets[0];
  if (!sheet) {
    const names = workbook.worksheets.map((candidate) => `"${candidate.name}"`).join(", ");
    throw new PriceSheetError(
      sheetName
        ? `No worksheet named "${sheetName}". The workbook has: ${names || "no worksheets"}.`
        : "The workbook has no worksheets.",
    );
  }
  if (sheet.rowCount > MAX_SHEET_ROWS) {
    throw new PriceSheetError(
      `The worksheet has ${sheet.rowCount.toLocaleString("en-CA")} rows; the limit is ${MAX_SHEET_ROWS.toLocaleString("en-CA")}.`,
    );
  }
  const grid: string[][] = [];
  // Row numbers are kept: an empty line in the sheet stays an empty line in
  // the grid, so the line number shown to the operator is the sheet's own.
  for (let rowNumber = 1; rowNumber <= sheet.rowCount; rowNumber += 1) {
    const row = sheet.getRow(rowNumber);
    const cells: string[] = [];
    for (let column = 1; column <= row.cellCount; column += 1) {
      cells.push(cellText(row.getCell(column).value));
    }
    grid.push(cells);
  }
  return grid;
}

function gridFromCsv(text: string): SheetGrid {
  const result = Papa.parse<string[]>(text.replace(/^﻿/, ""), {
    header: false,
    skipEmptyLines: false,
  });
  const grid = result.data.map((row) => row.map((value) => String(value ?? "").trim()));
  if (grid.length > MAX_SHEET_ROWS) {
    throw new PriceSheetError(
      `The file has ${grid.length.toLocaleString("en-CA")} rows; the limit is ${MAX_SHEET_ROWS.toLocaleString("en-CA")}.`,
    );
  }
  return grid;
}

export async function loadSheetGrid(args: {
  fileName: string;
  bytes: ArrayBuffer;
  sheetName?: string | null;
}): Promise<SheetGrid> {
  if (args.bytes.byteLength === 0) throw new PriceSheetError("The file is empty.");
  if (args.bytes.byteLength > MAX_SHEET_BYTES) {
    throw new PriceSheetError("The file is larger than 8 MB. Remove unused sheets or columns.");
  }
  const name = args.fileName.toLowerCase();
  if (name.endsWith(".xlsx")) {
    if (args.bytes.byteLength > MAX_WORKBOOK_BYTES) {
      throw new PriceSheetError(
        "The workbook is larger than 3 MB. Save the price sheet as CSV and upload that instead.",
      );
    }
    return gridFromWorkbook(args.bytes, args.sheetName?.trim() || null);
  }
  if (name.endsWith(".csv") || name.endsWith(".txt")) {
    return gridFromCsv(new TextDecoder("utf-8").decode(args.bytes));
  }
  if (name.endsWith(".xls")) {
    throw new PriceSheetError(
      "The old .xls format is not supported. Open the file and save it as .xlsx or .csv.",
    );
  }
  throw new PriceSheetError("Upload an Excel workbook (.xlsx) or a CSV file.");
}
