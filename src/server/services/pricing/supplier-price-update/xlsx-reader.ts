/**
 * Supplier price update: a small, strict reader for .xlsx workbooks.
 *
 * Reads the text of one worksheet's cells and nothing else. It exists because
 * the general spreadsheet library could not be trusted with this job on a
 * small web service: loaded whole, a 2.6 MB workbook took about 850 MB, and
 * its streaming reader returned blank text for most reads of a small workbook
 * saved by Excel (independent review, December 17, 2026).
 *
 * A workbook is a zip of XML parts. This reader:
 *
 *   1. lists the zip's entries and refuses the file before inflating
 *      anything when the parts it would read declare more than
 *      MAX_UNCOMPRESSED_BYTES, so a small file that unpacks enormously is
 *      turned away on its own description of itself;
 *   2. inflates only the parts it needs: the workbook's list of sheets, the
 *      shared strings, and the one worksheet asked for;
 *   3. checks each part it inflated against the length and the checksum the
 *      zip records for it, so a damaged file is refused instead of being read
 *      as a shorter list;
 *   4. walks the worksheet's bytes a row at a time, so no part is ever held
 *      as one large string, and counts rows itself instead of believing the
 *      row numbers written in the file.
 *
 * Synchronous and deterministic: the same bytes give the same grid. No
 * network, no database, no temporary files.
 */
import { unzipSync } from "fflate";

import { PriceSheetError, type SheetGrid } from "./price-sheet";

export type XlsxLimits = {
  maxRows: number;
  maxColumns: number;
  maxCellChars: number;
  maxUncompressedBytes: number;
};

/** The most the parts read from one workbook may unpack to, by their own declaration. */
export const MAX_UNCOMPRESSED_BYTES = 40_000_000;

const WORKBOOK = "xl/workbook.xml";
const WORKBOOK_RELS = "xl/_rels/workbook.xml.rels";
const SHARED_STRINGS = "xl/sharedStrings.xml";

const decoder = new TextDecoder("utf-8");

const unreadable = (): PriceSheetError =>
  new PriceSheetError(
    "The file could not be read as an Excel workbook. Save it as .xlsx or .csv and upload it again.",
  );

const tooLarge = (): PriceSheetError =>
  new PriceSheetError(
    "The workbook unpacks to more than this reader accepts. Save the price sheet as CSV and upload that instead.",
  );

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let index = 0; index < 256; index += 1) {
    let value = index;
    for (let bit = 0; bit < 8; bit += 1) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1;
    }
    table[index] = value >>> 0;
  }
  return table;
})();

/** CRC-32 as a zip records it. */
export function crc32(bytes: Uint8Array): number {
  let crc = 0xffffffff;
  for (let index = 0; index < bytes.length; index += 1) {
    crc = CRC_TABLE[(crc ^ bytes[index]!) & 0xff]! ^ (crc >>> 8);
  }
  return (crc ^ 0xffffffff) >>> 0;
}

type ZipRecord = { crc: number; size: number };

/**
 * The checksum and unpacked length the zip's own directory records for each
 * entry. Read from the central directory at the end of the file, which is
 * the authority a zip reader goes by.
 */
export function readZipDirectory(bytes: Uint8Array): Map<string, ZipRecord> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records = new Map<string, ZipRecord>();
  // The end-of-directory record is the last 22 bytes, plus a comment of up to 64 KB.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (view.getUint32(at, true) === 0x06054b50) {
      end = at;
      break;
    }
  }
  if (end === -1) throw unreadable();
  const count = view.getUint16(end + 10, true);
  let at = view.getUint32(end + 16, true);
  for (let entry = 0; entry < count; entry += 1) {
    if (at + 46 > bytes.length || view.getUint32(at, true) !== 0x02014b50) throw unreadable();
    const crc = view.getUint32(at + 16, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    if (at + 46 + nameLength > bytes.length) throw unreadable();
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // The first entry of a name is the one a reader takes; a second with the
    // same name is how a zip is made to say two things.
    if (records.has(name)) throw unreadable();
    records.set(name, { crc, size });
    at += 46 + nameLength + extraLength + commentLength;
  }
  return records;
}

/** Refuses a part whose bytes are not the ones the zip says it holds. */
function verified(part: Uint8Array | undefined, record: ZipRecord | undefined): Uint8Array {
  if (!part || !record) throw unreadable();
  if (part.length !== record.size || crc32(part) !== record.crc) {
    throw new PriceSheetError(
      "The workbook is damaged: part of it does not match its own checksum. Save it again from the spreadsheet program, or as CSV, and upload that.",
    );
  }
  return part;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML character and entity references, and Excel's _xHHHH_ escapes, as text. */
export function decodeXmlText(raw: string): string {
  let text = raw;
  if (text.includes("&")) {
    text = text.replace(/&(#x[0-9a-fA-F]+|#\d+|[a-z]+);/g, (whole, body: string) => {
      if (body.startsWith("#x")) return safeCodePoint(Number.parseInt(body.slice(2), 16), whole);
      if (body.startsWith("#")) return safeCodePoint(Number.parseInt(body.slice(1), 10), whole);
      return ENTITIES[body] ?? whole;
    });
  }
  if (text.includes("_x")) {
    text = text.replace(/_x([0-9A-Fa-f]{4})_/g, (whole, hex: string) =>
      safeCodePoint(Number.parseInt(hex, 16), whole),
    );
  }
  return text;
}

function safeCodePoint(code: number, fallback: string): string {
  if (!Number.isInteger(code) || code < 0 || code > 0x10ffff) return fallback;
  // Control characters have no place in a cell this reader keeps.
  if (code < 0x20) return code === 0x09 || code === 0x0a || code === 0x0d ? " " : "";
  try {
    return String.fromCodePoint(code);
  } catch {
    return fallback;
  }
}

const attribute = (tag: string, name: string): string | null => {
  const match = new RegExp(`(?:^|\\s)${name}\\s*=\\s*(?:"([^"]*)"|'([^']*)')`).exec(tag);
  return match ? decodeXmlText(match[1] ?? match[2] ?? "") : null;
};

/** The text of every <t> in a fragment, leaving out phonetic guides. */
function textRuns(fragment: string): string {
  const visible = fragment.includes("<rPh")
    ? fragment.replace(/<rPh\b[\s\S]*?<\/rPh>/g, "")
    : fragment;
  let out = "";
  const pattern = /<t\b[^>]*?(?:\/>|>([\s\S]*?)<\/t>)/g;
  for (let match = pattern.exec(visible); match; match = pattern.exec(visible)) {
    out += match[1] ?? "";
  }
  return decodeXmlText(out);
}

/** Byte offset of `needle` in `bytes` at or after `from`, or -1. */
function indexOfBytes(bytes: Uint8Array, needle: Uint8Array, from: number): number {
  const first = needle[0]!;
  const last = bytes.length - needle.length;
  for (let index = from; index <= last; index += 1) {
    if (bytes[index] !== first) continue;
    let matched = true;
    for (let offset = 1; offset < needle.length; offset += 1) {
      if (bytes[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
  }
  return -1;
}

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

/**
 * Calls back with each element of one kind in an XML part, decoded on its
 * own, so the part is never one string. `open` must be followed by a space,
 * a slash or a closing bracket to count: "<row" does not match "<rowBreaks".
 */
function eachElement(
  bytes: Uint8Array,
  name: string,
  visit: (element: string) => boolean | void,
): void {
  const open = ascii(`<${name}`);
  const close = ascii(`</${name}>`);
  let cursor = 0;
  while (cursor < bytes.length) {
    const start = indexOfBytes(bytes, open, cursor);
    if (start === -1) return;
    const after = bytes[start + open.length];
    // 0x20 space, 0x2f slash, 0x3e >, and the whitespace XML allows.
    if (
      after !== 0x20 &&
      after !== 0x2f &&
      after !== 0x3e &&
      after !== 0x09 &&
      after !== 0x0a &&
      after !== 0x0d
    ) {
      cursor = start + open.length;
      continue;
    }
    const tagEnd = bytes.indexOf(0x3e, start);
    if (tagEnd === -1) return;
    let end: number;
    if (bytes[tagEnd - 1] === 0x2f) {
      end = tagEnd + 1; // self-closing
    } else {
      const closing = indexOfBytes(bytes, close, tagEnd);
      if (closing === -1) return;
      end = closing + close.length;
    }
    if (visit(decoder.decode(bytes.subarray(start, end))) === false) return;
    cursor = end;
  }
}

/** Column index from a cell reference: A1 is 0, AB7 is 27. -1 when there is none. */
export function columnIndex(reference: string | null): number {
  if (!reference) return -1;
  let index = 0;
  let letters = 0;
  for (const char of reference) {
    const code = char.charCodeAt(0);
    const value = code >= 65 && code <= 90 ? code - 64 : code >= 97 && code <= 122 ? code - 96 : 0;
    if (value === 0) break;
    index = index * 26 + value;
    letters += 1;
    if (letters > 3) return -1;
  }
  return letters === 0 ? -1 : index - 1;
}

type SheetEntry = { name: string; hidden: boolean; path: string };

function listSheets(workbookXml: string, relsXml: string): SheetEntry[] {
  const targets = new Map<string, string>();
  for (const match of relsXml.matchAll(/<Relationship\b[^>]*>/g)) {
    const id = attribute(match[0], "Id");
    const target = attribute(match[0], "Target");
    if (!id || !target) continue;
    // Targets are relative to xl/, or absolute from the zip's root.
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    targets.set(id, path);
  }
  const sheets: SheetEntry[] = [];
  for (const match of workbookXml.matchAll(/<sheet\b[^>]*>/g)) {
    const name = attribute(match[0], "name");
    const id = attribute(match[0], "r:id") ?? attribute(match[0], "id");
    const state = attribute(match[0], "state");
    const path = id ? targets.get(id) : undefined;
    if (name == null || !path) continue;
    sheets.push({ name, hidden: state === "hidden" || state === "veryHidden", path });
  }
  return sheets;
}

/**
 * The text of one worksheet's cells, as a grid whose first row is the
 * sheet's row 1. `sheetName` picks a worksheet by name, in any case; without
 * it the first visible worksheet is read.
 */
export function readXlsxGrid(
  bytes: Uint8Array,
  sheetName: string | null,
  limits: XlsxLimits,
): SheetGrid {
  const wanted = sheetName?.trim().toLowerCase() || null;

  // The zip's own directory: what each part unpacks to, and its checksum,
  // known before anything is inflated.
  const records = readZipDirectory(bytes);
  const sizeOf = (name: string): number => records.get(name)?.size ?? 0;
  if (!records.has(WORKBOOK) || !records.has(WORKBOOK_RELS)) throw unreadable();
  if (sizeOf(WORKBOOK) + sizeOf(WORKBOOK_RELS) > 4_000_000) throw tooLarge();

  // Pass 1: the two small parts that say which worksheets there are.
  let directory: Record<string, Uint8Array>;
  try {
    directory = unzipSync(bytes, {
      filter: (file) => file.name === WORKBOOK || file.name === WORKBOOK_RELS,
    });
  } catch {
    throw unreadable();
  }
  const workbookPart = verified(directory[WORKBOOK], records.get(WORKBOOK));
  const relsPart = verified(directory[WORKBOOK_RELS], records.get(WORKBOOK_RELS));

  const sheets = listSheets(decoder.decode(workbookPart), decoder.decode(relsPart));
  const sheet = wanted
    ? sheets.find((candidate) => candidate.name.trim().toLowerCase() === wanted)
    : sheets.find((candidate) => !candidate.hidden);
  if (!sheet) {
    if (wanted) {
      const names = sheets.map((candidate) => `"${candidate.name}"`).join(", ");
      throw new PriceSheetError(
        `No worksheet named "${sheetName}". The workbook has: ${names || "no worksheets"}.`,
      );
    }
    throw new PriceSheetError("The workbook has no visible worksheet.");
  }
  if (!records.has(sheet.path)) throw unreadable();
  if (sizeOf(sheet.path) + sizeOf(SHARED_STRINGS) > limits.maxUncompressedBytes) throw tooLarge();

  // Pass 2: the worksheet and the shared strings, and nothing else.
  let parts: Record<string, Uint8Array>;
  try {
    parts = unzipSync(bytes, {
      filter: (file) => file.name === sheet.path || file.name === SHARED_STRINGS,
    });
  } catch {
    throw unreadable();
  }
  const sheetPart = verified(parts[sheet.path], records.get(sheet.path));

  const clip = (text: string): string => {
    const trimmed = text.trim();
    return trimmed.length > limits.maxCellChars ? trimmed.slice(0, limits.maxCellChars) : trimmed;
  };

  const shared: string[] = [];
  const sharedPart = records.has(SHARED_STRINGS)
    ? verified(parts[SHARED_STRINGS], records.get(SHARED_STRINGS))
    : undefined;
  if (sharedPart) {
    eachElement(sharedPart, "si", (element) => {
      shared.push(clip(textRuns(element)));
    });
  }

  const grid: string[][] = [];
  const cellPattern = /<c\b([^>]*?)(?:\/>|>([\s\S]*?)<\/c>)/g;
  let previousRow = 0;
  eachElement(sheetPart, "row", (element) => {
    const head = element.slice(0, element.indexOf(">") + 1);
    const numbered = Number.parseInt(attribute(head, "r") ?? "", 10);
    // The file's own numbering is believed only when it moves forward; a row
    // numbered at or before the last one takes the next line instead.
    const rowNumber =
      Number.isInteger(numbered) && numbered > previousRow ? numbered : previousRow + 1;
    if (rowNumber > limits.maxRows) {
      throw new PriceSheetError(
        `The sheet has more than ${limits.maxRows.toLocaleString("en-CA")} rows, which is the limit.`,
      );
    }
    while (grid.length < rowNumber - 1) grid.push([]);
    previousRow = rowNumber;

    const cells: string[] = [];
    let nextColumn = 0;
    cellPattern.lastIndex = 0;
    for (let match = cellPattern.exec(element); match; match = cellPattern.exec(element)) {
      const attrs = match[1] ?? "";
      const body = match[2] ?? "";
      const referenced = columnIndex(attribute(attrs, "r"));
      const column = referenced >= 0 ? referenced : nextColumn;
      nextColumn = column + 1;
      if (column >= limits.maxColumns) continue;

      const type = attribute(attrs, "t");
      let text = "";
      if (type === "inlineStr") {
        text = textRuns(body);
      } else {
        const value = /<v\b[^>]*>([\s\S]*?)<\/v>/.exec(body)?.[1] ?? "";
        if (type === "s") {
          const index = Number.parseInt(value, 10);
          text = Number.isInteger(index) && index >= 0 ? (shared[index] ?? "") : "";
        } else if (type === "b") {
          text = value.trim() === "1" ? "TRUE" : value.trim() === "0" ? "FALSE" : "";
        } else if (type === "e") {
          text = "";
        } else {
          // A number, or a formula's cached string or number.
          text = decodeXmlText(value);
        }
      }
      const kept = clip(text);
      if (!kept) continue;
      while (cells.length < column) cells.push("");
      cells[column] = kept;
    }
    grid.push(cells);
  });
  return grid;
}
