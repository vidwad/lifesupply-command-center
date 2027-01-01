/**
 * Product Intelligence, phase 1 (product owner, 2026-12-30): which products
 * to focus on and why, per store and period.
 *
 * Reads only. Sales are counted through the shared sale rule (order and
 * payment status, retired orders out, seed rows out), from the order lines
 * of one store over the period, the period before it and the last year, in
 * one bounded query. Costs come from the store's own variant cost when every
 * priced variant has one, else from the latest supplier price sheet for that
 * listing (heavy-item fee included, as the price update adds it), else they
 * are unknown and the page says how much revenue that leaves out.
 *
 * The result is shared per store and period for thirty minutes and served
 * stale while the next load runs (docs/44); it is not warmed at start.
 */
import type { UsdCadRate } from "@/server/services/fx/convert";
import { getLatestUsdCadRate } from "@/server/services/fx/rate-read";
import { Prisma } from "@prisma/client";

import { createKeyedTtlCache } from "@/server/cache/ttl-cache";
import { prisma } from "@/server/db/client";
import {
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
} from "@/server/services/orders/sale-rule";
import {
  getSourceProvenance,
  unknownSourceProvenance,
} from "@/server/services/data-quality/seed-provenance";
import { getTargetMargin } from "@/server/services/sales-intelligence";

import {
  classifyProduct,
  coreThresholdOf,
  DEFAULT_TARGET_MARGIN,
  storeCostOf,
  variantCostsDisagree,
  parsePeriod,
  summarize,
  type IntelligenceSummary,
  type PeriodKey,
  type ProductFacts,
  type ProductRow,
  type SalesFigures,
} from "./classify";
import {
  orderSyncStateOf,
  sourceStatuses,
  storeEconomics,
  type SourceStatus,
  type StoreEconomics,
} from "./economics";

export * from "./classify";
export * from "./economics";
export * from "./metrics";

export const PRODUCT_INTELLIGENCE_TTL_MS = 30 * 60_000;
const DAY_MS = 86_400_000;

export type DataQuality = {
  periodStart: Date;
  periodEnd: Date;
  currency: string;
  /** Sale orders in the period, and how many carry their line items. */
  orders: number;
  ordersWithLines: number;
  /** Lines in the period that resolve to a catalogue product. */
  lines: number;
  linesWithProduct: number;
  lastOrderSyncAt: Date | null;
  /** The same for the period before, which every trend compares with. */
  priorOrders: number;
  priorOrdersWithLines: number;
  targetMargin: number;
  targetMarginFromRule: boolean;
  /** Order-level discounts and partial refunds on sale orders, not allocated to lines. */
  orderDiscounts: number;
  discountedOrders: number;
  partialRefunds: number;
  refundedOrders: number;
  /** Sale lines carrying a cost recorded with the order (historical cost). */
  linesWithOrderCost: number;
};

export type ProductIntelligence = {
  storeId: string;
  storeName: string;
  period: PeriodKey;
  rows: ProductRow[];
  summary: IntelligenceSummary;
  quality: DataQuality;
  /** The metric contract applied to the store (PI-01); unavailable figures say why. */
  economics: StoreEconomics;
  sources: SourceStatus[];
  /** The USD/CAD rate used in the market medians, when any USD price was converted. */
  marketConversion: UsdCadRate | null;
  computedAt: Date;
};

const literalList = (values: readonly string[]) =>
  Prisma.join(values.map((value) => Prisma.sql`${value}`));
const SALE = Prisma.sql`(o.status::text NOT IN (${literalList(NON_SALE_ORDER_STATUSES)}) AND o."paymentStatus"::text NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)}))`;

type SalesRow = {
  productId: string;
  revenue: number;
  units: number;
  priorRevenue: number;
  priorUnits: number;
  yearRevenue: number;
  yearUnits: number;
  customers: number;
  repeatCustomers: number;
  yearCustomers: number;
  lastSoldAt: Date | null;
};

async function readSales(storeId: string, start: Date, priorStart: Date, yearStart: Date) {
  const since = priorStart < yearStart ? priorStart : yearStart;
  return prisma.$queryRaw<SalesRow[]>`
    WITH x AS (
      SELECT i."productId" AS pid, o.id AS oid, o."orderDate" AS d, i."lineSubtotal" AS sub,
             i.quantity AS qty, o."customerId" AS cid
      FROM order_items i
      JOIN orders o ON o.id = i."orderId"
      WHERE o."storeId" = ${storeId}
        AND o."orderDate" >= ${since}
        AND o."deletedAt" IS NULL
        AND ${SALE}
        AND COALESCE(o."sourceSystem", '') <> 'seed'
        AND i."productId" IS NOT NULL
      OFFSET 0
    ),
    -- Customers who bought the product in two or more orders over the year.
    repeat AS (
      SELECT c.pid, count(*) FILTER (WHERE c.orders >= 2)::int AS "repeatCustomers",
             count(*)::int AS "yearCustomers"
      FROM (
        SELECT pid, cid, count(DISTINCT oid) AS orders
        FROM x WHERE d >= ${yearStart} AND cid IS NOT NULL
        GROUP BY pid, cid
      ) c
      GROUP BY c.pid
    )
    SELECT x.pid AS "productId",
      COALESCE(sum(x.sub) FILTER (WHERE x.d >= ${start}), 0)::float8 AS revenue,
      COALESCE(sum(x.qty) FILTER (WHERE x.d >= ${start}), 0)::float8 AS units,
      COALESCE(sum(x.sub) FILTER (WHERE x.d >= ${priorStart} AND x.d < ${start}), 0)::float8 AS "priorRevenue",
      COALESCE(sum(x.qty) FILTER (WHERE x.d >= ${priorStart} AND x.d < ${start}), 0)::float8 AS "priorUnits",
      COALESCE(sum(x.sub) FILTER (WHERE x.d >= ${yearStart}), 0)::float8 AS "yearRevenue",
      COALESCE(sum(x.qty) FILTER (WHERE x.d >= ${yearStart}), 0)::float8 AS "yearUnits",
      count(DISTINCT x.cid) FILTER (WHERE x.d >= ${start})::int AS customers,
      COALESCE(max(r."repeatCustomers"), 0)::int AS "repeatCustomers",
      COALESCE(max(r."yearCustomers"), 0)::int AS "yearCustomers",
      max(x.d) AS "lastSoldAt"
    FROM x LEFT JOIN repeat r ON r.pid = x.pid
    GROUP BY x.pid
  `;
}

type FactsRow = {
  productId: string;
  name: string;
  sku: string | null;
  categoryName: string | null;
  deletedAt: Date | null;
  imageCount: number;
  descriptionLength: number;
  price: number | null;
  pricedVariants: number;
  costedVariants: number;
  minCost: number | null;
  maxCost: number | null;
  sheetCost: number | null;
  sheetRawCost: number | null;
  previousSheetCost: number | null;
  sheetApproved: boolean;
  studioPublished: boolean;
  supplierTag: string | null;
  studioProjectId: string | null;
  studioStatus: string | null;
  marketMedian: number | null;
  marketObservations: number;
  /** How many of those were US-dollar prices converted to CAD (2026-12-31). */
  marketUsdObservations: number;
};

/**
 * The facts for the products sold: four set queries, one after another,
 * each reading its table once (2026-12-30: one query with per-product
 * lookups timed out on production, the supplier sheet table having no
 * index on its product).
 */
async function readFacts(
  storeId: string,
  productIds: readonly string[],
  /** The latest USD/CAD rate (2026-12-31): US-dollar asking prices are converted. */
  rate: UsdCadRate | null,
): Promise<FactsRow[]> {
  if (productIds.length === 0) return [];
  // One array parameter, not one per id: a bind list is capped at 32,767.
  const ids = [...productIds];
  const products = await prisma.$queryRaw<
    {
      productId: string;
      name: string;
      sku: string | null;
      categoryName: string | null;
      deletedAt: Date | null;
      imageCount: number;
      descriptionLength: number;
      supplierTag: string | null;
    }[]
  >`
    SELECT p.id AS "productId", p.name, p.sku, c.name AS "categoryName", p."deletedAt",
           p."imageCount", p."descriptionLength", p."supplierTag"
    FROM products p LEFT JOIN categories c ON c.id = p."categoryId"
    WHERE p.id = ANY(${ids}::text[])
  `;
  const variants = await prisma.$queryRaw<
    {
      productId: string;
      price: number | null;
      maxPrice: number | null;
      pricedVariants: number;
      costedVariants: number;
      minCost: number | null;
      maxCost: number | null;
    }[]
  >`
    SELECT pv."productId",
           min(pv.price) FILTER (WHERE pv.price > 0)::float8 AS price,
           max(pv.price) FILTER (WHERE pv.price > 0)::float8 AS "maxPrice",
           count(*) FILTER (WHERE pv.price > 0)::int AS "pricedVariants",
           count(*) FILTER (WHERE pv.price > 0 AND pv."costPrice" > 0)::int AS "costedVariants",
           min(pv."costPrice") FILTER (WHERE pv.price > 0 AND pv."costPrice" > 0)::float8 AS "minCost",
           max(pv."costPrice") FILTER (WHERE pv.price > 0 AND pv."costPrice" > 0)::float8 AS "maxCost"
    FROM product_variants pv
    WHERE pv."productId" = ANY(${ids}::text[])
    GROUP BY pv."productId"
  `;
  // The store's supplier sheet lines a price was proposed from: not lines
  // the update blocked or excluded, nor new or off-list ones. An approved
  // update is preferred to a draft, then the newest; a product whose lines
  // in that update disagree (a sheet line per variant at different costs)
  // has no single cost and stays unknown.
  const sheets = await prisma.$queryRaw<
    {
      productId: string;
      low: number | null;
      high: number | null;
      raw: number | null;
      previous: number | null;
      approved: boolean;
    }[]
  >`
    WITH per AS (
      SELECT i."productId", u.id AS uid, u.status::text AS status, u."createdAt",
             min(i."costPrice" + COALESCE(i."heavyFee", 0))::float8 AS low,
             max(i."costPrice" + COALESCE(i."heavyFee", 0))::float8 AS high,
             min(i."costPrice")::float8 AS raw,
             min(i."previousCost")::float8 AS previous
      FROM supplier_price_update_items i
      JOIN supplier_price_updates u ON u.id = i."supplierPriceUpdateId"
      WHERE u."storeId" = ${storeId} AND u.status::text <> 'cancelled'
        AND i."productId" IS NOT NULL AND i."costPrice" > 0
        AND i.kind::text = 'price_update'
        AND i.status::text NOT IN ('blocked', 'excluded')
      GROUP BY i."productId", u.id, u.status, u."createdAt"
    )
    SELECT DISTINCT ON ("productId") "productId", low, high, raw, previous,
           (status = 'approved') AS approved
    FROM per
    ORDER BY "productId", (status = 'approved') DESC, "createdAt" DESC, uid
  `;
  // 0 when no rate is on record: then only CAD prices count, as before.
  const usdRate = rate?.rate ?? 0;
  const published = await prisma.$queryRaw<{ productId: string }[]>`
    SELECT DISTINCT l."productId"
    FROM product_studio_publish_logs l
    WHERE l."productId" = ANY(${ids}::text[]) AND l.status = 'succeeded'
      AND COALESCE(l."requestPayload"->>'restore', '') <> 'true'
  `;
  // Market prices from Product Studio research, in CAD (the stores'
  // currency): US-dollar prices converted with the latest Bank of Canada rate
  // (owner decision, 2026-12-31), other currencies left out; new condition
  // only: a used or refurbished asking price is not
  // the market for a new product. Per product, the live project with the
  // most recent research of at least three such prices is used, else its
  // most recently worked-on live project for the Studio link.
  const projects = await prisma.$queryRaw<
    {
      productId: string;
      id: string;
      status: string;
      median: number | null;
      n: number;
      nUsd: number;
    }[]
  >`
    WITH obs AS (
      SELECT o."projectId",
             percentile_cont(0.5) WITHIN GROUP (
               ORDER BY CASE WHEN upper(o.currency) = 'USD' THEN o.price * ${usdRate}::numeric
                             ELSE o.price END
             )::float8 AS median,
             count(*)::int AS n,
             count(*) FILTER (WHERE upper(o.currency) = 'USD')::int AS "nUsd"
      FROM product_studio_price_observations o
      JOIN product_studio_projects p ON p.id = o."projectId"
      WHERE p."productId" = ANY(${ids}::text[]) AND o.price > 0
        AND (upper(o.currency) = 'CAD' OR (${usdRate}::numeric > 0 AND upper(o.currency) = 'USD'))
        AND COALESCE(o.condition, '') !~* '(used|refurb|open.?box|parts|pre.?owned|second)'
      GROUP BY o."projectId"
    )
    SELECT DISTINCT ON (p."productId") p."productId", p.id, p.status::text AS status,
           obs.median, COALESCE(obs.n, 0)::int AS n, COALESCE(obs."nUsd", 0)::int AS "nUsd"
    FROM product_studio_projects p
    LEFT JOIN obs ON obs."projectId" = p.id
    WHERE p."productId" = ANY(${ids}::text[]) AND p.status::text NOT IN ('failed', 'archived')
    ORDER BY p."productId", (COALESCE(obs.n, 0) >= 3) DESC, p."updatedAt" DESC, p.id
  `;
  const projectBy = new Map(projects.map((row) => [row.productId, row]));
  const variantBy = new Map(variants.map((row) => [row.productId, row]));
  const sheetBy = new Map(sheets.map((row) => [row.productId, row]));
  const publishedIds = new Set(published.map((row) => row.productId));
  return products.map((product) => {
    const v = variantBy.get(product.productId);
    const sheet = sheetBy.get(product.productId);
    return {
      ...product,
      price: v?.price ?? null,
      pricedVariants: v?.pricedVariants ?? 0,
      costedVariants: v?.costedVariants ?? 0,
      minCost: v?.minCost ?? null,
      maxCost: v?.maxCost ?? null,
      // One cost only when the lines agree; a spread is no single cost.
      sheetCost: sheet && sheet.low != null && sheet.low === sheet.high ? sheet.low : null,
      sheetRawCost: sheet && sheet.low != null && sheet.low === sheet.high ? sheet.raw : null,
      previousSheetCost: sheet && sheet.low === sheet.high ? sheet.previous : null,
      sheetApproved: Boolean(sheet?.approved),
      studioPublished: publishedIds.has(product.productId),
      studioProjectId: projectBy.get(product.productId)?.id ?? null,
      studioStatus: projectBy.get(product.productId)?.status ?? null,
      // Compared only when every priced variant has the same price: a pack
      // of ten and a single unit are not one price against one market.
      marketMedian:
        v && v.price != null && v.price === v.maxPrice
          ? (projectBy.get(product.productId)?.median ?? null)
          : null,
      marketObservations: projectBy.get(product.productId)?.n ?? 0,
      marketUsdObservations: projectBy.get(product.productId)?.nUsd ?? 0,
    };
  });
}

const num = (value: unknown): number => {
  const parsed = Number(value ?? 0);
  return Number.isFinite(parsed) ? parsed : 0;
};
const numOrNull = (value: unknown): number | null =>
  value == null || !Number.isFinite(Number(value)) ? null : Number(value);
const variantCosts = (fact: FactsRow) => ({
  pricedVariants: num(fact.pricedVariants),
  costedVariants: num(fact.costedVariants),
  minCost: numOrNull(fact.minCost),
  maxCost: numOrNull(fact.maxCost),
});

/**
 * Order-level deductions on sale orders, one row per order: no line join, so
 * nothing multiplies a discount by an order's line count. Discounts are
 * BigCommerce's discount_amount (stored as discountTotal) plus
 * coupon_discount, which the mapper does not store: coupons arrive only
 * there (docs/48 §1, as purchase-reconciliation-query.ts reads them).
 */
async function readDeductions(storeId: string, start: Date, end: Date) {
  const [row] = await prisma.$queryRaw<
    {
      orderDiscounts: number;
      discountedOrders: number;
      partialRefunds: number;
      refundedOrders: number;
    }[]
  >`
    WITH d AS (
      -- A value that is not a plain number is left out rather than failing the load.
      SELECT o."discountTotal" + CASE
               WHEN o.metadata->'bcRaw'->>'coupon_discount' ~ '^-?[0-9]+(\.[0-9]+)?$'
               THEN (o.metadata->'bcRaw'->>'coupon_discount')::numeric
               ELSE 0
             END AS discount,
             o."refundedTotal" AS refunded
      FROM orders o
      WHERE o."storeId" = ${storeId} AND o."orderDate" >= ${start} AND o."orderDate" < ${end}
        AND o."deletedAt" IS NULL AND ${SALE} AND COALESCE(o."sourceSystem", '') <> 'seed'
    )
    SELECT COALESCE(sum(discount), 0)::float8 AS "orderDiscounts",
           count(*) FILTER (WHERE discount > 0)::int AS "discountedOrders",
           COALESCE(sum(refunded), 0)::float8 AS "partialRefunds",
           count(*) FILTER (WHERE refunded > 0)::int AS "refundedOrders"
    FROM d
  `;
  return {
    orderDiscounts: num(row?.orderDiscounts),
    discountedOrders: num(row?.discountedOrders),
    partialRefunds: num(row?.partialRefunds),
    refundedOrders: num(row?.refundedOrders),
  };
}

async function readQuality(storeId: string, start: Date, end: Date) {
  const [counts] = await prisma.$queryRaw<
    {
      orders: number;
      ordersWithLines: number;
      lines: number;
      linesWithProduct: number;
      linesWithOrderCost: number;
    }[]
  >`
    SELECT count(DISTINCT o.id)::int AS orders,
           count(DISTINCT i."orderId")::int AS "ordersWithLines",
           count(i.id)::int AS lines,
           count(i."productId")::int AS "linesWithProduct",
           count(i.id) FILTER (WHERE i."unitCost" > 0)::int AS "linesWithOrderCost"
    FROM orders o
    LEFT JOIN order_items i ON i."orderId" = o.id
    WHERE o."storeId" = ${storeId} AND o."orderDate" >= ${start} AND o."orderDate" < ${end}
      AND o."deletedAt" IS NULL AND ${SALE} AND COALESCE(o."sourceSystem", '') <> 'seed'
  `;
  const lastSync = await prisma.integrationSyncLog.findFirst({
    where: {
      status: "success",
      syncType: { in: ["orders.incremental", "orders.full"] },
      integrationConnection: { storeId },
    },
    orderBy: { startedAt: "desc" },
    select: { completedAt: true, startedAt: true },
  });
  return {
    orders: num(counts?.orders),
    ordersWithLines: num(counts?.ordersWithLines),
    lines: num(counts?.lines),
    linesWithProduct: num(counts?.linesWithProduct),
    linesWithOrderCost: num(counts?.linesWithOrderCost),
    lastOrderSyncAt: lastSync?.completedAt ?? lastSync?.startedAt ?? null,
  };
}

export async function loadProductIntelligence(
  storeId: string,
  periodKey: PeriodKey,
  now = new Date(),
): Promise<ProductIntelligence> {
  const period = parsePeriod(periodKey);
  const end = now;
  const start = new Date(end.getTime() - period.days * DAY_MS);
  const priorStart = new Date(start.getTime() - period.days * DAY_MS);
  const yearStart = new Date(end.getTime() - 365 * DAY_MS);
  const store = await prisma.store.findUnique({
    where: { id: storeId },
    select: { name: true },
  });
  // One heavy read at a time (docs/44): sales, then facts, then quality.
  const sales = await readSales(storeId, start, priorStart, yearStart);
  const usdCadRate = await getLatestUsdCadRate().catch(() => null);
  const facts = await readFacts(
    storeId,
    sales.map((row) => row.productId),
    usdCadRate,
  );
  const quality = {
    ...(await readQuality(storeId, start, end)),
    ...(await readDeductions(storeId, start, end)),
  };
  const prior = await readQuality(storeId, priorStart, start);
  // GA4 rows written before the store's first GA4 sync are seed (seed-markers.ts).
  const provenance = await getSourceProvenance().catch(() => unknownSourceProvenance());
  const firstGa4Sync = provenance.firstGa4SyncByStore.get(storeId);
  const ga4 = firstGa4Sync
    ? await prisma.websiteMetric.findFirst({
        where: { storeId, createdAt: { gte: firstGa4Sync } },
        orderBy: { date: "desc" },
        select: { date: true },
      })
    : null;
  const rule = await getTargetMargin();
  const targetMargin = rule ?? DEFAULT_TARGET_MARGIN;

  const factsById = new Map(facts.map((row) => [row.productId, row]));
  // Retired listings leave the rows, the totals and the core threshold alike.
  const liveSales = sales.filter((row) => {
    const fact = factsById.get(row.productId);
    return fact && !fact.deletedAt;
  });
  const coreThreshold = coreThresholdOf(liveSales.map((row) => num(row.revenue)));
  const rows: ProductRow[] = [];
  for (const sale of liveSales) {
    const fact = factsById.get(sale.productId)!;
    const productFacts: ProductFacts = {
      productId: fact.productId,
      name: fact.name,
      sku: fact.sku,
      categoryName: fact.categoryName,
      removed: false,
      imageCount: num(fact.imageCount),
      descriptionLength: num(fact.descriptionLength),
      price: numOrNull(fact.price),
      // The store's cost only when every priced variant carries one and
      // they agree: an average of a unit's and a case's cost is no cost.
      storeCost: storeCostOf(variantCosts(fact)),
      storeCostsDisagree: variantCostsDisagree(variantCosts(fact)),
      sheetCost: numOrNull(fact.sheetCost),
      sheetRawCost: numOrNull(fact.sheetRawCost),
      previousSheetCost: numOrNull(fact.previousSheetCost),
      sheetApproved: Boolean(fact.sheetApproved),
      studioPublished: Boolean(fact.studioPublished),
      studioProjectId: fact.studioProjectId,
      studioStatus: fact.studioStatus,
      marketMedian: numOrNull(fact.marketMedian),
      marketObservations: num(fact.marketObservations),
      supplierTag: fact.supplierTag,
    };
    const figures: SalesFigures = {
      revenue: num(sale.revenue),
      units: num(sale.units),
      priorRevenue: num(sale.priorRevenue),
      priorUnits: num(sale.priorUnits),
      yearRevenue: num(sale.yearRevenue),
      yearUnits: num(sale.yearUnits),
      customers: num(sale.customers),
      repeatCustomers: num(sale.repeatCustomers),
      yearCustomers: num(sale.yearCustomers),
      lastSoldAt: sale.lastSoldAt ?? null,
    };
    rows.push(
      classifyProduct({ facts: productFacts, sales: figures, coreThreshold, targetMargin }),
    );
  }
  rows.sort(
    (a, b) =>
      b.revenue - a.revenue || b.priorRevenue - a.priorRevenue || a.name.localeCompare(b.name),
  );
  const summary = summarize(rows);
  const economics = storeEconomics({
    grossSales: summary.revenue,
    costedSales: summary.costedRevenue,
    costedCogs: summary.grossProfit == null ? 0 : summary.costedRevenue - summary.grossProfit,
    anyDraftCost: rows.some((row) => row.costFromDraft && row.revenue > 0),
    orderSync: orderSyncStateOf(quality.lastOrderSyncAt, now),
    orderDiscounts: quality.orderDiscounts,
    discountedOrders: quality.discountedOrders,
    partialRefunds: quality.partialRefunds,
    refundedOrders: quality.refundedOrders,
    lines: quality.lines,
    linesWithOrderCost: quality.linesWithOrderCost,
  });
  const sources = sourceStatuses({
    now,
    lastOrderSyncAt: quality.lastOrderSyncAt,
    costCoverage: summary.costCoverage.store + summary.costCoverage.supplier_sheet,
    orderCostLineShare: quality.lines > 0 ? quality.linesWithOrderCost / quality.lines : 0,
    ga4LastDate: ga4?.date ?? null,
  });
  return {
    storeId,
    storeName: store?.name ?? "Store",
    period: period.key,
    rows,
    summary,
    economics,
    sources,
    // The rate, when a market median shown includes a converted USD price.
    marketConversion: facts.some(
      (fact) => fact.marketMedian != null && fact.marketUsdObservations > 0,
    )
      ? usdCadRate
      : null,
    quality: {
      periodStart: start,
      periodEnd: end,
      currency: "CAD",
      ...quality,
      priorOrders: prior.orders,
      priorOrdersWithLines: prior.ordersWithLines,
      targetMargin,
      targetMarginFromRule: rule != null,
    },
    computedAt: now,
  };
}

const cache = createKeyedTtlCache<ProductIntelligence>(PRODUCT_INTELLIGENCE_TTL_MS, {
  maxEntries: 12,
  staleWhileRevalidate: true,
});

// Heavy loads one after another (docs/44 §4.4): a load for another store or
// period waits for the one running.
let loadQueue: Promise<unknown> = Promise.resolve();
function queued<T>(load: () => Promise<T>): Promise<T> {
  const next = loadQueue.then(load, load);
  loadQueue = next.catch(() => undefined);
  return next;
}

/** Shared per store and period for thirty minutes. */
export function getProductIntelligence(
  storeId: string,
  periodKey: PeriodKey,
): Promise<ProductIntelligence> {
  return cache.get(`${storeId}:${periodKey}`, () =>
    queued(() => loadProductIntelligence(storeId, periodKey)),
  );
}

/** The stores Product Intelligence covers: the BigCommerce stores. */
export async function listIntelligenceStores(): Promise<{ id: string; name: string }[]> {
  return prisma.store.findMany({
    where: { platform: "bigcommerce" },
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
}
