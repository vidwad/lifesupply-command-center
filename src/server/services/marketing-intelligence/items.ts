/**
 * Product-item advertising figures (MI-03a, docs/49 §19). Reads only.
 *
 * Shopping and Performance Max campaigns report by product item. Those rows
 * are a breakdown of the campaign figures, kept in their own table and never
 * added to campaign spend. Here they are summed per item for a period (the
 * latest confirmed import per campaign, day and item counts) and each item is
 * matched to a store product, in this order:
 *
 * 1. a confirmed mapping in `ad_item_mappings` for the item on that platform;
 * 2. the item id equals a product's or variant's SKU (ignoring case), retired
 *    products included, so a retired SKU never falls through to rule 3;
 * 3. "product id-variant id" where that variant belongs to that BigCommerce
 *    product (checked).
 *
 * Two or more products under rules 2 and 3 make the item ambiguous. An item id
 * that is only a BigCommerce product id (or a product-variant pair that does
 * not check out) is a suggestion, shown as such and not counted as matched.
 * Anything else is unmatched. Nothing is guessed silently.
 */
import { prisma } from "@/server/db/client";

import { currentFacts, itemDayKey } from "./facts";
import { daysInPeriod } from "./overview";
import { daysCoveredBySpans } from "./reads";
import { approvedTiers, type Tier } from "./tiers";

/** Item rows read at most for one period; beyond it a shorter period is asked for. */
export const MAX_ITEM_ROWS = 100_000;

export type ItemMatch =
  | { kind: "matched"; method: "mapping" | "sku" | "variant_id"; productId: string }
  | { kind: "suggested"; method: "product_id"; productId: string }
  | { kind: "ambiguous"; candidates: number; productIds: string[] }
  /** A person reviewed it and recorded that it is not a store product. */
  | { kind: "dismissed" }
  | { kind: "unmatched" };

export type ItemPerformance = {
  platform: string;
  currency: string;
  itemId: string;
  spend: number;
  impressions: number | null;
  clicks: number | null;
  conversions: number | null;
  conversionValue: number | null;
  /** Item-days held, and those with conversions and their value. */
  days: number;
  daysWithValue: number;
  match: ItemMatch;
  product: {
    id: string;
    name: string;
    sku: string | null;
    tier: Tier | null;
    /** The store no longer lists it. */
    removed: boolean;
  } | null;
};

export type Candidate = {
  productId: string;
  method: "sku" | "variant_id" | "product_id";
  /** False for a product the store no longer lists. */
  live?: boolean;
};

/** Pure: the match for one item from any confirmed mapping and its candidates. */
export function matchItem(
  mapped: string | undefined,
  candidates: readonly Candidate[],
  dismissed = false,
): ItemMatch {
  if (mapped) return { kind: "matched", method: "mapping", productId: mapped };
  if (dismissed) return { kind: "dismissed" };
  const allChecked = candidates.filter((c) => c.method !== "product_id");
  // A live product outranks a retired twin with the same SKU (the duplicate
  // drafts of docs/46 §5.5.3); a retired match alone still counts, and still
  // blocks the product-id rule.
  const live = allChecked.filter((c) => c.live !== false);
  const checked = live.length ? live : allChecked;
  const products = [...new Set(checked.map((c) => c.productId))];
  if (products.length === 1) {
    return {
      kind: "matched",
      method: checked[0]!.method as "sku" | "variant_id",
      productId: products[0]!,
    };
  }
  if (products.length > 1) {
    return { kind: "ambiguous", candidates: products.length, productIds: products };
  }
  const suggested = [
    ...new Set(candidates.filter((c) => c.method === "product_id").map((c) => c.productId)),
  ];
  if (suggested.length === 1) {
    return { kind: "suggested", method: "product_id", productId: suggested[0]! };
  }
  return suggested.length > 1
    ? { kind: "ambiguous", candidates: suggested.length, productIds: suggested }
    : { kind: "unmatched" };
}

/** No query carries more ids than this; longer lists are split. */
const IN_CHUNK = 5000;
function chunks<T>(list: readonly T[]): T[][] {
  const out: T[][] = [];
  for (let i = 0; i < list.length; i += IN_CHUNK) out.push(list.slice(i, i + IN_CHUNK));
  return out;
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));
const add = (a: number | null, b: number | null) => (b == null ? a : (a ?? 0) + b);

export async function storeItemPerformance(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<{
  items: ItemPerformance[];
  tooMany: boolean;
  /** Days of the period inside a confirmed product-item import. */
  daysCovered: number;
  periodDays: number;
  /** False when approved tiers could not be read: every product shows no tier. */
  tiersRead: boolean;
}> {
  const periodDays = daysInPeriod(input.from, input.to);
  const facts = await prisma.adItemDaily.findMany({
    where: {
      adAccount: { storeId: input.storeId },
      date: { gte: new Date(input.from + "T00:00:00Z"), lte: new Date(input.to + "T00:00:00Z") },
      importRun: { status: "confirmed" },
    },
    select: {
      adCampaignId: true,
      date: true,
      itemId: true,
      spend: true,
      impressions: true,
      clicks: true,
      conversions: true,
      conversionValue: true,
      importRun: { select: { id: true, status: true, confirmedAt: true } },
      adAccount: { select: { platform: true, currency: true } },
    },
    take: MAX_ITEM_ROWS + 1,
  });
  if (facts.length > MAX_ITEM_ROWS) {
    return { items: [], tooMany: true, daysCovered: 0, periodDays, tiersRead: false };
  }
  const spans = await prisma.marketingImportRun.findMany({
    where: {
      storeId: input.storeId,
      status: "confirmed",
      grain: "item_daily",
      dateFrom: { lte: new Date(input.to + "T00:00:00Z") },
      dateTo: { gte: new Date(input.from + "T00:00:00Z") },
    },
    select: { id: true, dateFrom: true, dateTo: true, rowsRejected: true },
  });
  // An import that rejected rows covers only the days it holds rows for.
  const heldByRun = new Map<string, Set<number>>();
  for (const f of facts) {
    const held = heldByRun.get(f.importRun.id) ?? new Set<number>();
    held.add(f.date.getTime());
    heldByRun.set(f.importRun.id, held);
  }
  const daysCovered = daysCoveredBySpans(
    spans.map((r) => ({
      from: r.dateFrom,
      to: r.dateTo,
      ...(r.rowsRejected > 0 ? { heldDays: heldByRun.get(r.id) ?? new Set<number>() } : {}),
    })),
    input.from,
    input.to,
  );
  const current = currentFacts(
    facts.map((f) => ({ ...f, run: f.importRun })),
    itemDayKey,
  );

  const byItem = new Map<string, Omit<ItemPerformance, "match" | "product">>();
  for (const f of current) {
    const key = `${f.adAccount.platform}|${f.adAccount.currency}|${f.itemId}`;
    const held = byItem.get(key) ?? {
      platform: f.adAccount.platform,
      currency: f.adAccount.currency,
      itemId: f.itemId,
      spend: 0,
      impressions: null,
      clicks: null,
      conversions: null,
      conversionValue: null,
      days: 0,
      daysWithValue: 0,
    };
    held.spend += Number(f.spend);
    held.impressions = add(held.impressions, f.impressions);
    held.clicks = add(held.clicks, f.clicks);
    held.conversions = add(held.conversions, num(f.conversions));
    held.conversionValue = add(held.conversionValue, num(f.conversionValue));
    held.days += 1;
    if (f.conversions != null && f.conversionValue != null) held.daysWithValue += 1;
    byItem.set(key, held);
  }

  const itemIds = [...new Set([...byItem.values()].map((i) => i.itemId))];
  const { mapped, dismissed, candidates } = await itemCandidates(input.storeId, itemIds);
  const matchKey = (platform: string, itemId: string) => `${platform}|${itemId}`;
  const matches = new Map<string, ItemMatch>();
  for (const item of byItem.values()) {
    const key = matchKey(item.platform, item.itemId);
    matches.set(
      key,
      matchItem(mapped.get(key), candidates.get(item.itemId) ?? [], dismissed.has(key)),
    );
  }
  const productIds = [
    ...new Set(
      [...matches.values()].flatMap((m) =>
        m.kind === "matched" || m.kind === "suggested" ? [m.productId] : [],
      ),
    ),
  ];
  let tiersRead = true;
  const [products, tiers] = await Promise.all([
    productIds.length
      ? prisma.product.findMany({
          where: { id: { in: productIds }, storeId: input.storeId },
          select: { id: true, name: true, sku: true, deletedAt: true },
        })
      : Promise.resolve([]),
    approvedTiers(productIds).catch((error: unknown) => {
      console.warn("marketing-intelligence: tiers could not be read for the Products view", error);
      tiersRead = false;
      return new Map<string, Tier>();
    }),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));

  const items = [...byItem.values()]
    .map((item): ItemPerformance => {
      const match = matches.get(matchKey(item.platform, item.itemId)) ?? {
        kind: "unmatched" as const,
      };
      const product =
        match.kind === "matched" || match.kind === "suggested"
          ? productById.get(match.productId)
          : undefined;
      return {
        ...item,
        spend: Math.round(item.spend * 100) / 100,
        match,
        product: product
          ? {
              id: product.id,
              name: product.name,
              sku: product.sku,
              tier: tiers.get(product.id) ?? null,
              removed: product.deletedAt != null,
            }
          : null,
      };
    })
    .sort((a, b) => b.spend - a.spend);
  return { items, tooMany: false, daysCovered, periodDays, tiersRead };
}

/** Confirmed mappings (by platform and item) and rule candidates (by item). */
async function itemCandidates(
  storeId: string,
  itemIds: readonly string[],
): Promise<{
  mapped: Map<string, string>;
  dismissed: Set<string>;
  candidates: Map<string, Candidate[]>;
}> {
  const mapped = new Map<string, string>();
  const dismissed = new Set<string>();
  const candidates = new Map<string, Candidate[]>();
  if (itemIds.length === 0) return { mapped, dismissed, candidates };
  const push = (itemId: string, c: Candidate) =>
    candidates.set(itemId, [...(candidates.get(itemId) ?? []), c]);
  const today = new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");
  const latest = new Map<string, { productId: string | null }>();

  for (const ids of chunks(itemIds)) {
    const mappings = await prisma.adItemMapping.findMany({
      where: {
        storeId,
        itemId: { in: ids },
        status: { in: ["mapped", "unmapped"] },
        effectiveTo: null,
        effectiveFrom: { lte: today },
      },
      select: { platform: true, itemId: true, productId: true, status: true, reviewedById: true },
      orderBy: { effectiveFrom: "asc" },
    });
    // The latest effective decision for an item on a platform wins (rows
    // come oldest first, so a later one overwrites an earlier one).
    for (const m of mappings) {
      const key = `${m.platform}|${m.itemId}`;
      if (m.status === "mapped" && m.productId) latest.set(key, { productId: m.productId });
      else if (m.status === "unmapped" && m.reviewedById) latest.set(key, { productId: null });
    }
  }

  for (const [key, decision] of latest) {
    // A person recorded "not a store product" when the product id is null.
    if (decision.productId) mapped.set(key, decision.productId);
    else dismissed.add(key);
  }

  // SKUs, retired products included, so a SKU match always blocks the id rule.
  const lower = new Map(itemIds.map((id) => [id.toLowerCase(), id]));
  for (const ids of chunks(itemIds)) {
    const [bySku, variantsBySku] = await Promise.all([
      prisma.product.findMany({
        where: { storeId, sku: { in: ids, mode: "insensitive" } },
        select: { id: true, sku: true, deletedAt: true },
      }),
      prisma.productVariant.findMany({
        where: { product: { storeId }, sku: { in: ids, mode: "insensitive" } },
        select: { productId: true, sku: true, product: { select: { deletedAt: true } } },
      }),
    ]);
    // The database ignores case; this exact lower-case comparison keeps only
    // true matches.
    for (const p of bySku) {
      const id = p.sku ? lower.get(p.sku.toLowerCase()) : undefined;
      if (id) push(id, { productId: p.id, method: "sku", live: p.deletedAt == null });
    }
    for (const v of variantsBySku) {
      const id = lower.get(v.sku.toLowerCase());
      if (id) {
        push(id, { productId: v.productId, method: "sku", live: v.product.deletedAt == null });
      }
    }
  }

  // BigCommerce feeds write "product id-variant id" (checked against the
  // product's own variants) or the product id alone (a suggestion only).
  const parts = new Map<string, { product: string; variant: string | null }>();
  for (const id of itemIds) {
    if (candidates.has(id)) continue;
    const m = id.match(/^(\d+)(?:[-_](\d+))?$/);
    if (m) parts.set(id, { product: m[1]!, variant: m[2] ?? null });
  }
  const sourceIds = [...new Set([...parts.values()].map((p) => p.product))];
  for (const ids of chunks(sourceIds)) {
    const bySource = await prisma.product.findMany({
      where: { storeId, sourceSystem: "bigcommerce", sourceId: { in: ids } },
      select: { id: true, sourceId: true, variants: { select: { sourceId: true } } },
    });
    const productBySource = new Map(bySource.map((p) => [p.sourceId!, p]));
    for (const [itemId, part] of parts) {
      const product = productBySource.get(part.product);
      if (!product) continue;
      const variantChecks =
        part.variant != null && product.variants.some((v) => v.sourceId === part.variant);
      push(itemId, {
        productId: product.id,
        method: variantChecks ? "variant_id" : "product_id",
      });
    }
  }
  return { mapped, dismissed, candidates };
}
