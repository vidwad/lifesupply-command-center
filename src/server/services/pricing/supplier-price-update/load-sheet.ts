/**
 * Supplier price update: turning an uploaded file into a grid of cell text.
 *
 * Accepts a workbook (.xlsx) or CSV. No network, no database, no temporary
 * files: bytes in, text grid out.
 *
 * The workbook is read by this feature's own reader (xlsx-reader.ts), not by
 * the general spreadsheet library. That library loaded a 2.6 MB workbook into
 * about 850 MB, and its streaming reader gave back blank text for most reads
 * of a small workbook saved by Excel. A price list must be read the same way
 * every time, on a web service with 512 MB.
 */
import Papa from "papaparse";

import { PriceSheetError, type SheetGrid } from "./price-sheet";
import { MAX_UNCOMPRESSED_BYTES, readXlsxGrid } from "./xlsx-reader";

/**
 * Lines past this are refused: nobody sized a larger list, and the review
 * page pages. Counted by the reader, never taken from the file's own row
 * numbers. A little above a round number so a heading and a title do not
 * push a list of exactly sixty thousand products over.
 */
export const MAX_SHEET_ROWS = 60_100;
/**
 * A real supplier catalogue of 15,500 lines is 1.0 MB on disk. The limits
 * that protect the web service are the ones on what a workbook unpacks to
 * (MAX_UNCOMPRESSED_BYTES), on rows, on columns and on cell length; this one
 * only stops an oversized upload early.
 */
export const MAX_WORKBOOK_BYTES = 1_500_000;
export const MAX_CSV_BYTES = 5_000_000;
/** Columns past this are not read: a price list's SKU and cost are never that far right. */
export const MAX_SHEET_COLUMNS = 40;
/** Longer cell text is cut: nothing this reader needs is longer than a product name. */
export const MAX_CELL_CHARS = 200;

const clip = (text: string): string =>
  text.length > MAX_CELL_CHARS ? text.slice(0, MAX_CELL_CHARS) : text;

const tooManyRows = (): PriceSheetError =>
  new PriceSheetError(
    `The sheet has more than ${MAX_SHEET_ROWS.toLocaleString("en-CA")} rows, which is the limit.`,
  );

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
    return readXlsxGrid(new Uint8Array(args.bytes), args.sheetName?.trim() || null, {
      maxRows: MAX_SHEET_ROWS,
      maxColumns: MAX_SHEET_COLUMNS,
      maxCellChars: MAX_CELL_CHARS,
      maxUncompressedBytes: MAX_UNCOMPRESSED_BYTES,
    });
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
