/**
 * Data Health for Marketing Intelligence (MI-01b, docs/49 §4.H). Reads only.
 *
 * One line per source a store's marketing figures depend on: whether it is
 * connected or imported, the days it holds, when it last succeeded, and
 * whether that is stale. A source with nothing is "not connected" or "no
 * data", never a zero.
 */
import { prisma } from "@/server/db/client";

import { PLATFORM_LABEL } from "./overview";

export type HealthState = "current" | "stale" | "no_data" | "not_connected";

export type HealthRow = {
  key: string;
  label: string;
  state: HealthState;
  detail: string;
  lastSuccess: Date | null;
  /**
   * Orders only: when the last successful order sync started. Orders placed
   * after it may not be held, so sales are complete only up to this time.
   */
  heldThrough?: Date | null;
  from: string | null;
  to: string | null;
};

const DAY_MS = 86_400_000;
/** Orders older than this since the last successful sync are stale (as Product Intelligence). */
export const ORDERS_STALE_DAYS = 2;
/** A daily source whose latest day is older than this is stale. */
export const DAILY_STALE_DAYS = 3;

const iso = (d: Date | null | undefined) => (d ? d.toISOString().slice(0, 10) : null);

/** Pure: the state of a daily source from its latest day. */
export function dailyState(
  latest: string | null,
  now: Date,
  staleDays = DAILY_STALE_DAYS,
): HealthState {
  if (!latest) return "no_data";
  const age = now.getTime() - Date.parse(latest + "T00:00:00Z");
  return age > (staleDays + 1) * DAY_MS ? "stale" : "current";
}

/**
 * When the store's last successful order sync started: its sales are held
 * only up to then. One query, for callers that need nothing else here.
 */
export async function ordersHeldThrough(storeId: string): Promise<Date | null> {
  const last = await prisma.integrationSyncLog.findFirst({
    where: {
      status: "success",
      syncType: { in: ["orders.incremental", "orders.full"] },
      integrationConnection: { storeId },
    },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  return last?.startedAt ?? null;
}

export async function storeDataHealth(
  storeId: string,
  now: Date = new Date(),
): Promise<HealthRow[]> {
  const rows: HealthRow[] = [];

  const lastOrderSync = await prisma.integrationSyncLog.findFirst({
    where: {
      status: "success",
      syncType: { in: ["orders.incremental", "orders.full"] },
      integrationConnection: { storeId },
    },
    orderBy: { startedAt: "desc" },
    select: { completedAt: true, startedAt: true },
  });
  const orderAt = lastOrderSync?.completedAt ?? lastOrderSync?.startedAt ?? null;
  rows.push({
    key: "orders",
    label: "Orders and sales (BigCommerce)",
    state: !orderAt
      ? "not_connected"
      : now.getTime() - orderAt.getTime() > ORDERS_STALE_DAYS * DAY_MS
        ? "stale"
        : "current",
    detail: orderAt
      ? "Sales, orders and units for the store, under the shared sale rule"
      : "No successful order sync for this store",
    lastSuccess: orderAt,
    heldThrough: lastOrderSync?.startedAt ?? null,
    from: null,
    to: null,
  });

  const ga4 = await prisma.websiteMetric.aggregate({
    where: { storeId },
    _max: { date: true },
    _min: { date: true },
    _count: { _all: true },
  });
  const ga4Latest = iso(ga4._max.date);
  rows.push({
    key: "ga4",
    label: "Google Analytics 4",
    state: ga4._count._all === 0 ? "not_connected" : dailyState(ga4Latest, now),
    detail:
      ga4._count._all === 0
        ? "No GA4 data for this store"
        : `Store-level days only (no product or campaign detail); ${ga4._count._all} days held`,
    lastSuccess: null,
    from: iso(ga4._min.date),
    to: ga4Latest,
  });

  const accounts = await prisma.adAccount.findMany({
    where: { storeId },
    orderBy: [{ platform: "asc" }, { externalId: "asc" }],
    select: {
      id: true,
      platform: true,
      externalId: true,
      name: true,
      importRuns: {
        where: { status: { in: ["confirmed", "pending"] } },
        select: {
          status: true,
          grain: true,
          dateFrom: true,
          dateTo: true,
          confirmedAt: true,
          rowsRejected: true,
        },
      },
    },
  });
  for (const platform of Object.keys(PLATFORM_LABEL)) {
    const mine = accounts.filter((a) => a.platform === platform);
    if (mine.length === 0) {
      rows.push({
        key: platform,
        label: PLATFORM_LABEL[platform]!,
        state: "not_connected",
        detail: "No account recorded for this store, and no connector yet; exports can be imported",
        lastSuccess: null,
        from: null,
        to: null,
      });
      continue;
    }
    for (const account of mine) {
      // Freshness and the dates held come from the campaign reports only:
      // spend, and everything built on it, is as current as they are.
      // Conversion-only and product-item imports are counted apart.
      const allConfirmed = account.importRuns.filter((r) => r.status === "confirmed");
      const confirmed = allConfirmed.filter((r) => r.grain === "campaign_daily");
      const itemRuns = allConfirmed.filter((r) => r.grain === "item_daily");
      const conversionRuns = allConfirmed.filter((r) => r.grain === "conversion_daily");
      const itemTo =
        itemRuns
          .map((r) => iso(r.dateTo))
          .filter(Boolean)
          .sort()
          .at(-1) ?? null;
      const pending = account.importRuns.length - allConfirmed.length;
      const from =
        confirmed
          .map((r) => iso(r.dateFrom))
          .filter(Boolean)
          .sort()[0] ?? null;
      const to =
        confirmed
          .map((r) => iso(r.dateTo))
          .filter(Boolean)
          .sort()
          .at(-1) ?? null;
      const last =
        confirmed
          .map((r) => r.confirmedAt)
          .filter((d): d is Date => d != null)
          .sort((a, b) => b.getTime() - a.getTime())[0] ?? null;
      const rejected = allConfirmed.reduce((sum, r) => sum + r.rowsRejected, 0);
      rows.push({
        key: `${platform}:${account.id}`,
        label: `${PLATFORM_LABEL[platform]} ${account.name ?? account.externalId}`,
        state: confirmed.length === 0 ? "no_data" : dailyState(to, now),
        detail: [
          "Imported from the platform's exports (no connector yet)",
          confirmed.length
            ? `${confirmed.length} campaign import${confirmed.length === 1 ? "" : "s"} confirmed`
            : "no campaign import confirmed",
          conversionRuns.length
            ? `${conversionRuns.length} conversion import${conversionRuns.length === 1 ? "" : "s"}`
            : null,
          itemRuns.length
            ? `${itemRuns.length} product-item import${itemRuns.length === 1 ? "" : "s"}, through ${itemTo}`
            : null,
          pending ? `${pending} awaiting confirmation` : null,
          rejected ? `${rejected} rows rejected across imports` : null,
        ]
          .filter(Boolean)
          .join("; "),
        lastSuccess: last,
        from,
        to,
      });
    }
  }

  rows.push(
    {
      key: "search_console",
      label: "Google Search Console",
      state: "not_connected",
      detail: "Not connected (docs/49, MI-03)",
      lastSuccess: null,
      from: null,
      to: null,
    },
    {
      key: "merchant_center",
      label: "Google Merchant Center",
      state: "not_connected",
      detail: "Not connected (docs/49, MI-03)",
      lastSuccess: null,
      from: null,
      to: null,
    },
  );
  return rows;
}
