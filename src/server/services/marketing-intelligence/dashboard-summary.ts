/**
 * Marketing Intelligence on the executive dashboard (MI-04f, docs/49 §16).
 * Reads only.
 *
 * Per store, over the trailing 30 days ending yesterday: advertising spend in
 * the store's currency, TACoS on net sales, and how many campaigns the
 * worklist holds. The same for every reader, so it is loaded once and shared
 * for ten minutes (src/server/cache/ttl-cache.ts), stores read one after
 * another so the queries never pile up on the database (docs/44). A store
 * whose figures cannot be read says so; nothing is shown as zero.
 */
import { createTtlCache } from "@/server/cache/ttl-cache";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import { missing, type Figure } from "@/server/services/product-intelligence/metrics";
import { getNetSales } from "@/server/services/sales-intelligence/net-sales";

import { classifyStoreCampaigns } from "./classify-store";
import { ordersHeldThrough } from "./health";
import { daysInPeriod, platformFigures, storeBlended, type StoreSales } from "./overview";
import { resolvePeriod } from "./period";
import { storeAdPerformance } from "./reads";
import { buildWorklist } from "./worklist";

/** The stores' currency: the BigCommerce stores price in CAD (docs/27 §2.9). */
const STORE_CURRENCY = "CAD";
const DAY_MS = 86_400_000;

export type StoreMarketingSummary = {
  storeId: string;
  storeName: string;
  /** False when this store's figures could not be read; then nothing else is known. */
  read: boolean;
  accounts: number;
  spend: Figure;
  tacos: Figure;
  /** Campaigns on the worklist; null when the classifications could not be read. */
  worklist: number | null;
};

export type MarketingSummary = {
  from: string;
  to: string;
  stores: StoreMarketingSummary[];
};

async function storeSummary(
  store: { id: string; name: string },
  now: Date,
  window: { from: string; to: string },
): Promise<StoreMarketingSummary> {
  try {
    const accounts = await storeAdPerformance({
      storeId: store.id,
      from: window.from,
      to: window.to,
    });
    if (accounts.length === 0) {
      const none = missing("No advertising account is recorded");
      return {
        storeId: store.id,
        storeName: store.name,
        read: true,
        accounts: 0,
        spend: none,
        tacos: none,
        worklist: 0,
      };
    }
    const syncedAt = await ordersHeldThrough(store.id);
    const periodEnd = new Date(Date.parse(window.to + "T00:00:00Z") + DAY_MS);
    const net = await getNetSales(
      { from: new Date(window.from + "T00:00:00Z"), to: periodEnd },
      { storeId: store.id, currency: STORE_CURRENCY },
    ).catch(() => null);
    const sales: StoreSales = !syncedAt
      ? { kind: "not_synced" }
      : !net
        ? { kind: "unreadable" }
        : {
            kind: "value",
            amount: net.netSales,
            orderCount: net.orderCount,
            coverage: net.coverage,
            syncedAt,
            periodEnd,
          };
    const days = daysInPeriod(window.from, window.to);
    const blended = storeBlended({
      platforms: accounts.map((a) => platformFigures(a, days)),
      storeCurrency: STORE_CURRENCY,
      sales,
    });
    const { read, byCampaign } = await classifyStoreCampaigns(store.id, now, window, accounts);
    return {
      storeId: store.id,
      storeName: store.name,
      read: true,
      accounts: accounts.length,
      spend: blended.spend,
      tacos: blended.tacos,
      worklist: read ? buildWorklist(accounts, byCampaign).length : null,
    };
  } catch (error) {
    console.warn("marketing-intelligence: dashboard summary read failed", error);
    const unread = missing("Could not be read just now");
    return {
      storeId: store.id,
      storeName: store.name,
      read: false,
      accounts: 0,
      spend: unread,
      tacos: unread,
      worklist: null,
    };
  }
}

/** Pure of caching: the summary for every store, one store at a time. */
export async function loadMarketingSummary(now: Date): Promise<MarketingSummary> {
  const window = resolvePeriod({ period: "30d" }, now);
  const stores = await listIntelligenceStores();
  const out: StoreMarketingSummary[] = [];
  for (const store of stores) out.push(await storeSummary(store, now, window));
  // When nothing could be read, fail the load so the cache keeps nothing and
  // the card is left out, rather than caching "no account" for ten minutes.
  if (out.length > 0 && out.every((store) => !store.read)) {
    throw new Error("No store's marketing figures could be read");
  }
  return { from: window.from, to: window.to, stores: out };
}

const cache = createTtlCache<MarketingSummary>(10 * 60_000, { staleWhileRevalidate: true });

/** The shared, cached summary for the executive dashboard. */
export function getMarketingSummary(): Promise<MarketingSummary> {
  return cache.get(() => loadMarketingSummary(new Date()));
}
