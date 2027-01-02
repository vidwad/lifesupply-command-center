/**
 * Product-item advertising figures (MI-03a, docs/49 §19). Reads only.
 *
 * Shopping and Performance Max campaigns report by product item. Those rows
 * are a breakdown of the campaign figures, kept in their own table and never
 * added to campaign spend. Here they are summed per item for a period (the
 * latest confirmed import per campaign, day and item counts) and each item is
 * matched to a store product by a fixed rule, or left unmatched, never
 * guessed:
 *
 * - a confirmed mapping in `ad_item_mappings` wins;
 * - else the item id equals one product's or variant's SKU (ignoring case);
 * - else it is the store's product id, or "product id-variant id", as a
 *   BigCommerce feed writes them;
 * - two or more candidates make it ambiguous, shown as such.
 */
import { prisma } from "@/server/db/client";

import { currentFacts, itemDayKey } from "./facts";
import { approvedTiers, type Tier } from "./tiers";

/** Item rows read at most for one period; beyond it a shorter period is asked for. */
export const MAX_ITEM_ROWS = 100_000;

export type ItemMatch =
  | { kind: "matched"; method: "mapping" | "sku" | "product_id" | "variant_id"; productId: string }
  | { kind: "ambiguous"; candidates: number }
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
  product: { id: string; name: string; sku: string | null; tier: Tier | null } | null;
};

type Candidate = { productId: string; method: "sku" | "product_id" | "variant_id" };

/** Pure: the match for one item from its candidates and any confirmed mapping. */
export function matchItem(
  itemId: string,
  mapped: ReadonlyMap<string, string>,
  candidates: readonly Candidate[],
): ItemMatch {
  const viaMapping = mapped.get(itemId);
  if (viaMapping) return { kind: "matched", method: "mapping", productId: viaMapping };
  const products = [...new Set(candidates.map((c) => c.productId))];
  if (products.length === 1) {
    return { kind: "matched", method: candidates[0]!.method, productId: products[0]! };
  }
  return products.length > 1
    ? { kind: "ambiguous", candidates: products.length }
    : { kind: "unmatched" };
}

const num = (v: unknown): number | null => (v == null ? null : Number(v));
const add = (a: number | null, b: number | null) => (b == null ? a : (a ?? 0) + b);

export async function storeItemPerformance(input: {
  storeId: string;
  from: string;
  to: string;
}): Promise<{ items: ItemPerformance[]; tooMany: boolean }> {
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
  if (facts.length > MAX_ITEM_ROWS) return { items: [], tooMany: true };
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
  const { mapped, candidates } = await itemCandidates(input.storeId, itemIds);
  const matches = new Map(
    itemIds.map((id) => [id, matchItem(id, mapped, candidates.get(id) ?? [])]),
  );
  const productIds = [
    ...new Set([...matches.values()].flatMap((m) => (m.kind === "matched" ? [m.productId] : []))),
  ];
  const [products, tiers] = await Promise.all([
    productIds.length
      ? prisma.product.findMany({
          where: { id: { in: productIds } },
          select: { id: true, name: true, sku: true },
        })
      : Promise.resolve([]),
    approvedTiers(productIds).catch(() => new Map<string, Tier>()),
  ]);
  const productById = new Map(products.map((p) => [p.id, p]));

  const items = [...byItem.values()]
    .map((item) => {
      const match = matches.get(item.itemId) ?? { kind: "unmatched" as const };
      const product = match.kind === "matched" ? productById.get(match.productId) : undefined;
      return {
        ...item,
        spend: Math.round(item.spend * 100) / 100,
        match,
        product: product ? { ...product, tier: tiers.get(product.id) ?? null } : null,
      };
    })
    .sort((a, b) => b.spend - a.spend);
  return { items, tooMany: false };
}

/** Confirmed mappings and rule candidates for the store's advertised items. */
async function itemCandidates(
  storeId: string,
  itemIds: readonly string[],
): Promise<{ mapped: Map<string, string>; candidates: Map<string, Candidate[]> }> {
  const mapped = new Map<string, string>();
  const candidates = new Map<string, Candidate[]>();
  if (itemIds.length === 0) return { mapped, candidates };
  const push = (itemId: string, c: Candidate) =>
    candidates.set(itemId, [...(candidates.get(itemId) ?? []), c]);

  const mappings = await prisma.adItemMapping.findMany({
    where: { storeId, itemId: { in: [...itemIds] }, status: "mapped", effectiveTo: null },
    select: { itemId: true, productId: true },
  });
  for (const m of mappings) if (m.productId) mapped.set(m.itemId, m.productId);

  const lower = new Map(itemIds.map((id) => [id.toLowerCase(), id]));
  const [bySku, variantsBySku] = await Promise.all([
    prisma.product.findMany({
      where: { storeId, deletedAt: null, sku: { in: [...itemIds], mode: "insensitive" } },
      select: { id: true, sku: true },
    }),
    prisma.productVariant.findMany({
      where: {
        product: { storeId, deletedAt: null },
        sku: { in: [...itemIds], mode: "insensitive" },
      },
      select: { productId: true, sku: true },
    }),
  ]);
  for (const p of bySku) {
    const id = p.sku ? lower.get(p.sku.toLowerCase()) : undefined;
    if (id) push(id, { productId: p.id, method: "sku" });
  }
  for (const v of variantsBySku) {
    const id = lower.get(v.sku.toLowerCase());
    if (id) push(id, { productId: v.productId, method: "sku" });
  }

  // BigCommerce feeds write the product id, or "product id-variant id".
  const productIdOf = new Map<string, string>();
  const variantIdOf = new Map<string, string>();
  for (const id of itemIds) {
    const m = id.match(/^(\d+)(?:[-_](\d+))?$/);
    if (!m) continue;
    productIdOf.set(id, m[1]!);
    if (m[2]) variantIdOf.set(id, m[2]);
  }
  const sourceIds = [...new Set(productIdOf.values())];
  if (sourceIds.length) {
    const bySource = await prisma.product.findMany({
      where: { storeId, deletedAt: null, sourceSystem: "bigcommerce", sourceId: { in: sourceIds } },
      select: { id: true, sourceId: true },
    });
    const productBySource = new Map(bySource.map((p) => [p.sourceId!, p.id]));
    for (const [itemId, sourceId] of productIdOf) {
      const productId = productBySource.get(sourceId);
      // Only when no SKU matched: a SKU is the stronger evidence.
      if (productId && !candidates.has(itemId)) {
        push(itemId, { productId, method: variantIdOf.has(itemId) ? "variant_id" : "product_id" });
      }
    }
  }
  return { mapped, candidates };
}
