/**
 * Reading a Google Ads or Microsoft Advertising campaign report export
 * (MI-01, docs/49 §4). Pure: no database, no network.
 *
 * Exports carry lines before the header (a report title, the date range,
 * Microsoft's report block) and after the data (Google's "Total:" rows,
 * Microsoft's copyright line). The header is found by its columns; totals rows
 * are kept to check the sum against; every data row is either read or
 * rejected with its line number and the reason. Nothing is guessed: a date
 * that could be read two ways, a number that is not one, or the same campaign
 * and day twice makes a reject or refuses the file, never a silent choice.
 */
import Papa from "papaparse";

export type AdPlatform = "google_ads" | "microsoft_ads";
export type SlashDateOrder = "MDY" | "DMY";

export type AdReportRow = {
  /** 1-based line in the file. */
  line: number;
  /** YYYY-MM-DD, the day in the account's time zone. */
  date: string;
  campaignId: string;
  campaignName: string;
  campaignType: string | null;
  campaignStatus: string | null;
  /** The product item (Shopping, Performance Max), when the report is by item. */
  itemId: string | null;
  accountId: string | null;
  currency: string | null;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  conversionAction: string | null;
  conversions: number | null;
  conversionValue: number | null;
};

export type AdReportTotals = {
  line: number;
  label: string;
  spend: number | null;
  impressions: number | null;
  clicks: number | null;
  conversions: number | null;
  conversionValue: number | null;
};

export type AdReportParse =
  | { ok: false; error: string }
  | {
      ok: true;
      /**
       * campaign_daily: spend by campaign and day; conversion_daily:
       * conversions by action, no spend; item_daily: spend and conversions by
       * campaign, day and product item (Shopping, Performance Max).
       */
      grain: "campaign_daily" | "conversion_daily" | "item_daily";
      headerLine: number;
      /** The platform the column names point to, when they do. */
      platformHint: AdPlatform | null;
      /** Whether the file names its account (a Customer ID or account column). */
      hasAccountColumn: boolean;
      rows: AdReportRow[];
      rejects: Array<{ line: number; reason: string }>;
      totalsRows: AdReportTotals[];
      accountIds: string[];
      currencies: string[];
    };

/** Columns by the names either platform gives them, compared in lower case. */
const COLUMNS = {
  date: ["day", "date", "time period", "timeperiod", "gregorian date", "gregoriandate"],
  campaignId: ["campaign id", "campaignid"],
  campaignName: ["campaign", "campaign name", "campaignname"],
  campaignType: ["campaign type", "campaigntype"],
  campaignStatus: ["campaign status", "campaignstatus", "campaign state"],
  accountId: ["customer id", "account id", "accountid", "account number", "accountnumber"],
  currency: ["currency code", "currencycode", "currency"],
  spend: ["cost", "spend"],
  impressions: ["impr.", "impr", "impressions"],
  clicks: ["clicks"],
  conversions: ["conversions", "conv."],
  conversionValue: ["conv. value", "conversion value", "conversions value", "revenue"],
  conversionAction: ["conversion action", "conversion name", "goal"],
  itemId: [
    "item id",
    "itemid",
    "product item id",
    "merchant product id",
    "merchantproductid",
    "offer id",
  ],
} as const;
type Column = keyof typeof COLUMNS;

/** How many lines a report may carry before its header. */
const HEADER_SEARCH_LINES = 30;
export const MAX_REPORT_ROWS = 50_000;

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

function isoDate(year: number, month: number, day: number): string | null {
  if (month < 1 || month > 12 || day < 1 || day > 31 || year < 2000 || year > 2100) return null;
  const date = new Date(Date.UTC(year, month - 1, day));
  if (date.getUTCMonth() !== month - 1 || date.getUTCDate() !== day) return null;
  return date.toISOString().slice(0, 10);
}

/** A report date as YYYY-MM-DD, or null with no guess. */
export function parseReportDate(raw: string, slashOrder: SlashDateOrder): string | null {
  const text = raw.trim();
  let match = text.match(/^(\d{4})-(\d{1,2})-(\d{1,2})$/);
  if (match) return isoDate(Number(match[1]), Number(match[2]), Number(match[3]));
  match = text.match(/^(\d{1,2})\/(\d{1,2})\/(\d{4})$/);
  if (match) {
    const [a, b, year] = [Number(match[1]), Number(match[2]), Number(match[3])];
    return slashOrder === "MDY" ? isoDate(year, a, b) : isoDate(year, b, a);
  }
  match = text.match(/^([A-Za-z]{3,9})\.? (\d{1,2}), (\d{4})$/);
  if (match) {
    const month = MONTHS[match[1]!.toLowerCase().slice(0, 3)];
    return month ? isoDate(Number(match[3]), month, Number(match[2])) : null;
  }
  return null;
}

/** A number as a report writes it; "--" and blank are unknown, not zero. */
export function parseReportNumber(raw: string | undefined): number | null | "invalid" {
  if (raw == null) return null;
  const text = raw.trim();
  if (text === "" || text === "--" || text === "—") return null;
  const negative = /^\(.*\)$/.test(text);
  // Currency marks come off; a comma is read only as a thousands separator
  // (1,234.56). A decimal comma (12,50 or 1.234,56) or a space inside the
  // number is refused rather than read as a different amount.
  const bare = text
    .replace(/^\((.*)\)$/, "$1")
    .replace(/CA\$|US\$|[$€£]/g, "")
    .trim();
  if (!/^-?(\d{1,3}(,\d{3})+|\d+)(\.\d+)?$/.test(bare)) return "invalid";
  const value = Number(bare.replace(/,/g, ""));
  return negative ? -value : value;
}

const normalise = (cell: string): string => cell.trim().replace(/^"|"$/g, "").toLowerCase();

function findColumns(cells: string[]): Partial<Record<Column, number>> {
  const found: Partial<Record<Column, number>> = {};
  const names = cells.map(normalise);
  for (const [column, aliases] of Object.entries(COLUMNS) as Array<[Column, readonly string[]]>) {
    const index = names.findIndex((name) => aliases.includes(name));
    if (index >= 0) found[column] = index;
  }
  return found;
}

/**
 * Whether a cell is a number written with a decimal comma (12,50; 0,125;
 * 1.234,56). Some such cells look like a thousands separator on their own
 * (12,500), so one definite case refuses the whole file.
 */
export function looksLikeDecimalComma(raw: string | undefined): boolean {
  if (!raw) return false;
  const bare = raw
    .trim()
    .replace(/^\((.*)\)$/, "$1")
    .replace(/CA\$|US\$|[$€£]/g, "")
    .trim();
  return (
    /^-?\d+,\d{1,2}$/.test(bare) ||
    /^-?\d+,\d{4,}$/.test(bare) ||
    /^-?0,\d+$/.test(bare) ||
    /^-?\d{1,3}(\.\d{3})+,\d+$/.test(bare) ||
    /^-?\d{1,3}( \d{3})+(,\d+)?$/.test(bare)
  );
}

/** The account id with only its digits, so 123-456-7890 and 1234567890 agree. */
export const accountKey = (id: string): string => id.replace(/\D/g, "") || id.trim();

/**
 * The order of slashed dates in a file, from the dates themselves: a first
 * part above 12 can only be a day, a second part above 12 only a day. Null
 * when the file has no slashed date; "conflict" when both appear;
 * "unknown" when no date settles it.
 */
export function inferSlashOrder(
  rawDates: readonly string[],
): SlashDateOrder | "conflict" | "unknown" | null {
  let any = false;
  let dmy = false;
  let mdy = false;
  for (const raw of rawDates) {
    const match = raw.trim().match(/^(\d{1,2})\/(\d{1,2})\/\d{4}$/);
    if (!match) continue;
    any = true;
    if (Number(match[1]) > 12) dmy = true;
    if (Number(match[2]) > 12) mdy = true;
  }
  if (!any) return null;
  if (dmy && mdy) return "conflict";
  return dmy ? "DMY" : mdy ? "MDY" : "unknown";
}

/** Which platform's export the header looks like, when its column names say. */
export function platformOfHeader(cells: readonly string[]): AdPlatform | null {
  const names = cells.map(normalise);
  const google = ["impr.", "conv. value", "customer id", "day", "cost"].some((n) =>
    names.includes(n),
  );
  const microsoft = ["timeperiod", "spend", "accountnumber", "revenue", "campaignid"].some((n) =>
    names.includes(n),
  );
  return google && !microsoft ? "google_ads" : microsoft && !google ? "microsoft_ads" : null;
}

export function parseAdReport(
  text: string,
  options: { slashDateOrder?: SlashDateOrder } = {},
): AdReportParse {
  const parsed = Papa.parse<string[]>(text.replace(/^﻿/, ""), { skipEmptyLines: false });
  const lines = parsed.data;

  let headerIndex = -1;
  let columns: Partial<Record<Column, number>> = {};
  for (let i = 0; i < Math.min(lines.length, HEADER_SEARCH_LINES); i++) {
    const found = findColumns(lines[i] ?? []);
    if (found.date != null && (found.campaignId != null || found.campaignName != null)) {
      headerIndex = i;
      columns = found;
      break;
    }
  }
  if (headerIndex < 0) {
    return {
      ok: false,
      error:
        "No header row with a date column (Day, Date or Time period) and a campaign column was found in the first 30 lines.",
    };
  }
  if (columns.campaignId == null) {
    return {
      ok: false,
      error:
        "The report has no Campaign ID column. Add it before exporting: campaign names change, and figures are kept by the campaign's id.",
    };
  }
  const byAction = columns.conversionAction != null;
  if (byAction && columns.spend != null) {
    return {
      ok: false,
      error:
        "The report is split by conversion action and also has a cost column: cost would repeat on every action's row. Export conversions by action without cost, and spend in a separate report.",
    };
  }
  if (!byAction && columns.spend == null) {
    return { ok: false, error: "The report has no Cost or Spend column." };
  }
  const byItem = columns.itemId != null;
  if (byItem && byAction) {
    return {
      ok: false,
      error:
        "The report is split by both product item and conversion action. Export items with their Conversions total, without the action split.",
    };
  }

  const cell = (row: string[], column: Column): string | undefined => {
    const index = columns[column];
    return index == null ? undefined : row[index];
  };

  const numericColumns: Column[] = [
    "spend",
    "impressions",
    "clicks",
    "conversions",
    "conversionValue",
  ];
  const decimalComma = lines
    .slice(headerIndex + 1)
    .some((row) => numericColumns.some((column) => looksLikeDecimalComma(cell(row, column))));
  if (decimalComma) {
    return {
      ok: false,
      error:
        "The file writes numbers with a decimal comma (12,50). Export it with a point as the decimal mark (the account's language set to English) so no amount is misread.",
    };
  }

  // Slashed dates are read in the order the file itself shows, or the one the
  // person stated; never a default.
  const inferred = inferSlashOrder(
    lines.slice(headerIndex + 1).map((row) => cell(row, "date") ?? ""),
  );
  if (inferred === "conflict") {
    return {
      ok: false,
      error:
        "The file's dates are written both day-first and month-first. Export it again with one date format.",
    };
  }
  let slashOrder: SlashDateOrder = "MDY";
  if (inferred === "DMY" || inferred === "MDY") {
    if (options.slashDateOrder && options.slashDateOrder !== inferred) {
      return {
        ok: false,
        error: `The file's dates can only be ${inferred === "DMY" ? "day/month/year" : "month/day/year"}, not the order chosen.`,
      };
    }
    slashOrder = inferred;
  } else if (inferred === "unknown") {
    if (!options.slashDateOrder) {
      return {
        ok: false,
        error:
          "The file's dates could be read as day/month or month/day. Choose the order the account uses and upload it again.",
      };
    }
    slashOrder = options.slashDateOrder;
  }

  const rows: AdReportRow[] = [];
  const rejects: Array<{ line: number; reason: string }> = [];
  const totalsRows: AdReportTotals[] = [];
  const seen = new Map<string, number>();

  for (let i = headerIndex + 1; i < lines.length; i++) {
    const row = lines[i] ?? [];
    const line = i + 1;
    const first = (row[0] ?? "").trim();
    const nonEmpty = row.filter((value) => value.trim() !== "").length;
    if (nonEmpty === 0) continue;

    const numbers = {
      spend: parseReportNumber(cell(row, "spend")),
      impressions: parseReportNumber(cell(row, "impressions")),
      clicks: parseReportNumber(cell(row, "clicks")),
      conversions: parseReportNumber(cell(row, "conversions")),
      conversionValue: parseReportNumber(cell(row, "conversionValue")),
    };
    const num = (v: number | null | "invalid"): number | null => (v === "invalid" ? null : v);

    // A totals row has no campaign id; a campaign whose name starts with
    // "Total" is a campaign.
    const idCell = (cell(row, "campaignId") ?? "").trim();
    const isTotals =
      (idCell === "" || idCell === "--") &&
      (/^total/i.test(first) || /^total/i.test((cell(row, "campaignName") ?? "").trim()));
    if (isTotals) {
      totalsRows.push({
        line,
        label: first || (cell(row, "campaignName") ?? "").trim(),
        spend: num(numbers.spend),
        impressions: num(numbers.impressions),
        clicks: num(numbers.clicks),
        conversions: num(numbers.conversions),
        conversionValue: num(numbers.conversionValue),
      });
      continue;
    }

    const rawDate = (cell(row, "date") ?? "").trim();
    const campaignId = (cell(row, "campaignId") ?? "").trim();
    // A trailer (copyright line, report footer) is one cell with no campaign:
    // not data, not a reject.
    if (!campaignId && nonEmpty <= 1) continue;

    if (rows.length + rejects.length >= MAX_REPORT_ROWS) {
      return { ok: false, error: `The report has more than ${MAX_REPORT_ROWS} rows.` };
    }

    const date = parseReportDate(rawDate, slashOrder);
    if (!date) {
      rejects.push({ line, reason: `Date "${rawDate}" is not a date this import reads` });
      continue;
    }
    if (!campaignId || campaignId === "--") {
      rejects.push({ line, reason: "No campaign id" });
      continue;
    }
    const invalid = (Object.entries(numbers) as Array<[string, number | null | "invalid"]>).find(
      ([, value]) => value === "invalid",
    );
    if (invalid) {
      rejects.push({ line, reason: `${invalid[0]} is not a number` });
      continue;
    }
    const spend = num(numbers.spend);
    if (!byAction && spend == null) {
      rejects.push({ line, reason: "No cost" });
      continue;
    }
    if (spend != null && spend < 0) {
      rejects.push({ line, reason: "Cost below zero (a credit); not imported as spend" });
      continue;
    }
    const impressions = num(numbers.impressions);
    const clicks = num(numbers.clicks);
    if (
      (impressions != null && (!Number.isInteger(impressions) || impressions < 0)) ||
      (clicks != null && (!Number.isInteger(clicks) || clicks < 0))
    ) {
      rejects.push({ line, reason: "Impressions and clicks must be whole numbers, zero or more" });
      continue;
    }
    const action = byAction ? (cell(row, "conversionAction") ?? "").trim() : null;
    if (byAction && !action) {
      rejects.push({ line, reason: "No conversion action" });
      continue;
    }

    const itemId = byItem ? (cell(row, "itemId") ?? "").trim() : null;
    if (byItem && (!itemId || itemId === "--")) {
      rejects.push({ line, reason: "No item id" });
      continue;
    }

    const key = `${campaignId}|${date}|${action ?? ""}|${itemId ?? ""}`;
    const earlier = seen.get(key);
    if (earlier != null) {
      return {
        ok: false,
        error: `Lines ${earlier} and ${line} are the same campaign and day${action ? " and action" : ""}${itemId ? " and item" : ""}. The report must have one row for each; export it without other segments (device, network, hour).`,
      };
    }
    seen.set(key, line);

    rows.push({
      line,
      date,
      campaignId,
      campaignName: (cell(row, "campaignName") ?? "").trim() || campaignId,
      campaignType: (cell(row, "campaignType") ?? "").trim() || null,
      campaignStatus: (cell(row, "campaignStatus") ?? "").trim() || null,
      itemId,
      accountId: (cell(row, "accountId") ?? "").trim() || null,
      currency: (cell(row, "currency") ?? "").trim().toUpperCase() || null,
      spend,
      impressions,
      clicks,
      conversionAction: action,
      conversions: num(numbers.conversions),
      conversionValue: num(numbers.conversionValue),
    });
  }

  return {
    ok: true,
    grain: byItem ? "item_daily" : byAction ? "conversion_daily" : "campaign_daily",
    headerLine: headerIndex + 1,
    platformHint: platformOfHeader(lines[headerIndex] ?? []),
    hasAccountColumn: columns.accountId != null,
    rows,
    rejects,
    totalsRows,
    accountIds: [...new Set(rows.map((r) => r.accountId).filter((v): v is string => !!v))],
    currencies: [...new Set(rows.map((r) => r.currency).filter((v): v is string => !!v))],
  };
}

/** Sums of the rows read, at source precision (cents kept as given). */
export function reportSums(rows: readonly AdReportRow[]): {
  spend: number;
  impressions: number;
  clicks: number;
  conversions: number;
  conversionValue: number;
} {
  const sum = (pick: (r: AdReportRow) => number | null) =>
    rows.reduce((total, row) => total + (pick(row) ?? 0), 0);
  const round = (v: number, places: number) => Math.round(v * 10 ** places) / 10 ** places;
  return {
    spend: round(
      sum((r) => r.spend),
      4,
    ),
    impressions: sum((r) => r.impressions),
    clicks: sum((r) => r.clicks),
    conversions: round(
      sum((r) => r.conversions),
      4,
    ),
    conversionValue: round(
      sum((r) => r.conversionValue),
      4,
    ),
  };
}

/** Which figures the rows carry at all: a sum over a column the file lacks is not a zero. */
export function reportPresence(rows: readonly AdReportRow[]): {
  spend: boolean;
  impressions: boolean;
  clicks: boolean;
  conversions: boolean;
  conversionValue: boolean;
} {
  const has = (pick: (r: AdReportRow) => number | null) => rows.some((r) => pick(r) != null);
  return {
    spend: has((r) => r.spend),
    impressions: has((r) => r.impressions),
    clicks: has((r) => r.clicks),
    conversions: has((r) => r.conversions),
    conversionValue: has((r) => r.conversionValue),
  };
}

/**
 * Whether the rows read add up to one of the file's own totals rows (Google
 * writes several: account, campaigns, filtered). "none" when the file has no
 * totals row; "mismatch" when none agrees, which the preview shows before
 * anyone confirms.
 */
export function totalsCheck(
  rows: readonly AdReportRow[],
  totalsRows: readonly AdReportTotals[],
): { status: "match" | "mismatch" | "none"; label: string | null } {
  if (totalsRows.length === 0) return { status: "none", label: null };
  const sums = reportSums(rows);
  const agrees = (total: AdReportTotals) =>
    (total.spend == null || Math.abs(total.spend - sums.spend) < 0.005) &&
    (total.clicks == null || total.clicks === sums.clicks) &&
    (total.impressions == null || total.impressions === sums.impressions) &&
    (total.spend != null || total.clicks != null || total.conversions != null) &&
    (total.conversions == null || Math.abs(total.conversions - sums.conversions) < 0.005);
  const match = totalsRows.find(agrees);
  return match ? { status: "match", label: match.label } : { status: "mismatch", label: null };
}
