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
 *   1. reads the zip's directory itself, once, and works from that one
 *      reading throughout: which entries exist, where each one's bytes are,
 *      how long it says it unpacks to, and its checksum. A zip with a second
 *      way of being read (zip64 records, entry counts that disagree, two
 *      entries of one name) is refused, because a file two readers would
 *      read differently is how a size check is talked past;
 *   2. refuses the file before inflating anything when the parts it would
 *      read declare more than the limit;
 *   3. inflates only the parts it needs, each into a buffer of the length the
 *      directory declared, so no part can unpack to more than was checked;
 *   4. checks each part against that length and its CRC-32, so a damaged file
 *      is refused instead of being read as a shorter list;
 *   5. walks the worksheet's bytes a row at a time with plain forward
 *      searches, so the work grows with the size of the part and no part is
 *      ever held as one string, and counts rows itself instead of believing
 *      the row numbers written in the file;
 *   6. refuses XML it does not read exactly: comments, CDATA sections, end
 *      tags written with a space, an element that is opened and never
 *      closed. No spreadsheet program writes these in a worksheet; a wrong
 *      grid read from one without complaint would be the worst outcome, and
 *      a refusal costs a re-save.
 *
 * Synchronous and deterministic: the same bytes give the same grid. No
 * network, no database, no temporary files.
 */
import { inflateSync } from "fflate";

import { PriceSheetError, type SheetGrid } from "./price-sheet";

export type XlsxLimits = {
  maxRows: number;
  maxColumns: number;
  maxCellChars: number;
  maxUncompressedBytes: number;
};

/**
 * The most the worksheet and the shared strings may unpack to together, by
 * the directory's declaration. A real supplier catalogue of 15,500 lines
 * unpacks to a few megabytes; independent review measured about 240 MB added
 * for a valid workbook that unpacked to the earlier limit of 40 MB.
 */
export const MAX_UNCOMPRESSED_BYTES = 16_000_000;

/**
 * The most one row, or one shared string, may be as XML. A row of forty
 * columns of two-hundred-character cells is about ten kilobytes. A single row
 * of seven hundred thousand cells fits inside the unpacked limit and took
 * about 280 MB to walk; nothing a price sheet holds comes near this.
 */
export const MAX_ELEMENT_BYTES = 1_000_000;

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

const unusual = (): PriceSheetError =>
  new PriceSheetError(
    "The workbook is written in a way this reader does not accept. Save the price sheet as CSV and upload that instead.",
  );

const damaged = (): PriceSheetError =>
  new PriceSheetError(
    "The workbook is damaged: part of it does not match its own checksum. Save it again from the spreadsheet program, or as CSV, and upload that.",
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

export type ZipRecord = {
  /** 0 stored, 8 deflated. Anything else is refused when the entry is read. */
  method: number;
  crc: number;
  compressedSize: number;
  size: number;
  /** Where the entry's local header starts. */
  offset: number;
};

const END_RECORD = 0x06054b50;
const ZIP64_LOCATOR = 0x07064b50;
const CENTRAL_ENTRY = 0x02014b50;
const LOCAL_ENTRY = 0x04034b50;

/**
 * The zip's central directory: every entry's place, sizes and checksum.
 *
 * This is the only reading of the directory this reader makes, and the bytes
 * of each part are taken from the place it records, so there is no second
 * reader whose idea of the file could differ from the one that was checked.
 */
export function readZipDirectory(bytes: Uint8Array): Map<string, ZipRecord> {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const records = new Map<string, ZipRecord>();
  if (bytes.length < 22) throw unreadable();

  // The end record is the last 22 bytes, plus a comment of up to 64 KB. The
  // one that counts is the one whose comment length reaches the file's end.
  let end = -1;
  for (let at = bytes.length - 22; at >= Math.max(0, bytes.length - 22 - 0xffff); at -= 1) {
    if (
      view.getUint32(at, true) === END_RECORD &&
      at + 22 + view.getUint16(at + 20, true) === bytes.length
    ) {
      end = at;
      break;
    }
  }
  if (end === -1) throw unreadable();

  const diskNumber = view.getUint16(end + 4, true);
  const directoryDisk = view.getUint16(end + 6, true);
  const entriesHere = view.getUint16(end + 8, true);
  const entriesTotal = view.getUint16(end + 10, true);
  const directorySize = view.getUint32(end + 12, true);
  const directoryOffset = view.getUint32(end + 16, true);
  // One disk, two counts that agree, and no zip64: a price sheet needs none
  // of the alternatives, and each is a second way for the file to be read.
  if (diskNumber !== 0 || directoryDisk !== 0 || entriesHere !== entriesTotal) throw unreadable();
  if (entriesTotal === 0xffff || directorySize === 0xffffffff || directoryOffset === 0xffffffff) {
    throw unusual();
  }
  if (end >= 20 && view.getUint32(end - 20, true) === ZIP64_LOCATOR) throw unusual();
  if (directoryOffset + directorySize !== end) throw unreadable();

  let at = directoryOffset;
  for (let entry = 0; entry < entriesTotal; entry += 1) {
    if (at + 46 > end || view.getUint32(at, true) !== CENTRAL_ENTRY) throw unreadable();
    const flags = view.getUint16(at + 8, true);
    const method = view.getUint16(at + 10, true);
    const crc = view.getUint32(at + 16, true);
    const compressedSize = view.getUint32(at + 20, true);
    const size = view.getUint32(at + 24, true);
    const nameLength = view.getUint16(at + 28, true);
    const extraLength = view.getUint16(at + 30, true);
    const commentLength = view.getUint16(at + 32, true);
    const offset = view.getUint32(at + 42, true);
    const next = at + 46 + nameLength + extraLength + commentLength;
    if (next > end) throw unreadable();
    // Encrypted entries, and sizes deferred to zip64, are not read.
    if (flags & 0x1) throw unusual();
    if (compressedSize === 0xffffffff || size === 0xffffffff || offset === 0xffffffff) {
      throw unusual();
    }
    const name = decoder.decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // A second entry of the same name is how a zip is made to say two things.
    if (records.has(name)) throw unreadable();
    records.set(name, { method, crc, compressedSize, size, offset });
    at = next;
  }
  if (at !== end) throw unreadable();
  return records;
}

/**
 * One entry's bytes, unpacked into a buffer of exactly the length the
 * directory declared and checked against its CRC-32. The caller has already
 * decided that length is acceptable.
 */
function readEntry(bytes: Uint8Array, record: ZipRecord): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = record.offset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_ENTRY) throw unreadable();
  const start = at + 30 + view.getUint16(at + 26, true) + view.getUint16(at + 28, true);
  const stop = start + record.compressedSize;
  if (stop > bytes.length) throw unreadable();
  const packed = bytes.subarray(start, stop);

  let part: Uint8Array;
  if (record.method === 0) {
    if (record.compressedSize !== record.size) throw unreadable();
    part = packed;
  } else if (record.method === 8) {
    try {
      // The output buffer is the declared length and no longer: data that
      // would unpack to more cannot, whatever the file says elsewhere.
      part = inflateSync(packed, { out: new Uint8Array(record.size) });
    } catch {
      throw damaged();
    }
  } else {
    throw unusual();
  }
  if (part.length !== record.size || crc32(part) !== record.crc) throw damaged();
  return part;
}

const ENTITIES: Record<string, string> = { amp: "&", lt: "<", gt: ">", quot: '"', apos: "'" };

/** XML character and entity references, and Excel's _xHHHH_ escapes, as text. */
export function decodeXmlText(raw: string): string {
  let text = raw;
  if (text.includes("&")) {
    text = text.replace(/&(#x[0-9a-fA-F]{1,6}|#\d{1,7}|[a-z]{1,8});/g, (whole, body: string) => {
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

/**
 * An attribute's value from an opening tag, found with forward searches. The
 * name must stand alone: "r" does not match inside "xr" or "spans".
 */
function attribute(tag: string, name: string): string | null {
  let from = 0;
  while (from < tag.length) {
    const at = tag.indexOf(name, from);
    if (at === -1) return null;
    from = at + name.length;
    const before = at === 0 ? " " : tag[at - 1]!;
    if (before !== " " && before !== "\t" && before !== "\n" && before !== "\r") continue;
    let cursor = at + name.length;
    while (tag[cursor] === " ") cursor += 1;
    if (tag[cursor] !== "=") continue;
    cursor += 1;
    while (tag[cursor] === " ") cursor += 1;
    const quote = tag[cursor];
    if (quote !== '"' && quote !== "'") continue;
    const close = tag.indexOf(quote, cursor + 1);
    if (close === -1) return null;
    return decodeXmlText(tag.slice(cursor + 1, close));
  }
  return null;
}

const isNameEnd = (char: string | undefined): boolean =>
  char === " " || char === ">" || char === "/" || char === "\t" || char === "\n" || char === "\r";

type Child = { open: string; body: string };

/**
 * The direct or nested elements of one name inside a fragment, in order,
 * found with forward searches only. An element that is opened and never
 * closed, or closed with a space in its end tag, is refused: there is no
 * guess this reader could make about where it was meant to end.
 */
function children(fragment: string, name: string): Child[] {
  const open = `<${name}`;
  const close = `</${name}>`;
  const looseClose = `</${name}`;
  const found: Child[] = [];
  let cursor = 0;
  while (cursor < fragment.length) {
    const start = fragment.indexOf(open, cursor);
    if (start === -1) break;
    if (!isNameEnd(fragment[start + open.length])) {
      cursor = start + open.length;
      continue;
    }
    const tagEnd = fragment.indexOf(">", start);
    if (tagEnd === -1) throw unusual();
    const openTag = fragment.slice(start, tagEnd + 1);
    if (fragment[tagEnd - 1] === "/") {
      found.push({ open: openTag, body: "" });
      cursor = tagEnd + 1;
      continue;
    }
    const end = fragment.indexOf(close, tagEnd + 1);
    const loose = fragment.indexOf(looseClose, tagEnd + 1);
    // An end tag that is not exactly </name> before the next exact one, or no
    // end tag at all.
    if (end === -1 || loose !== end) throw unusual();
    found.push({ open: openTag, body: fragment.slice(tagEnd + 1, end) });
    cursor = end + close.length;
  }
  return found;
}

/** The text of every <t> in a fragment, leaving out phonetic guides. */
function textRuns(fragment: string): string {
  let visible = fragment;
  if (fragment.includes("<rPh")) {
    visible = "";
    let cursor = 0;
    while (cursor < fragment.length) {
      const start = fragment.indexOf("<rPh", cursor);
      if (start === -1 || !isNameEnd(fragment[start + 4])) {
        if (start === -1) {
          visible += fragment.slice(cursor);
          break;
        }
        visible += fragment.slice(cursor, start + 4);
        cursor = start + 4;
        continue;
      }
      const end = fragment.indexOf("</rPh>", start);
      if (end === -1) throw unusual();
      visible += fragment.slice(cursor, start);
      cursor = end + 6;
    }
  }
  let out = "";
  for (const run of children(visible, "t")) out += run.body;
  return decodeXmlText(out);
}

/** Byte offset of `needle` in `bytes` at or after `from`, or -1. */
function indexOfBytes(bytes: Uint8Array, needle: Uint8Array, from: number): number {
  const first = needle[0]!;
  const last = bytes.length - needle.length;
  let index = bytes.indexOf(first, from);
  while (index !== -1 && index <= last) {
    let matched = true;
    for (let offset = 1; offset < needle.length; offset += 1) {
      if (bytes[index + offset] !== needle[offset]) {
        matched = false;
        break;
      }
    }
    if (matched) return index;
    index = bytes.indexOf(first, index + 1);
  }
  return -1;
}

const ascii = (text: string): Uint8Array => Uint8Array.from(text, (char) => char.charCodeAt(0));

const COMMENT = ascii("<!--");
const CDATA = ascii("<![CDATA[");

/** Refuses a part that uses XML this reader does not read exactly. */
function requirePlainXml(part: Uint8Array): void {
  // UTF-16 starts with a byte-order mark; every search here assumes UTF-8.
  if ((part[0] === 0xff && part[1] === 0xfe) || (part[0] === 0xfe && part[1] === 0xff)) {
    throw unusual();
  }
  if (indexOfBytes(part, COMMENT, 0) !== -1 || indexOfBytes(part, CDATA, 0) !== -1) {
    throw unusual();
  }
}

const isNameEndByte = (byte: number | undefined): boolean =>
  byte === 0x20 ||
  byte === 0x2f ||
  byte === 0x3e ||
  byte === 0x09 ||
  byte === 0x0a ||
  byte === 0x0d;

/**
 * Calls back with each element of one name in an XML part, decoded on its
 * own, so the part is never one string. The name must stand alone: "<row"
 * does not match "<rowBreaks". An element that is not closed exactly is
 * refused.
 */
function eachElement(bytes: Uint8Array, name: string, visit: (element: string) => void): void {
  const open = ascii(`<${name}`);
  const close = ascii(`</${name}>`);
  const looseClose = ascii(`</${name}`);
  let cursor = 0;
  while (cursor < bytes.length) {
    const start = indexOfBytes(bytes, open, cursor);
    if (start === -1) break;
    if (!isNameEndByte(bytes[start + open.length])) {
      cursor = start + open.length;
      continue;
    }
    const tagEnd = bytes.indexOf(0x3e, start);
    if (tagEnd === -1) throw unusual();
    let end: number;
    if (bytes[tagEnd - 1] === 0x2f) {
      end = tagEnd + 1; // self-closing
    } else {
      const closing = indexOfBytes(bytes, close, tagEnd);
      const loose = indexOfBytes(bytes, looseClose, tagEnd);
      if (closing === -1 || loose !== closing) throw unusual();
      end = closing + close.length;
    }
    if (end - start > MAX_ELEMENT_BYTES) throw tooLarge();
    visit(decoder.decode(bytes.subarray(start, end)));
    cursor = end;
  }
  // An end tag of this name written loosely anywhere, with no opening the
  // loop could pair it with, is also outside what is read exactly.
  let stray = indexOfBytes(bytes, looseClose, 0);
  while (stray !== -1) {
    if (
      bytes[stray + looseClose.length] !== 0x3e &&
      isNameEndByte(bytes[stray + looseClose.length])
    ) {
      throw unusual();
    }
    stray = indexOfBytes(bytes, looseClose, stray + looseClose.length);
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
  for (const relationship of children(relsXml, "Relationship")) {
    const id = attribute(relationship.open, "Id");
    const target = attribute(relationship.open, "Target");
    if (!id || !target) continue;
    // Targets are relative to xl/, or absolute from the zip's root.
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    targets.set(id, path);
  }
  const sheets: SheetEntry[] = [];
  for (const sheet of children(workbookXml, "sheet")) {
    const name = attribute(sheet.open, "name");
    const id = attribute(sheet.open, "r:id");
    const state = attribute(sheet.open, "state");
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

  const records = readZipDirectory(bytes);
  const workbookRecord = records.get(WORKBOOK);
  const relsRecord = records.get(WORKBOOK_RELS);
  if (!workbookRecord || !relsRecord) throw unreadable();
  if (workbookRecord.size + relsRecord.size > 2_000_000) throw tooLarge();

  const workbookPart = readEntry(bytes, workbookRecord);
  const relsPart = readEntry(bytes, relsRecord);
  requirePlainXml(workbookPart);
  requirePlainXml(relsPart);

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
  const sheetRecord = records.get(sheet.path);
  if (!sheetRecord) throw unreadable();
  const sharedRecord = records.get(SHARED_STRINGS);
  if (sheetRecord.size + (sharedRecord?.size ?? 0) > limits.maxUncompressedBytes) throw tooLarge();

  const clip = (text: string): string => {
    const trimmed = text.trim();
    return trimmed.length > limits.maxCellChars ? trimmed.slice(0, limits.maxCellChars) : trimmed;
  };

  const shared: string[] = [];
  if (sharedRecord) {
    const sharedPart = readEntry(bytes, sharedRecord);
    requirePlainXml(sharedPart);
    eachElement(sharedPart, "si", (element) => {
      shared.push(clip(textRuns(element)));
    });
  }

  const sheetPart = readEntry(bytes, sheetRecord);
  requirePlainXml(sheetPart);

  const grid: string[][] = [];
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
    const inner = element.slice(head.length);
    for (const cell of children(inner, "c")) {
      const referenced = columnIndex(attribute(cell.open, "r"));
      const column = referenced >= 0 ? referenced : nextColumn;
      nextColumn = column + 1;
      if (column >= limits.maxColumns) continue;

      const type = attribute(cell.open, "t");
      let text = "";
      if (type === "inlineStr") {
        text = textRuns(cell.body);
      } else {
        const value = children(cell.body, "v")[0]?.body ?? "";
        if (type === "s") {
          const index = /^\d{1,9}$/.test(value.trim()) ? Number(value.trim()) : -1;
          // A shared string that is not there is a broken file, not a blank.
          if (index < 0 || index >= shared.length) throw unusual();
          text = shared[index]!;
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
