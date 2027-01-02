/**
 * Importing a platform's campaign export (MI-01, docs/49 §4).
 *
 * Stage, then confirm: an uploaded file is read and its rows are stored under
 * a pending run with a preview (dates, totals, the file's own totals check,
 * rejects, what it supersedes). Nothing counts until a person confirms it. A
 * file already imported for the account is refused; a later file for the same
 * days supersedes the earlier figures without overwriting them (`facts.ts`);
 * a confirmed run can be reversed, with a reason, and nothing is deleted.
 *
 * Writes only the Marketing Intelligence tables and the audit log. Calls no
 * platform, store or model.
 */
import { createHash } from "node:crypto";

import type { Prisma } from "@prisma/client";

import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";

import {
  accountKey,
  parseAdReport,
  reportPresence,
  reportSums,
  totalsCheck,
  type AdReportRow,
  type SlashDateOrder,
} from "./ad-report";
import { campaignDayKey, conversionKey, currentFacts, itemDayKey, pendingExpired } from "./facts";

export const AD_PLATFORMS = {
  google_ads: "Google Ads",
  microsoft_ads: "Microsoft Advertising",
} as const;
export type AdPlatformKey = keyof typeof AD_PLATFORMS;

export const MAX_IMPORT_BYTES = 5 * 1024 * 1024;
const REJECTS_SHOWN = 50;
const INSERT_CHUNK = 1000;

export type ImportPreview = {
  platform: AdPlatformKey;
  grain: "campaign_daily" | "conversion_daily" | "item_daily";
  headerLine: number;
  rowsRead: number;
  rowsRejected: number;
  rejects: Array<{ line: number; reason: string }>;
  dateFrom: string;
  dateTo: string;
  currency: string;
  sums: ReturnType<typeof reportSums>;
  /** Which of those sums the file carried at all; the others are "not in the file". */
  present: ReturnType<typeof reportPresence>;
  fileTotals: ReturnType<typeof totalsCheck>;
  campaigns: { total: number; new: number };
  /** "column" when the file names its account; "none" when it does not, which the preview says. */
  accountIdentity: "column" | "none";
  /**
   * Days already held that this file would supersede, and the spend on each
   * side; and days held in the file's date span that the file does not have,
   * which keep their earlier figures.
   */
  supersedes: { keys: number; spendBefore: number; spendAfter: number; heldNotInFile: number };
  /** Campaign names and labels as the file gives them, applied on confirmation. */
  campaignMeta: Array<{
    externalId: string;
    name: string;
    type: string | null;
    status: string | null;
  }>;
};

type Result<T> = ({ ok: true } & T) | { ok: false; error: string };

const isPlatform = (value: string): value is AdPlatformKey => value in AD_PLATFORMS;

export async function createAdAccount(input: {
  actorUserId: string;
  storeId: string;
  platform: string;
  externalId: string;
  name?: string | null;
  currency: string;
  timeZone?: string | null;
}): Promise<Result<{ id: string }>> {
  const platform = input.platform.trim();
  const externalId = input.externalId.trim();
  const currency = input.currency.trim().toUpperCase();
  if (!isPlatform(platform))
    return { ok: false, error: "Choose Google Ads or Microsoft Advertising." };
  if (!externalId || externalId.length > 64) return { ok: false, error: "Enter the account id." };
  if (!/^[A-Z]{3}$/.test(currency))
    return { ok: false, error: "Enter the account's currency code." };
  const store = await prisma.store.findUnique({
    where: { id: input.storeId },
    select: { id: true },
  });
  if (!store) return { ok: false, error: "No such store." };
  const externalKey = accountKey(externalId);
  const existing = await prisma.adAccount.findFirst({
    where: { platform, externalKey },
    select: { id: true },
  });
  if (existing) return { ok: false, error: "That account is already recorded." };
  // The unique key (platform, externalKey) settles a race between two people.
  const account = await prisma.adAccount
    .create({
      data: {
        storeId: store.id,
        platform,
        externalId,
        externalKey,
        name: input.name?.trim() || null,
        currency,
        timeZone: input.timeZone?.trim() || null,
        createdById: input.actorUserId,
      },
      select: { id: true },
    })
    .catch((error: { code?: string }) => {
      if (error?.code === "P2002") return null;
      throw error;
    });
  if (!account) return { ok: false, error: "That account is already recorded." };
  await writeAudit({
    actorUserId: input.actorUserId,
    action: "marketing.ad_account_created",
    entityType: "AdAccount",
    entityId: account.id,
    afterData: { storeId: store.id, platform, externalId, currency },
  });
  return { ok: true, id: account.id };
}

/**
 * The file's text: UTF-8, or UTF-16 when it starts with that byte order mark
 * or, without one, when its first characters are ASCII with zero bytes
 * between them (how Excel's "Unicode text" and some report downloads save).
 */
export function decodeReport(bytes: Buffer): string {
  if (bytes[0] === 0xff && bytes[1] === 0xfe) return bytes.subarray(2).toString("utf16le");
  const bigEndian = (start: number) => {
    const swapped = Buffer.from(bytes.subarray(start, start + ((bytes.length - start) & ~1)));
    swapped.swap16();
    return swapped.toString("utf16le");
  };
  if (bytes[0] === 0xfe && bytes[1] === 0xff) return bigEndian(2);
  if (bytes.length >= 4 && bytes[0] !== 0 && bytes[1] === 0 && bytes[2] !== 0 && bytes[3] === 0) {
    return bytes.toString("utf16le");
  }
  if (bytes.length >= 4 && bytes[0] === 0 && bytes[1] !== 0 && bytes[2] === 0 && bytes[3] !== 0) {
    return bigEndian(0);
  }
  return bytes.toString("utf8");
}

const day = (iso: string): Date => new Date(iso + "T00:00:00Z");
const num = (value: Prisma.Decimal | number | null | undefined): number =>
  value == null ? 0 : Number(value);

export async function stageAdImport(input: {
  actorUserId: string;
  adAccountId: string;
  fileName: string;
  bytes: Buffer;
  slashDateOrder?: SlashDateOrder;
}): Promise<Result<{ runId: string; preview: ImportPreview }>> {
  const account = await prisma.adAccount.findUnique({
    where: { id: input.adAccountId },
    select: { id: true, storeId: true, platform: true, externalId: true, currency: true },
  });
  if (!account || !isPlatform(account.platform)) return { ok: false, error: "No such account." };
  if (input.bytes.length === 0) return { ok: false, error: "The file is empty." };
  if (input.bytes.length > MAX_IMPORT_BYTES) {
    return { ok: false, error: "The file is larger than 5 MB. Export a shorter date range." };
  }

  const checksum = createHash("sha256").update(input.bytes).digest("hex");
  // The same file counts once, under whichever account took it first.
  const already = await prisma.marketingImportRun.findFirst({
    where: { checksum, status: "confirmed" },
    select: { id: true, adAccountId: true },
  });
  if (already) {
    return {
      ok: false,
      error:
        already.adAccountId === account.id
          ? `This file was already imported for this account (run ${already.id}). Reverse that run first to import it again.`
          : `This file was already imported under another account (run ${already.id}).`,
    };
  }

  const parsed = parseAdReport(decodeReport(input.bytes), {
    slashDateOrder: input.slashDateOrder,
  });
  if (!parsed.ok) return { ok: false, error: parsed.error };
  if (parsed.platformHint && parsed.platformHint !== account.platform) {
    return {
      ok: false,
      error: `The file looks like a ${AD_PLATFORMS[parsed.platformHint]} export; the account is ${AD_PLATFORMS[account.platform]}.`,
    };
  }
  if (parsed.rows.length === 0) {
    return {
      ok: false,
      error:
        `No row could be read (${parsed.rejects.length} rejected). ${parsed.rejects[0]?.reason ?? ""}`.trim(),
    };
  }
  const foreign = parsed.accountIds.filter(
    (id) => accountKey(id) !== accountKey(account.externalId),
  );
  if (foreign.length) {
    return {
      ok: false,
      error: `The file is for account ${foreign[0]}, not ${account.externalId}.`,
    };
  }
  const otherCurrency = parsed.currencies.filter((c) => c !== account.currency);
  if (otherCurrency.length) {
    return {
      ok: false,
      error: `The file is in ${otherCurrency.join(", ")}; the account is recorded in ${account.currency}.`,
    };
  }

  const dates = parsed.rows.map((r) => r.date).sort();
  const dateFrom = dates[0]!;
  const dateTo = dates[dates.length - 1]!;

  const campaignMeta = [
    ...new Map(
      parsed.rows.map((r) => [
        r.campaignId,
        {
          externalId: r.campaignId,
          name: r.campaignName,
          type: r.campaignType,
          status: r.campaignStatus,
        },
      ]),
    ).values(),
  ];
  const known = await prisma.adCampaign.findMany({
    where: { adAccountId: account.id, externalId: { in: campaignMeta.map((c) => c.externalId) } },
    select: { id: true, externalId: true },
  });
  // A campaign id belongs to one account: a file whose campaigns are already
  // held under another account of the platform (another store's, say) is
  // refused, so the same spend cannot count twice.
  const elsewhere = await prisma.adCampaign.findFirst({
    where: {
      externalId: { in: campaignMeta.map((c) => c.externalId) },
      adAccountId: { not: account.id },
      adAccount: { platform: account.platform },
      // Only a campaign with figures in a confirmed run: a wrong upload that
      // was discarded, or is still pending, holds nothing.
      OR: [
        { daily: { some: { importRun: { status: "confirmed" } } } },
        { conversions: { some: { importRun: { status: "confirmed" } } } },
        { items: { some: { importRun: { status: "confirmed" } } } },
      ],
    },
    select: { externalId: true, adAccount: { select: { externalId: true } } },
  });
  if (elsewhere) {
    return {
      ok: false,
      error: `Campaign ${elsewhere.externalId} is already recorded under account ${elsewhere.adAccount.externalId}. Import the file under that account.`,
    };
  }

  const supersedes = await supersededBy(
    account.id,
    parsed.grain,
    parsed.rows,
    known,
    dateFrom,
    dateTo,
  );
  const preview: ImportPreview = {
    platform: account.platform,
    grain: parsed.grain,
    headerLine: parsed.headerLine,
    rowsRead: parsed.rows.length,
    rowsRejected: parsed.rejects.length,
    rejects: parsed.rejects.slice(0, REJECTS_SHOWN),
    dateFrom,
    dateTo,
    currency: account.currency,
    sums: reportSums(parsed.rows),
    present: reportPresence(parsed.rows),
    fileTotals: totalsCheck(parsed.rows, parsed.totalsRows),
    campaigns: { total: campaignMeta.length, new: campaignMeta.length - known.length },
    accountIdentity: parsed.hasAccountColumn ? "column" : "none",
    supersedes,
    campaignMeta,
  };

  const runId = await prisma.$transaction(
    async (tx) => {
      // An earlier unconfirmed upload of the same file gives way to this one.
      await tx.marketingImportRun.updateMany({
        where: { adAccountId: account.id, checksum, status: "pending" },
        data: { status: "discarded" },
      });
      await tx.adCampaign.createMany({
        data: campaignMeta.map((c) => ({
          adAccountId: account.id,
          externalId: c.externalId,
          name: c.name,
          campaignType: c.type,
          status: c.status,
        })),
        skipDuplicates: true,
      });
      const campaigns = await tx.adCampaign.findMany({
        where: {
          adAccountId: account.id,
          externalId: { in: campaignMeta.map((c) => c.externalId) },
        },
        select: { id: true, externalId: true },
      });
      const campaignId = new Map(campaigns.map((c) => [c.externalId, c.id]));
      const run = await tx.marketingImportRun.create({
        data: {
          storeId: account.storeId,
          adAccountId: account.id,
          source: `${account.platform}_${parsed.grain === "item_daily" ? "item" : "campaign"}_csv`,
          fileName: input.fileName.slice(0, 200),
          checksum,
          grain: parsed.grain,
          dateFrom: day(dateFrom),
          dateTo: day(dateTo),
          currency: account.currency,
          rowsRead: parsed.rows.length + parsed.rejects.length,
          rowsStored: parsed.rows.length,
          rowsRejected: parsed.rejects.length,
          status: "pending",
          preview: preview as unknown as Prisma.InputJsonValue,
          createdById: input.actorUserId,
        },
        select: { id: true },
      });
      for (let i = 0; i < parsed.rows.length; i += INSERT_CHUNK) {
        const chunk = parsed.rows.slice(i, i + INSERT_CHUNK);
        // Item figures are a breakdown of campaign figures the campaign
        // report already holds: they go only to their own table, so the
        // same spend or conversion never counts twice.
        if (parsed.grain === "item_daily") {
          await tx.adItemDaily.createMany({
            data: chunk.map((r) => ({
              importRunId: run.id,
              adAccountId: account.id,
              adCampaignId: campaignId.get(r.campaignId)!,
              date: day(r.date),
              itemId: r.itemId!,
              spend: r.spend ?? 0,
              impressions: r.impressions,
              clicks: r.clicks,
              conversions: r.conversions,
              conversionValue: r.conversionValue,
            })),
          });
          continue;
        }
        if (parsed.grain === "campaign_daily") {
          await tx.adCampaignDaily.createMany({
            data: chunk.map((r) => ({
              importRunId: run.id,
              adAccountId: account.id,
              adCampaignId: campaignId.get(r.campaignId)!,
              date: day(r.date),
              spend: r.spend ?? 0,
              impressions: r.impressions,
              clicks: r.clicks,
            })),
          });
        }
        // A campaign report's Conversions column counts every action the
        // account includes in it; it is kept as the reported total.
        const conversions = chunk.filter(
          (r) => r.conversionAction != null || r.conversions != null || r.conversionValue != null,
        );
        if (conversions.length) {
          await tx.adConversionDaily.createMany({
            data: conversions.map((r) => ({
              importRunId: run.id,
              adAccountId: account.id,
              adCampaignId: campaignId.get(r.campaignId)!,
              date: day(r.date),
              conversionAction: r.conversionAction ?? "reported_total",
              conversions: r.conversions,
              conversionValue: r.conversionValue,
            })),
          });
        }
      }
      return run.id;
    },
    { timeout: 120_000 },
  );

  await writeAudit({
    actorUserId: input.actorUserId,
    action: "marketing.ad_import_staged",
    entityType: "MarketingImportRun",
    entityId: runId,
    afterData: {
      adAccountId: account.id,
      fileName: input.fileName.slice(0, 200),
      dateFrom,
      dateTo,
      rows: parsed.rows.length,
      rejected: parsed.rejects.length,
      fileTotals: preview.fileTotals.status,
    },
  });
  return { ok: true, runId, preview };
}

/** What the file would replace among the figures that count today. */
async function supersededBy(
  adAccountId: string,
  grain: "campaign_daily" | "conversion_daily" | "item_daily",
  rows: readonly AdReportRow[],
  known: ReadonlyArray<{ id: string; externalId: string }>,
  dateFrom: string,
  dateTo: string,
): Promise<ImportPreview["supersedes"]> {
  const idOf = new Map(known.map((c) => [c.externalId, c.id]));
  // Every figure that counts for the account in the file's date span, so the
  // preview can say both what the file replaces and what it leaves standing.
  const where = {
    adAccountId,
    date: { gte: day(dateFrom), lte: day(dateTo) },
    importRun: { status: "confirmed" },
  };
  const run = { select: { id: true, status: true, confirmedAt: true } } as const;
  if (grain === "item_daily") {
    const held = currentFacts(
      (
        await prisma.adItemDaily.findMany({
          where,
          select: { adCampaignId: true, date: true, itemId: true, spend: true, importRun: run },
        })
      ).map((f) => ({ ...f, run: f.importRun })),
      itemDayKey,
    );
    const heldByKey = new Map(held.map((f) => [itemDayKey(f), num(f.spend)]));
    let keys = 0;
    let spendBefore = 0;
    let spendAfter = 0;
    const inFile = new Set<string>();
    for (const row of rows) {
      const id = idOf.get(row.campaignId);
      if (!id || !row.itemId) continue;
      const key = itemDayKey({ adCampaignId: id, date: row.date, itemId: row.itemId });
      inFile.add(key);
      const before = heldByKey.get(key);
      if (before == null) continue;
      keys += 1;
      spendBefore += before;
      spendAfter += row.spend ?? 0;
    }
    const heldNotInFile = [...heldByKey.keys()].filter((key) => !inFile.has(key)).length;
    return {
      keys,
      spendBefore: round4(spendBefore),
      spendAfter: round4(spendAfter),
      heldNotInFile,
    };
  }
  if (grain === "campaign_daily") {
    const held = currentFacts(
      (
        await prisma.adCampaignDaily.findMany({
          where,
          select: { adCampaignId: true, date: true, spend: true, importRun: run },
        })
      ).map((f) => ({ ...f, run: f.importRun })),
      campaignDayKey,
    );
    const heldByKey = new Map(held.map((f) => [campaignDayKey(f), num(f.spend)]));
    let keys = 0;
    let spendBefore = 0;
    let spendAfter = 0;
    const inFile = new Set<string>();
    for (const row of rows) {
      const id = idOf.get(row.campaignId);
      if (!id) continue;
      const key = campaignDayKey({ adCampaignId: id, date: row.date });
      inFile.add(key);
      const before = heldByKey.get(key);
      if (before == null) continue;
      keys += 1;
      spendBefore += before;
      spendAfter += row.spend ?? 0;
    }
    const heldNotInFile = [...heldByKey.keys()].filter((key) => !inFile.has(key)).length;
    return {
      keys,
      spendBefore: round4(spendBefore),
      spendAfter: round4(spendAfter),
      heldNotInFile,
    };
  }
  const held = currentFacts(
    (
      await prisma.adConversionDaily.findMany({
        where,
        select: { adCampaignId: true, date: true, conversionAction: true, importRun: run },
      })
    ).map((f) => ({ ...f, run: f.importRun })),
    conversionKey,
  );
  const heldKeys = new Set(held.map(conversionKey));
  const inFile = new Set<string>();
  let keys = 0;
  for (const row of rows) {
    const id = idOf.get(row.campaignId);
    if (!id) continue;
    const key = conversionKey({
      adCampaignId: id,
      date: row.date,
      conversionAction: row.conversionAction!,
    });
    inFile.add(key);
    if (heldKeys.has(key)) keys += 1;
  }
  const heldNotInFile = [...heldKeys].filter((key) => !inFile.has(key)).length;
  return { keys, spendBefore: 0, spendAfter: 0, heldNotInFile };
}

const round4 = (v: number) => Math.round(v * 10_000) / 10_000;

export async function confirmAdImport(input: {
  actorUserId: string;
  runId: string;
  now?: Date;
}): Promise<Result<object>> {
  const now = input.now ?? new Date();
  const run = await prisma.marketingImportRun.findUnique({
    where: { id: input.runId },
    select: {
      id: true,
      status: true,
      createdAt: true,
      adAccountId: true,
      checksum: true,
      preview: true,
    },
  });
  if (!run) return { ok: false, error: "No such import." };
  if (run.status !== "pending") return { ok: false, error: `This import is ${run.status}.` };
  if (pendingExpired(run.createdAt, now)) {
    return { ok: false, error: "This preview is more than a day old. Upload the file again." };
  }
  const duplicate = await prisma.marketingImportRun.findFirst({
    where: { checksum: run.checksum, status: "confirmed" },
    select: { id: true },
  });
  if (duplicate) {
    return { ok: false, error: `This file was already imported (run ${duplicate.id}).` };
  }

  // The status flips on its own, atomically: only a run still pending moves,
  // so a second confirmation (or a reversal in between) changes nothing.
  const flipped = await prisma.marketingImportRun.updateMany({
    where: { id: run.id, status: "pending" },
    data: { status: "confirmed", confirmedAt: now, confirmedById: input.actorUserId },
  });
  if (flipped.count !== 1) return { ok: false, error: "This import was changed by someone else." };
  // Campaign names and labels as the file gives them: cosmetic, and after the
  // figures already count, so a failure here leaves the import confirmed.
  const meta = ((run.preview as unknown as ImportPreview | null)?.campaignMeta ?? []).slice(
    0,
    5000,
  );
  try {
    for (const campaign of meta) {
      await prisma.adCampaign.updateMany({
        where: { adAccountId: run.adAccountId, externalId: campaign.externalId },
        data: {
          name: campaign.name,
          campaignType: campaign.type ?? undefined,
          status: campaign.status ?? undefined,
          lastSeenAt: now,
        },
      });
    }
  } catch (error) {
    // Left as they were; the next import updates them.
    console.warn("[marketing-intelligence] campaign labels not updated on confirm", {
      runId: run.id,
      error: error instanceof Error ? error.message : String(error),
    });
  }
  await writeAudit({
    actorUserId: input.actorUserId,
    action: "marketing.ad_import_confirmed",
    entityType: "MarketingImportRun",
    entityId: run.id,
  });
  return { ok: true };
}

export async function discardAdImport(input: {
  actorUserId: string;
  runId: string;
}): Promise<Result<object>> {
  const flipped = await prisma.marketingImportRun.updateMany({
    where: { id: input.runId, status: "pending" },
    data: { status: "discarded" },
  });
  if (flipped.count !== 1)
    return { ok: false, error: "Only an unconfirmed import can be discarded." };
  await writeAudit({
    actorUserId: input.actorUserId,
    action: "marketing.ad_import_discarded",
    entityType: "MarketingImportRun",
    entityId: input.runId,
  });
  return { ok: true };
}

export async function reverseAdImport(input: {
  actorUserId: string;
  runId: string;
  reason: string;
  now?: Date;
}): Promise<Result<object>> {
  const reason = input.reason.trim();
  if (reason.length < 5) return { ok: false, error: "Say why the import is being reversed." };
  const flipped = await prisma.marketingImportRun.updateMany({
    where: { id: input.runId, status: "confirmed" },
    data: {
      status: "reversed",
      reversedAt: input.now ?? new Date(),
      reversedById: input.actorUserId,
      reverseReason: reason.slice(0, 500),
    },
  });
  if (flipped.count !== 1) return { ok: false, error: "Only a confirmed import can be reversed." };
  await writeAudit({
    actorUserId: input.actorUserId,
    action: "marketing.ad_import_reversed",
    entityType: "MarketingImportRun",
    entityId: input.runId,
    afterData: { reason: reason.slice(0, 500) },
  });
  return { ok: true };
}
