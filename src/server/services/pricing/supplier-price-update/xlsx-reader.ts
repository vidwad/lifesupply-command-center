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
 *      entries of one name, a local header that names another entry) is
 *      refused, because a file two readers would read differently is how a
 *      size check is talked past;
 *   2. refuses the file before inflating anything when the parts it would
 *      read declare more than the limit;
 *   3. inflates only the parts it needs, with the platform's own inflater and
 *      a hard limit on its output set to the length the directory declared.
 *      Inflation stops at that length: a stream that would unpack to more is
 *      an error, in time as well as in memory;
 *   4. checks each part against that length and its CRC-32, so a damaged file
 *      is refused instead of being read as a shorter list;
 *   5. walks the worksheet's bytes a row at a time with plain forward
 *      searches, so the work grows with the size of the part and no part is
 *      ever held as one string; counts rows itself instead of believing the
 *      row numbers written in the file; and bounds the size of a row, the
 *      cells in a row and the number of shared strings;
 *   6. refuses XML it does not read exactly: comments, CDATA sections,
 *      processing instructions, an encoding other than UTF-8, end tags
 *      written with a space, an element that is opened and never closed. No
 *      spreadsheet program writes these in a worksheet; a wrong grid read
 *      from one without complaint would be the worst outcome, and a refusal
 *      costs a re-save.
 *
 * Synchronous and deterministic: the same bytes give the same grid. No
 * network, no database, no temporary files.
 */
import { inflateRawSync } from "node:zlib";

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
 * columns of two-hundred-character cells is about ten kilobytes.
 */
export const MAX_ELEMENT_BYTES = 1_000_000;

/**
 * The most cells one row may hold. A worksheet has 16,384 columns at most,
 * so no row a spreadsheet program writes has more; a row of a quarter of a
 * million empty cells fits in a megabyte of XML and took about 300 MB to walk.
 */
export const MAX_CELLS_PER_ROW = 16_384;

/**
 * The most shared strings a workbook may hold. A catalogue of 15,500 lines
 * has a few tens of thousands; three million empty ones fit under the
 * unpacked limit and cost about 150 MB.
 */
export const MAX_SHARED_STRINGS = 400_000;

/** The most text runs one cell or shared string may hold. */
export const MAX_TEXT_RUNS = 2_000;

const WORKBOOK = "xl/workbook.xml";
const WORKBOOK_RELS = "xl/_rels/workbook.xml.rels";
const SHARED_STRINGS = "xl/sharedStrings.xml";

/** Strict: bytes that are not UTF-8 are refused, not replaced. */
const decoder = new TextDecoder("utf-8", { fatal: true });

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

const decode = (bytes: Uint8Array): string => {
  try {
    return decoder.decode(bytes);
  } catch {
    throw unusual();
  }
};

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
    const name = decode(bytes.subarray(at + 46, at + 46 + nameLength));
    // A second entry of the same name is how a zip is made to say two things.
    if (records.has(name)) throw unreadable();
    records.set(name, { method, crc, compressedSize, size, offset });
    at = next;
  }
  if (at !== end) throw unreadable();
  return records;
}

/**
 * One entry's bytes, unpacked with a hard limit of the length the directory
 * declared and checked against its CRC-32. The caller has already decided
 * that length is acceptable.
 */
function readEntry(bytes: Uint8Array, name: string, record: ZipRecord): Uint8Array {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  const at = record.offset;
  if (at + 30 > bytes.length || view.getUint32(at, true) !== LOCAL_ENTRY) throw unreadable();
  const nameLength = view.getUint16(at + 26, true);
  const start = at + 30 + nameLength + view.getUint16(at + 28, true);
  const stop = start + record.compressedSize;
  if (stop > bytes.length) throw unreadable();
  // The header at this place must be for the entry the directory named:
  // otherwise the bytes read are some other part's.
  if (decode(bytes.subarray(at + 30, at + 30 + nameLength)) !== name) throw unreadable();
  const packed = bytes.subarray(start, stop);

  let part: Uint8Array;
  if (record.method === 0) {
    if (record.compressedSize !== record.size) throw unreadable();
    part = packed;
  } else if (record.method === 8) {
    if (record.size === 0) {
      // Nothing may come out. The inflater takes zero as "no limit", so one
      // byte is allowed and anything produced is refused by the length check.
      try {
        part = inflateRawSync(packed, { maxOutputLength: 1 });
      } catch {
        throw damaged();
      }
    } else {
      try {
        // The inflater stops, with an error, once it has produced the
        // declared length: a stream that would unpack to more costs neither
        // the memory nor the time of unpacking it.
        part = inflateRawSync(packed, { maxOutputLength: record.size });
      } catch {
        throw damaged();
      }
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

const isSpace = (char: string | undefined): boolean =>
  char === " " || char === "\t" || char === "\n" || char === "\r";

/**
 * Where an opening tag ends: the first ">" that is not inside a quoted
 * attribute value. A ">" is legal inside a value, and stopping at it would
 * cut the tag short and read the rest of the value as content.
 */
function tagEndIndex(text: string, start: number): number {
  let quote = "";
  for (let index = start; index < text.length; index += 1) {
    const char = text[index]!;
    if (quote) {
      if (char === quote) quote = "";
    } else if (char === '"' || char === "'") {
      quote = char;
    } else if (char === ">") {
      return index;
    }
  }
  return -1;
}

/**
 * The attributes of an opening tag, read in order from left to right. Read
 * this way, text inside one attribute's value can never be taken for another
 * attribute: a sheet named `x state='hidden'` is a sheet with a strange name.
 * A tag that is not name="value" pairs throughout is refused.
 */
function attributes(tag: string): Map<string, string> {
  const found = new Map<string, string>();
  // Past "<name".
  let cursor = 1;
  while (
    cursor < tag.length &&
    !isSpace(tag[cursor]) &&
    tag[cursor] !== ">" &&
    tag[cursor] !== "/"
  ) {
    cursor += 1;
  }
  for (;;) {
    while (isSpace(tag[cursor])) cursor += 1;
    const char = tag[cursor];
    if (char === undefined || char === ">" || char === "/") return found;
    const nameStart = cursor;
    while (
      cursor < tag.length &&
      !isSpace(tag[cursor]) &&
      tag[cursor] !== "=" &&
      tag[cursor] !== ">"
    ) {
      cursor += 1;
    }
    const name = tag.slice(nameStart, cursor);
    while (isSpace(tag[cursor])) cursor += 1;
    if (tag[cursor] !== "=") throw unusual();
    cursor += 1;
    while (isSpace(tag[cursor])) cursor += 1;
    const quote = tag[cursor];
    if (quote !== '"' && quote !== "'") throw unusual();
    const close = tag.indexOf(quote, cursor + 1);
    if (close === -1) throw unusual();
    if (!found.has(name)) found.set(name, decodeXmlText(tag.slice(cursor + 1, close)));
    cursor = close + 1;
  }
}

const isNameEnd = (char: string | undefined): boolean =>
  isSpace(char) || char === ">" || char === "/";

type Child = { open: string; body: string };

/**
 * The elements of one name inside a fragment, in order, found with forward
 * searches only. An element that is opened and never closed, or closed with
 * a space in its end tag, is refused: there is no guess this reader could
 * make about where it was meant to end. More than `limit` of them is refused.
 */
function children(fragment: string, name: string, limit = Number.POSITIVE_INFINITY): Child[] {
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
    if (found.length >= limit) throw tooLarge();
    const tagEnd = tagEndIndex(fragment, start);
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

/**
 * The text of every <t> in a fragment, leaving out phonetic guides. No more
 * than `rawCap` characters of raw text are kept before decoding: a megabyte
 * of character references in one cell would otherwise be decoded whole to
 * keep its first two hundred characters.
 */
function textRuns(fragment: string, rawCap: number): string {
  let visible = fragment;
  if (fragment.includes("<rPh")) {
    visible = "";
    let cursor = 0;
    while (cursor < fragment.length) {
      const start = fragment.indexOf("<rPh", cursor);
      if (start === -1) {
        visible += fragment.slice(cursor);
        break;
      }
      if (!isNameEnd(fragment[start + 4])) {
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
  // A cell or shared string has a handful of runs; a quarter of a million
  // empty ones fit in a megabyte and cost far more than that to list.
  for (const run of children(visible, "t", MAX_TEXT_RUNS)) {
    out += run.body.length > rawCap ? run.body.slice(0, rawCap) : run.body;
    if (out.length >= rawCap) break;
  }
  return decodeXmlText(out);
}

const isNameEndByte = (byte: number | undefined): boolean =>
  byte === 0x20 ||
  byte === 0x2f ||
  byte === 0x3e ||
  byte === 0x09 ||
  byte === 0x0a ||
  byte === 0x0d;

/**
 * Refuses a part that uses XML this reader does not read exactly. Returns
 * the part as a Buffer, whose searches are the platform's own and fast.
 */
function requirePlainXml(part: Uint8Array): Buffer {
  const buffer = Buffer.from(part.buffer, part.byteOffset, part.byteLength);
  // UTF-16 starts with a byte-order mark; every search here assumes UTF-8.
  if ((buffer[0] === 0xff && buffer[1] === 0xfe) || (buffer[0] === 0xfe && buffer[1] === 0xff)) {
    throw unusual();
  }
  if (buffer.includes("<!--") || buffer.includes("<![CDATA[") || buffer.includes("<!DOCTYPE")) {
    throw unusual();
  }
  // One XML declaration at the very start, after an optional UTF-8 mark, and
  // no other processing instruction: their content is not element content,
  // and a search for "<row" would not know that.
  const first = buffer.indexOf("<?");
  if (first !== -1) {
    const bom = buffer[0] === 0xef && buffer[1] === 0xbb && buffer[2] === 0xbf ? 3 : 0;
    if (first !== bom || buffer.indexOf("<?", first + 2) !== -1) throw unusual();
    const close = buffer.indexOf("?>", first);
    if (close === -1 || close - first > 200) throw unusual();
    const declaration = buffer.toString("latin1", first, close).toLowerCase();
    const encoding = /encoding\s*=\s*["']([^"']*)["']/.exec(declaration)?.[1];
    if (encoding != null && encoding !== "utf-8" && encoding !== "utf8") throw unusual();
  }
  return buffer;
}

/**
 * Calls back with each element of one name in an XML part, decoded on its
 * own, so the part is never one string. The name must stand alone: "<row"
 * does not match "<rowBreaks". An element that is not closed exactly is
 * refused, and so is one longer than MAX_ELEMENT_BYTES.
 */
function eachElement(part: Buffer, name: string, visit: (element: string) => void): void {
  const open = `<${name}`;
  const close = `</${name}>`;
  const looseClose = `</${name}`;
  let cursor = 0;
  while (cursor < part.length) {
    const start = part.indexOf(open, cursor);
    if (start === -1) break;
    if (!isNameEndByte(part[start + open.length])) {
      cursor = start + open.length;
      continue;
    }
    // The opening tag is short; its end is found in text, where a ">" inside
    // a quoted value is not mistaken for it.
    const headLimit = Math.min(part.length, start + 4096);
    const head = part.toString("latin1", start, headLimit);
    const headEnd = tagEndIndex(head, 0);
    if (headEnd === -1) throw unusual();
    const tagEnd = start + headEnd;
    let end: number;
    if (part[tagEnd - 1] === 0x2f) {
      end = tagEnd + 1; // self-closing
    } else {
      const closing = part.indexOf(close, tagEnd);
      const loose = part.indexOf(looseClose, tagEnd);
      if (closing === -1 || loose !== closing) throw unusual();
      end = closing + close.length;
    }
    if (end - start > MAX_ELEMENT_BYTES) throw tooLarge();
    visit(decode(part.subarray(start, end)));
    cursor = end;
  }
  // An end tag of this name written loosely anywhere, with no opening the
  // loop could pair it with, is also outside what is read exactly.
  let stray = part.indexOf(looseClose, 0);
  while (stray !== -1) {
    const after = part[stray + looseClose.length];
    if (after !== 0x3e && isNameEndByte(after)) throw unusual();
    stray = part.indexOf(looseClose, stray + looseClose.length);
  }
}

/**
 * A numeric cell written in scientific notation, as plain digits. Excel
 * stores 0.07 as 7.0000000000000007E-2: read as written, a cost under ten
 * cents would not look like an amount and its line would be blocked. The
 * caller passes only a numeric cell: "1.5E1" typed as text, or produced as
 * text by a formula, stays as written.
 * Anything that is not such a number, or is too large or small to write
 * plainly, is returned unchanged.
 */
export function plainNumber(text: string): string {
  const trimmed = text.trim();
  if (!/^-?\d+(\.\d+)?[eE][+-]?\d{1,3}$/.test(trimmed)) return text;
  const value = Number(trimmed);
  if (!Number.isFinite(value) || Math.abs(value) >= 1e15) return text;
  if (value !== 0 && Math.abs(value) < 1e-9) return text;
  // Fifteen significant digits is every digit a spreadsheet number holds, so
  // a thirteen-digit barcode keeps its digits, and it still drops the binary
  // noise at the end of 7.0000000000000007E-2.
  const plain = String(Number(value.toPrecision(15)));
  return /e/i.test(plain) ? value.toFixed(12).replace(/\.?0+$/, "") : plain;
}

/** Column index from a cell reference: A1 is 0, AB7 is 27. -1 when there is none. */
export function columnIndex(reference: string | null | undefined): number {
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
  for (const relationship of children(relsXml, "Relationship", 10_000)) {
    const attrs = attributes(relationship.open);
    const id = attrs.get("Id");
    const target = attrs.get("Target");
    if (!id || !target) continue;
    // Targets are relative to xl/, or absolute from the zip's root.
    const path = target.startsWith("/") ? target.slice(1) : `xl/${target.replace(/^\.\//, "")}`;
    targets.set(id, path);
  }
  const sheets: SheetEntry[] = [];
  for (const sheet of children(workbookXml, "sheet", 10_000)) {
    const attrs = attributes(sheet.open);
    const name = attrs.get("name");
    const id = attrs.get("r:id");
    const state = attrs.get("state");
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

  const workbookPart = requirePlainXml(readEntry(bytes, WORKBOOK, workbookRecord));
  const relsPart = requirePlainXml(readEntry(bytes, WORKBOOK_RELS, relsRecord));

  const sheets = listSheets(decode(workbookPart), decode(relsPart));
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

  // The longest a reference can be is ten characters for one of text, so
  // this much raw text always holds a full cell's worth once decoded.
  const rawCap = limits.maxCellChars * 12 + 64;
  const clip = (text: string): string => {
    const trimmed = text.trim();
    return trimmed.length > limits.maxCellChars
      ? trimmed.slice(0, limits.maxCellChars).trimEnd()
      : trimmed;
  };

  const shared: string[] = [];
  if (sharedRecord) {
    const sharedPart = requirePlainXml(readEntry(bytes, SHARED_STRINGS, sharedRecord));
    eachElement(sharedPart, "si", (element) => {
      if (shared.length >= MAX_SHARED_STRINGS) throw tooLarge();
      shared.push(clip(textRuns(element, rawCap)));
    });
  }

  const sheetPart = requirePlainXml(readEntry(bytes, sheet.path, sheetRecord));

  const grid: string[][] = [];
  let previousRow = 0;
  eachElement(sheetPart, "row", (element) => {
    const headEnd = tagEndIndex(element, 0);
    const head = element.slice(0, headEnd + 1);
    const numbered = Number.parseInt(attributes(head).get("r") ?? "", 10);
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
    for (const cell of children(element.slice(head.length), "c", MAX_CELLS_PER_ROW)) {
      const attrs = attributes(cell.open);
      const referenced = columnIndex(attrs.get("r"));
      const column = referenced >= 0 ? referenced : nextColumn;
      nextColumn = column + 1;
      if (column >= limits.maxColumns) continue;

      const type = attrs.get("t");
      let text = "";
      if (type === "inlineStr") {
        text = textRuns(cell.body, rawCap);
      } else {
        const value = children(cell.body, "v", 1)[0]?.body ?? "";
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
          // A number, or a formula's cached string or number. Only a number
          // (no type, or "n") is rewritten: a formula's text result such as
          // an item number "12E3" is text and stays as written.
          const raw = decodeXmlText(value.length > rawCap ? value.slice(0, rawCap) : value);
          text = type === undefined || type === "n" ? plainNumber(raw) : raw;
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
