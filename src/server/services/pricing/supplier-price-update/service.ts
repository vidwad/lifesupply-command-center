/**
 * Supplier price update: drafts, review decisions and approval.
 *
 * A supplier's sheet of cost prices becomes one draft per store: every sheet
 * line matched to that store's catalogue by SKU, with the regular price it
 * would get at cost times the store's multiplier. An operator reviews the
 * lines that need a person, leaves out what should not change, and approves.
 *
 * READ AND INTERNAL WRITES ONLY. This module creates and updates
 * SupplierPriceUpdate rows and writes audit entries. It contacts no store and
 * no supplier, imports no
 * BigCommerce client, and names neither write-back flag: approving a
 * draft here records a decision and changes no price anywhere. Sending
 * approved prices to a store is a later stage behind its own switch.
 *
 * Every mutation re-checks pricing.intelligence, so a direct call fails
 * closed, and writes an audit entry.
 */
import { mayChangeWorkOf } from "@/server/services/super-admin";
import type { Prisma } from "@prisma/client";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { looseSkuKey, storeSkuForms } from "@/lib/sku-match";
import { prisma } from "@/server/db/client";
import { requireFeature } from "@/server/services/feature-flags";
import { SALE_ORDER_WHERE } from "@/server/services/orders/sale-rule";

import { PricingValidationError } from "../validation";
import {
  knownMarkersForSupplier,
  listingsMissingFromSheet,
  DraftDetailsLimitError,
  insertChunks,
  newDetailsBudget,
  proposeItems,
  storedSheetDetails,
  summariseProposal,
  tagMatchesMarkers,
  type CatalogueMatch,
  type ItemKind,
  type ItemStatus,
  type MatchedRow,
  type ProposalSummary,
  type ProposedItem,
  type RoundingMode,
} from "./cost-plus";
import type { SheetReadResult, SheetRow } from "./price-sheet";

const num = (value: unknown): number | null => {
  if (value == null) return null;
  const parsed = Number(value);
  return Number.isFinite(parsed) ? parsed : null;
};

const skuKey = (sku: string | null | undefined): string => (sku ?? "").trim().toLowerCase();

/**
 * The most lines one upload may store, across all its stores. A real
 * catalogue of 15,500 lines for two stores is about 31,000, stored locally in
 * under ten seconds; the production database has a tenth of a CPU and this
 * has not been timed there, so the ceiling is set near the known case rather
 * than at what the sheet limits would allow. Past it, the operator is asked
 * to upload one store at a time.
 */
export const MAX_DRAFT_LINES = 50_000;
export const ITEMS_PAGE_SIZE = 100;

/**
 * A Super Admin's price update is cancelled, approved or decided on only by a
 * Super Admin (owner decision, 2026-12-31): whoever created or approved it.
 */
async function assertMayChangeUpdate(
  actorPermissions: readonly string[],
  updateId: string,
): Promise<void> {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: updateId },
    select: { createdById: true, approvedById: true },
  });
  if (!update) return; // The caller reports a missing update in its own words.
  if (!(await mayChangeWorkOf(actorPermissions, [update.createdById, update.approvedById]))) {
    throw new PricingValidationError(
      "A Super Admin created or approved this price update, so only a Super Admin can change it.",
    );
  }
}

/**
 * Every live listing in the store, keyed by SKU, and as a list.
 *
 * Read whole rather than by `sku IN (...)`: the match ignores case and
 * surrounding space, which an index on the raw column cannot serve, and a
 * store's catalogue is a few tens of thousands of narrow rows read once per
 * upload. Products the store no longer lists are left out, so a retired
 * listing can never be proposed a price or raised for archiving.
 */
export async function loadStoreCatalogue(storeId: string): Promise<{
  bySku: Map<string, CatalogueMatch[]>;
  byLooseSku: Map<string, CatalogueMatch[]>;
  listings: CatalogueMatch[];
}> {
  const variants = await prisma.productVariant.findMany({
    where: { product: { storeId, deletedAt: null } },
    select: {
      id: true,
      productId: true,
      sku: true,
      price: true,
      salePrice: true,
      stockLevel: true,
      product: { select: { name: true, supplierTag: true, imageCount: true } },
    },
  });
  const bySku = new Map<string, CatalogueMatch[]>();
  const byLooseSku = new Map<string, CatalogueMatch[]>();
  const listings: CatalogueMatch[] = [];
  for (const variant of variants) {
    const key = skuKey(variant.sku);
    if (!key) continue;
    const match: CatalogueMatch = {
      productId: variant.productId,
      productVariantId: variant.id,
      sku: variant.sku,
      productName: variant.product.name,
      regularPrice: num(variant.price),
      salePrice: num(variant.salePrice),
      supplierTag: variant.product.supplierTag,
      imageCount: variant.product.imageCount,
      stockLevel: variant.stockLevel,
    };
    listings.push(match);
    const existing = bySku.get(key);
    if (existing) existing.push(match);
    else bySku.set(key, [match]);
    const loose = looseSkuKey(variant.sku);
    if (loose) {
      const similar = byLooseSku.get(loose);
      if (similar) similar.push(match);
      else byLooseSku.set(loose, [match]);
    }
  }
  return { bySku, byLooseSku, listings };
}

/**
 * The unit cost this supplier's last approved list recorded for each SKU in
 * the store, so a cost that has moved sharply since can be held for a person.
 * Read from this feature's own approved updates: there is no other record of
 * what a supplier charged last time.
 */
export async function loadPreviousCosts(args: {
  storeId: string;
  supplierId: string | null;
}): Promise<Map<string, number>> {
  const costs = new Map<string, number>();
  if (!args.supplierId) return costs;
  const last = await prisma.supplierPriceUpdate.findFirst({
    where: { storeId: args.storeId, supplierId: args.supplierId, status: "approved" },
    orderBy: { approvedAt: "desc" },
    select: { id: true },
  });
  if (!last) return costs;
  const lines = await prisma.supplierPriceUpdateItem.findMany({
    where: { supplierPriceUpdateId: last.id, kind: "price_update", costPrice: { not: null } },
    select: { sku: true, costPrice: true },
  });
  for (const line of lines) {
    const cost = num(line.costPrice);
    if (cost != null && cost > 0) costs.set(skuKey(line.sku), cost);
  }
  return costs;
}

const DAY_MS = 24 * 60 * 60 * 1000;
const SOLD_LOOKBACK_DAYS = 90;
const VARIANT_CHUNK = 2000;

/**
 * Units sold in the last ninety days for the given listings, counted through
 * the sale rule like every other order figure: a cancelled or refunded order
 * is not a sale, and neither is one the store no longer has.
 */
export async function loadUnitsSold(args: {
  storeId: string;
  variantIds: readonly string[];
  now?: Date;
}): Promise<Map<string, number>> {
  const sold = new Map<string, number>();
  const since = new Date((args.now ?? new Date()).getTime() - SOLD_LOOKBACK_DAYS * DAY_MS);
  for (let start = 0; start < args.variantIds.length; start += VARIANT_CHUNK) {
    const rows = await prisma.orderItem.groupBy({
      by: ["productVariantId"],
      where: {
        productVariantId: { in: args.variantIds.slice(start, start + VARIANT_CHUNK) },
        order: { ...SALE_ORDER_WHERE, storeId: args.storeId, orderDate: { gte: since } },
      },
      _sum: { quantity: true },
    });
    for (const row of rows) {
      if (row.productVariantId) sold.set(row.productVariantId, row._sum.quantity ?? 0);
    }
  }
  return sold;
}

/**
 * The store's listings for a sheet SKU: those under the very SKU, and only
 * when there are none, those under another way of writing it
 * (`src/lib/sku-match.ts`). Two listings found that way are an ambiguous
 * match like any other, and block the line.
 */
function listingsFor(
  sku: string | null | undefined,
  catalogue: ReadonlyMap<string, readonly CatalogueMatch[]>,
  looseCatalogue: ReadonlyMap<string, readonly CatalogueMatch[]>,
): { matches: readonly CatalogueMatch[]; similarSku: boolean } {
  const exact = catalogue.get(skuKey(sku));
  if (exact && exact.length > 0) return { matches: exact, similarSku: false };
  const found = new Map<string, CatalogueMatch>();
  for (const form of storeSkuForms(sku)) {
    for (const match of looseCatalogue.get(form) ?? []) found.set(match.productVariantId, match);
  }
  return { matches: [...found.values()], similarSku: found.size > 0 };
}

export function matchRows(
  rows: readonly SheetRow[],
  catalogue: ReadonlyMap<string, readonly CatalogueMatch[]>,
  previousCosts: ReadonlyMap<string, number> = new Map(),
  looseCatalogue: ReadonlyMap<string, readonly CatalogueMatch[]> = new Map(),
): MatchedRow[] {
  return rows.map((row) => ({
    line: row.line,
    sku: row.sku,
    productName: row.productName,
    cost: row.cost,
    heavyFee: row.heavyFee,
    heavyFeeText: row.heavyFeeText,
    manufacturer: row.manufacturer,
    category: row.category,
    upc: row.upc,
    details: row.details,
    ...listingsFor(row.sku, catalogue, looseCatalogue),
    previousCost: previousCosts.get(skuKey(row.sku)) ?? null,
  }));
}

export type StoreTarget = { storeId: string; multiplier: number };

export type BuildArgs = {
  actorUserId: string;
  fileName: string;
  sheet: SheetReadResult;
  supplierId: string | null;
  targets: readonly StoreTarget[];
  rounding: RoundingMode;
  reviewThresholdPct: number;
  /** The sheet is the supplier's whole catalogue. */
  fullCatalogue?: boolean;
  /** Markers that say a listing is this supplier's; required with fullCatalogue. */
  supplierMarkers?: readonly string[];
};

export type BuiltUpdate = { id: string; storeId: string; summary: ProposalSummary };

function itemRow(
  updateId: string,
  item: ProposedItem,
): Prisma.SupplierPriceUpdateItemCreateManyInput {
  return {
    supplierPriceUpdateId: updateId,
    kind: item.kind,
    uploadRow: item.line,
    sku: item.sku,
    matchedSku: item.matchedSku,
    productId: item.productId,
    productVariantId: item.productVariantId,
    productName: item.productName,
    costPrice: item.cost,
    heavyFee: item.heavyFee,
    previousCost: item.previousCost,
    manufacturer: item.manufacturer,
    category: item.category,
    upc: item.upc,
    // Only a product the store does not have keeps the rest of its sheet line.
    ...(storedSheetDetails(item) ? { sheetDetails: storedSheetDetails(item)! } : {}),
    supplierTag: item.supplierTag,
    stockLevel: item.stockLevel,
    unitsSold90d: item.unitsSold90d,
    needsImages: item.needsImages,
    currentRegularPrice: item.currentRegularPrice,
    currentSalePrice: item.currentSalePrice,
    proposedPrice: item.proposedPrice,
    changePct: item.changePct,
    status: item.status,
    reason: item.reason,
  };
}

/** Creates one draft per store from one sheet. Nothing leaves the database. */
export async function buildSupplierPriceUpdates(args: BuildArgs): Promise<BuiltUpdate[]> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  if (args.targets.length === 0) {
    throw new PricingValidationError("Give a multiplier for at least one store.");
  }
  const fullCatalogue = args.fullCatalogue === true;
  let markers = [...(args.supplierMarkers ?? [])];
  const storeIds = args.targets.map((target) => target.storeId);
  if (new Set(storeIds).size !== storeIds.length) {
    throw new PricingValidationError("Each store can appear once per upload.");
  }
  const stores = await prisma.store.findMany({
    where: { id: { in: storeIds }, platform: "bigcommerce" },
    select: { id: true, name: true },
  });
  if (stores.length !== storeIds.length) {
    throw new PricingValidationError("One of the chosen stores is not a BigCommerce store.");
  }
  if (args.supplierId) {
    const supplier = await prisma.supplier.findFirst({
      where: { id: args.supplierId, deletedAt: null },
      select: { id: true, code: true },
    });
    if (!supplier) throw new PricingValidationError("The chosen supplier no longer exists.");
    // No marker typed: use the ones the owner has given for this supplier.
    // In a prices-only upload too: a listing the store marks for someone
    // else is held for a person whenever there is a marker to judge it by.
    if (markers.length === 0) markers = knownMarkersForSupplier(supplier.code);
  }
  if (fullCatalogue && markers.length === 0) {
    throw new PricingValidationError(
      "For a full catalogue, give the supplier marker that identifies this supplier's listings, for example BBM, or choose a supplier whose markers are known.",
    );
  }

  // Every store's proposal is worked out before anything is stored, and all
  // the drafts go in under one transaction: a failure on the second store
  // must not leave the first one's draft behind for a retry to duplicate.
  const proposals: {
    target: StoreTarget;
    items: ProposedItem[];
    summary: ProposalSummary;
    markedListings: number;
    taggedListings: number;
    listings: number;
  }[] = [];
  const sheetSkus = new Set(args.sheet.rows.map((row) => skuKey(row.sku)).filter(Boolean));
  // A listing the sheet names under another way of writing its SKU is on
  // the list: it is never raised as one the supplier dropped.
  const sheetSkuForms = new Set(args.sheet.rows.flatMap((row) => storeSkuForms(row.sku)));
  const detailsBudget = newDetailsBudget();
  for (const target of args.targets) {
    const catalogue = await loadStoreCatalogue(target.storeId);
    const previousCosts = await loadPreviousCosts({
      storeId: target.storeId,
      supplierId: args.supplierId,
    });
    let items: ProposedItem[];
    try {
      items = proposeItems(
        matchRows(args.sheet.rows, catalogue.bySku, previousCosts, catalogue.byLooseSku),
        {
          multiplier: target.multiplier,
          rounding: args.rounding,
          reviewThresholdPct: args.reviewThresholdPct,
          fullCatalogue,
          supplierMarkers: markers,
          // One count for the whole upload: refused the moment it is passed,
          // before the rest of the sheet's details are built.
          detailsBudget,
        },
      );
    } catch (error) {
      if (error instanceof DraftDetailsLimitError) throw new PricingValidationError(error.message);
      throw error;
    }

    let markedListings = 0;
    if (fullCatalogue) {
      const marked = catalogue.listings.filter((listing) =>
        tagMatchesMarkers(listing.supplierTag, markers),
      );
      markedListings = marked.length;
      const absent = marked.filter(
        (listing) =>
          !sheetSkus.has(skuKey(listing.sku)) && !sheetSkuForms.has(looseSkuKey(listing.sku)),
      );
      const sold = await loadUnitsSold({
        storeId: target.storeId,
        variantIds: absent.map((listing) => listing.productVariantId),
      });
      items.push(
        ...listingsMissingFromSheet(
          absent.map((listing) => ({
            ...listing,
            unitsSold90d: sold.get(listing.productVariantId) ?? 0,
          })),
          sheetSkus,
          markers,
        ),
      );
    }
    proposals.push({
      target,
      items,
      summary: summariseProposal(items),
      markedListings,
      // How many listings carry any supplier marker at all: none means the
      // product sync has not filled the field yet, and the check saw nothing.
      taggedListings: catalogue.listings.filter((listing) => (listing.supplierTag ?? "").trim())
        .length,
      listings: catalogue.listings.length,
    });
  }

  const totalLines = proposals.reduce((sum, proposal) => sum + proposal.items.length, 0);
  if (totalLines > MAX_DRAFT_LINES) {
    throw new PricingValidationError(
      `This upload would store ${totalLines.toLocaleString("en-CA")} lines; the limit is ${MAX_DRAFT_LINES.toLocaleString("en-CA")} at a time. Upload the sheet for one store at a time.`,
    );
  }

  const built = await prisma.$transaction(
    async (tx) => {
      const created: BuiltUpdate[] = [];
      for (const proposal of proposals) {
        const { target, items, summary } = proposal;
        const update = await tx.supplierPriceUpdate.create({
          data: {
            storeId: target.storeId,
            supplierId: args.supplierId,
            fileName: args.fileName,
            multiplier: target.multiplier,
            rounding: args.rounding,
            reviewThresholdPct: args.reviewThresholdPct,
            fullCatalogue,
            supplierMarkers: markers.length ? markers.join(", ") : null,
            status: "draft",
            createdById: args.actorUserId,
            metadata: {
              headerLine: args.sheet.headerLine,
              columns: args.sheet.columns,
              sheetRows: args.sheet.rows.length,
              builtSummary: summary,
              storeListings: proposal.listings,
              listingsWithAnyMarker: proposal.taggedListings,
              listingsMarkedForSupplier: proposal.markedListings,
            },
          },
        });
        for (const chunk of insertChunks(items)) {
          await tx.supplierPriceUpdateItem.createMany({
            data: chunk.map((item) => itemRow(update.id, item)),
          });
        }
        created.push({ id: update.id, storeId: target.storeId, summary });
      }
      return created;
    },
    { maxWait: 10_000, timeout: 180_000 },
  );

  for (const update of built) {
    const target = args.targets.find((candidate) => candidate.storeId === update.storeId);
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_update_created",
      entityType: "SupplierPriceUpdate",
      entityId: update.id,
      afterData: {
        storeId: update.storeId,
        supplierId: args.supplierId,
        fileName: args.fileName,
        multiplier: target?.multiplier ?? null,
        rounding: args.rounding,
        reviewThresholdPct: args.reviewThresholdPct,
        fullCatalogue,
        supplierMarkers: markers.length ? markers : null,
        columns: args.sheet.columns,
        ...update.summary,
      },
    });
  }
  return built;
}

export async function listSupplierPriceUpdates() {
  return prisma.supplierPriceUpdate.findMany({
    orderBy: { createdAt: "desc" },
    take: 100,
    include: {
      store: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true, code: true } },
      createdBy: { select: { id: true, name: true, email: true } },
      _count: { select: { items: true } },
    },
  });
}

export type StatusCounts = Record<ItemStatus, number>;

const emptyCounts = (): StatusCounts => ({
  ready: 0,
  needs_review: 0,
  unchanged: 0,
  blocked: 0,
  excluded: 0,
});

export async function getSupplierPriceUpdate(id: string) {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id },
    include: {
      store: { select: { id: true, name: true } },
      supplier: { select: { id: true, name: true, code: true } },
      createdBy: { select: { id: true, name: true, email: true } },
      approvedBy: { select: { id: true, name: true, email: true } },
    },
  });
  if (!update) return null;

  // One grouped read, not several side by side: the production database has a
  // tenth of a CPU and concurrent queries only slow each other (docs/44).
  const grouped = await prisma.supplierPriceUpdateItem.groupBy({
    by: ["kind", "status", "reason"],
    where: { supplierPriceUpdateId: id },
    _count: { _all: true },
  });
  const byKind: Record<ItemKind, StatusCounts> = {
    price_update: emptyCounts(),
    new_product: emptyCounts(),
    not_on_list: emptyCounts(),
  };
  for (const row of grouped) byKind[row.kind][row.status] += row._count._all;
  const reasons = grouped
    .filter((row) => row.reason != null)
    .filter((row) => row.status === "blocked" || row.status === "needs_review")
    .map((row) => ({
      kind: row.kind,
      status: row.status,
      reason: row.reason ?? "",
      count: row._count._all,
    }))
    .sort((a, b) => b.count - a.count);
  const kindTotals: Record<ItemKind, number> = {
    price_update: 0,
    new_product: 0,
    not_on_list: 0,
  };
  for (const kind of Object.keys(byKind) as ItemKind[]) {
    kindTotals[kind] = Object.values(byKind[kind]).reduce((sum, value) => sum + value, 0);
  }
  const needsImages = await prisma.supplierPriceUpdateItem.count({
    where: { supplierPriceUpdateId: id, needsImages: true },
  });
  const ready = byKind.price_update.ready + byKind.new_product.ready + byKind.not_on_list.ready;
  return { update, byKind, kindTotals, reasons, needsImages, ready };
}

export const ITEM_STATUSES: readonly ItemStatus[] = [
  "ready",
  "needs_review",
  "unchanged",
  "blocked",
  "excluded",
];

export async function listSupplierPriceUpdateItems(args: {
  updateId: string;
  kind: ItemKind;
  status: ItemStatus | null;
  reason: string | null;
  needsImages?: boolean;
  page: number;
}) {
  const where: Prisma.SupplierPriceUpdateItemWhereInput = {
    supplierPriceUpdateId: args.updateId,
    kind: args.kind,
    ...(args.status ? { status: args.status } : {}),
    ...(args.reason ? { reason: args.reason } : {}),
    ...(args.needsImages ? { needsImages: true } : {}),
  };
  const page = Number.isInteger(args.page) && args.page > 0 ? args.page : 1;
  // A listing the sheet does not have has no sheet row, so those sort by SKU.
  const orderBy: Prisma.SupplierPriceUpdateItemOrderByWithRelationInput[] =
    args.kind === "not_on_list"
      ? [{ sku: "asc" }, { id: "asc" }]
      : [{ uploadRow: "asc" }, { id: "asc" }];
  const items = await prisma.supplierPriceUpdateItem.findMany({
    where,
    orderBy,
    skip: (page - 1) * ITEMS_PAGE_SIZE,
    take: ITEMS_PAGE_SIZE,
  });
  const matching = await prisma.supplierPriceUpdateItem.count({ where });
  return { items, matching, page, pages: Math.max(1, Math.ceil(matching / ITEMS_PAGE_SIZE)) };
}

/** Lines the export reads at a time. */
export const EXPORT_PAGE_SIZE = 2_000;

/**
 * One page of an update's lines for the export, after the line given. The
 * export never holds a whole draft: fifty thousand lines read at once took
 * the web process past its memory (measured in review), with or without the
 * new products' details.
 */
export async function exportSupplierPriceUpdateItemsPage(
  updateId: string,
  after: { uploadRow: number; id: string } | null,
) {
  return prisma.supplierPriceUpdateItem.findMany({
    where: {
      supplierPriceUpdateId: updateId,
      ...(after
        ? {
            OR: [
              { uploadRow: { gt: after.uploadRow } },
              { uploadRow: after.uploadRow, id: { gt: after.id } },
            ],
          }
        : {}),
    },
    orderBy: [{ uploadRow: "asc" }, { id: "asc" }],
    take: EXPORT_PAGE_SIZE,
  });
}

/** How many lines an update holds, for the export's audit entry. */
export async function countSupplierPriceUpdateItems(updateId: string): Promise<number> {
  return prisma.supplierPriceUpdateItem.count({ where: { supplierPriceUpdateId: updateId } });
}

export type ItemDecision = "include" | "exclude" | "restore";

/** One page of ticked lines is a hundred; this bounds a hand-built request. */
const MAX_DECISION_IDS = 500;

/** Which statuses a decision may be taken from, and where it leads. */
const DECISION_FROM: Record<ItemDecision, readonly ItemStatus[]> = {
  include: ["needs_review"],
  exclude: ["ready", "needs_review"],
  restore: ["excluded"],
};

/**
 * Takes the update's row lock inside a transaction and confirms it is still a
 * draft. Written as a guarded update, which locks the row until the
 * transaction ends: an approval, a cancellation and a line decision on the
 * same update then run one after another, never interleaved, so a line can
 * never change under an approval that has already been recorded.
 */
async function lockDraft(tx: Prisma.TransactionClient, updateId: string): Promise<void> {
  const locked = await tx.supplierPriceUpdate.updateMany({
    where: { id: updateId, status: "draft" },
    data: { updatedAt: new Date() },
  });
  if (locked.count === 1) return;
  const update = await tx.supplierPriceUpdate.findUnique({
    where: { id: updateId },
    select: { status: true },
  });
  if (!update) throw new PricingValidationError("That price update no longer exists.");
  throw new PricingValidationError(
    `This price update is ${update.status}; its lines can only be changed while it is a draft.`,
  );
}

/**
 * Applies one decision to chosen lines, or to every line waiting under one
 * reason. Lines not in a status the decision applies to are left alone, and
 * the count returned is of lines actually changed.
 *
 * Including a line keeps its reason, so the record still says why it waited
 * and who let it through. Restoring an excluded line sends it back to wait
 * when it carries a reason, and to ready when it does not.
 */
export async function decideSupplierPriceUpdateItems(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  updateId: string;
  decision: ItemDecision;
  itemIds?: readonly string[];
  reason?: string | null;
  /** Narrows a by-reason decision to one kind of line. */
  kind?: ItemKind | null;
}): Promise<number> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  await assertMayChangeUpdate(args.actorPermissions, args.updateId);
  const ids = [...new Set(args.itemIds ?? [])].filter(Boolean).slice(0, MAX_DECISION_IDS);
  if (ids.length === 0 && !args.reason) {
    throw new PricingValidationError("Choose at least one line.");
  }
  const scope: Prisma.SupplierPriceUpdateItemWhereInput = {
    supplierPriceUpdateId: args.updateId,
    status: { in: [...DECISION_FROM[args.decision]] },
    ...(ids.length
      ? { id: { in: ids } }
      : { reason: args.reason ?? undefined, ...(args.kind ? { kind: args.kind } : {}) }),
  };

  const changed = await prisma.$transaction(async (tx) => {
    await lockDraft(tx, args.updateId);
    // Taken once the lock is held, so a decision is never stamped later than
    // an approval that went ahead of it.
    const stamp = { decidedById: args.actorUserId, decidedAt: new Date() };
    if (args.decision === "include") {
      return (
        await tx.supplierPriceUpdateItem.updateMany({
          where: scope,
          data: { status: "ready", ...stamp },
        })
      ).count;
    }
    if (args.decision === "exclude") {
      return (
        await tx.supplierPriceUpdateItem.updateMany({
          where: scope,
          data: { status: "excluded", ...stamp },
        })
      ).count;
    }
    if (ids.length === 0) {
      // Restoring by reason: every such line carries that reason, so all wait.
      return (
        await tx.supplierPriceUpdateItem.updateMany({
          where: scope,
          data: { status: "needs_review", ...stamp },
        })
      ).count;
    }
    const waiting = await tx.supplierPriceUpdateItem.updateMany({
      where: { ...scope, reason: { not: null } },
      data: { status: "needs_review", ...stamp },
    });
    const ready = await tx.supplierPriceUpdateItem.updateMany({
      where: { ...scope, reason: null },
      data: { status: "ready", ...stamp },
    });
    return waiting.count + ready.count;
  });

  if (changed > 0) {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_update_lines_" + args.decision + "d",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: {
        decision: args.decision,
        lines: changed,
        byReason: ids.length ? null : (args.reason ?? null),
        kind: ids.length ? null : (args.kind ?? null),
        itemIds: ids.length && ids.length <= 200 ? ids : null,
      },
    });
  }
  return changed;
}

/**
 * The kinds of line that may still be decided once an update is approved,
 * and the approval that closes each. A new product or an off-list listing
 * left "to decide" at approval is not part of any approval yet: creating
 * products and hiding listings each need an approval of their own, asked for
 * after the lines are marked. So marking such a line late adds nothing to
 * what was approved; it only settles what the later request will cover.
 * A price line is never among them: the approval of the update is what a
 * price send relies on, and its price lines stay as approved.
 */
export const LATE_DECISION_APPROVAL: Partial<Record<ItemKind, string>> = {
  new_product: "supplier_product_create",
  not_on_list: "supplier_listing_archive",
};

/** Room for a whole group of lines in one transaction. */
const LATE_DECISION_TX = { timeout: 20_000, maxWait: 10_000 };

const lateApprovalWhere = (updateId: string, approvalType: string) => ({
  approvalType,
  relatedEntityType: "SupplierPriceUpdate",
  relatedEntityId: updateId,
  status: { in: ["pending", "approved"] as ("pending" | "approved")[] },
});

/**
 * Which kinds of an approved update can still have their undecided lines
 * decided: those with no request to create or hide waiting or approved.
 */
export async function lateDecisionKindsOpen(updateId: string): Promise<ItemKind[]> {
  const open: ItemKind[] = [];
  for (const [kind, approvalType] of Object.entries(LATE_DECISION_APPROVAL)) {
    const taken = await prisma.approval.findFirst({
      where: lateApprovalWhere(updateId, approvalType),
      select: { id: true },
    });
    if (!taken) open.push(kind as ItemKind);
  }
  return open;
}

/**
 * Decides lines an approved update left undecided: marks new products to add
 * or to ignore, and off-list listings to archive or to keep. Only lines still
 * waiting ("to decide") of those two kinds; a line already decided, and every
 * price line, stays as it was approved. Refused once approval to create the
 * products (or to hide the listings) has been asked for or given, so such a
 * request always covers exactly the lines marked when it was made: the
 * request takes the same row lock.
 */
export async function decideApprovedSupplierPriceUpdateItems(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  updateId: string;
  decision: ItemDecision;
  kind: ItemKind | null;
  itemIds?: readonly string[];
  reason?: string | null;
}): Promise<number> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  await assertMayChangeUpdate(args.actorPermissions, args.updateId);
  const kind = args.kind;
  const approvalType = kind ? LATE_DECISION_APPROVAL[kind] : undefined;
  if (!kind || !approvalType) {
    throw new PricingValidationError(
      "This price update is approved and its price lines are fixed. Only new products and listings no longer on the list that are still to decide can be decided now.",
    );
  }
  if (args.decision === "restore") {
    throw new PricingValidationError(
      "This price update is approved: a line already decided cannot be put back.",
    );
  }
  const ids = [...new Set(args.itemIds ?? [])].filter(Boolean).slice(0, MAX_DECISION_IDS);
  if (ids.length === 0 && !args.reason) {
    throw new PricingValidationError("Choose at least one line.");
  }
  const scope: Prisma.SupplierPriceUpdateItemWhereInput = {
    supplierPriceUpdateId: args.updateId,
    kind,
    status: "needs_review",
    ...(ids.length ? { id: { in: ids } } : { reason: args.reason ?? undefined }),
  };

  const changed = await prisma.$transaction(async (tx) => {
    const locked = await tx.supplierPriceUpdate.updateMany({
      where: { id: args.updateId, status: "approved" },
      data: { updatedAt: new Date() },
    });
    if (locked.count !== 1) {
      const update = await tx.supplierPriceUpdate.findUnique({
        where: { id: args.updateId },
        select: { status: true },
      });
      if (!update) throw new PricingValidationError("That price update no longer exists.");
      throw new PricingValidationError(
        `This price update is ${update.status}; these lines can be decided this way only on an approved update.`,
      );
    }
    const taken = await tx.approval.findFirst({
      where: lateApprovalWhere(args.updateId, approvalType),
      select: { status: true },
    });
    if (taken) {
      const what = kind === "new_product" ? "create its new products" : "hide its listings";
      throw new PricingValidationError(
        taken.status === "approved"
          ? `Approval to ${what} has been given, so these lines can no longer be decided.`
          : `Approval to ${what} has been asked for and is waiting, so these lines cannot be decided until it is settled.`,
      );
    }
    return (
      await tx.supplierPriceUpdateItem.updateMany({
        where: scope,
        data: {
          status: args.decision === "include" ? "ready" : "excluded",
          decidedById: args.actorUserId,
          decidedAt: new Date(),
        },
      })
    ).count;
    // A whole group is a few thousand lines, on a small database that a send
    // may be using: longer than the default five seconds, and all or nothing.
  }, LATE_DECISION_TX);

  if (changed > 0) {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_update_lines_" + args.decision + "d",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: {
        decision: args.decision,
        afterApproval: true,
        lines: changed,
        byReason: ids.length ? null : (args.reason ?? null),
        kind,
        itemIds: ids.length && ids.length <= 200 ? ids : null,
      },
    });
  }
  return changed;
}

/**
 * Records the approval of a draft. Covers the lines that are ready at that
 * moment; lines still waiting for review, blocked or excluded are not part of
 * it. Changes no price: there is nothing in this stage that could.
 *
 * The status changes first, under the row lock, and the lines are counted
 * inside the same transaction, so the figure recorded is the figure approved
 * and no decision can land in between.
 */
export async function approveSupplierPriceUpdate(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  updateId: string;
}): Promise<{ ready: number; waiting: number; kinds: Record<ItemKind, number> }> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  await assertMayChangeUpdate(args.actorPermissions, args.updateId);
  const result = await prisma.$transaction(async (tx) => {
    const approved = await tx.supplierPriceUpdate.updateMany({
      where: { id: args.updateId, status: "draft" },
      data: { status: "approved", approvedById: args.actorUserId },
    });
    if (approved.count !== 1) {
      const update = await tx.supplierPriceUpdate.findUnique({
        where: { id: args.updateId },
        select: { status: true },
      });
      if (!update) throw new PricingValidationError("That price update no longer exists.");
      throw new PricingValidationError(
        `This price update is ${update.status}; only a draft can be approved.`,
      );
    }
    const ready = await tx.supplierPriceUpdateItem.count({
      where: { supplierPriceUpdateId: args.updateId, status: "ready" },
    });
    const waiting = await tx.supplierPriceUpdateItem.count({
      where: { supplierPriceUpdateId: args.updateId, status: "needs_review" },
    });
    // Thrown inside the transaction, so the status change above is undone.
    if (ready === 0) {
      throw new PricingValidationError("There are no ready lines to approve.");
    }
    // Stamped while the lock is held, after the wait for it if there was one.
    await tx.supplierPriceUpdate.update({
      where: { id: args.updateId },
      data: { approvedAt: new Date() },
    });
    const byKind = await tx.supplierPriceUpdateItem.groupBy({
      by: ["kind"],
      where: { supplierPriceUpdateId: args.updateId, status: "ready" },
      _count: { _all: true },
    });
    const kinds = { price_update: 0, new_product: 0, not_on_list: 0 };
    for (const row of byKind) kinds[row.kind] = row._count._all;
    return { ready, waiting, kinds };
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_update_approved",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    beforeData: { status: "draft" },
    afterData: {
      status: "approved",
      readyLines: result.ready,
      linesLeftWaiting: result.waiting,
      pricesToChange: result.kinds.price_update,
      productsToAdd: result.kinds.new_product,
      listingsToArchive: result.kinds.not_on_list,
    },
  });
  return result;
}

export async function cancelSupplierPriceUpdate(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  updateId: string;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const update = await prisma.supplierPriceUpdate.findUnique({ where: { id: args.updateId } });
  if (!update) throw new PricingValidationError("That price update no longer exists.");
  // Checked on this same read, and the cancel below only lands if nobody
  // approved it meanwhile (owner decision, 2026-12-31).
  if (!(await mayChangeWorkOf(args.actorPermissions, [update.createdById, update.approvedById]))) {
    throw new PricingValidationError(
      "A Super Admin created or approved this price update, so only a Super Admin can change it.",
    );
  }
  if (update.status === "cancelled") {
    throw new PricingValidationError("This price update is already cancelled.");
  }
  const result = await prisma.supplierPriceUpdate.updateMany({
    where: { id: update.id, status: update.status, approvedById: update.approvedById },
    data: { status: "cancelled", cancelledAt: new Date() },
  });
  if (result.count !== 1) {
    throw new PricingValidationError("This price update was changed by someone else. Reload it.");
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_update_cancelled",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    beforeData: { status: update.status },
    afterData: { status: "cancelled" },
  });
}
