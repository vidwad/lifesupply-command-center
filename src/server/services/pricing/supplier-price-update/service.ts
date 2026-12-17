/**
 * Supplier price update: drafts, review decisions and approval.
 *
 * A supplier's sheet of cost prices becomes one draft per store: every sheet
 * line matched to that store's catalogue by SKU, with the regular price it
 * would get at cost times the store's multiplier. An operator reviews the
 * lines that need a person, leaves out what should not change, and approves.
 *
 * READ AND INTERNAL WRITES ONLY. This module creates and updates
 * SupplierPriceUpdate rows. It contacts no store and no supplier, imports no
 * BigCommerce client, and names neither write-back flag: approving a
 * draft here records a decision and changes no price anywhere. Sending
 * approved prices to a store is a later stage behind its own switch.
 *
 * Every mutation re-checks pricing.intelligence, so a direct call fails
 * closed, and writes an audit entry.
 */
import type { Prisma } from "@prisma/client";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { requireFeature } from "@/server/services/feature-flags";

import { PricingValidationError } from "../validation";
import {
  proposeItems,
  summariseProposal,
  type CatalogueMatch,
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

const INSERT_CHUNK = 1000;
export const ITEMS_PAGE_SIZE = 100;

/**
 * Every live listing in the store, keyed by SKU.
 *
 * Read whole rather than by `sku IN (...)`: the match ignores case and
 * surrounding space, which an index on the raw column cannot serve, and a
 * store's catalogue is a few tens of thousands of narrow rows read once per
 * upload. Products the store no longer lists are left out, so a retired
 * listing can never be proposed a price.
 */
export async function loadStoreCatalogue(storeId: string): Promise<Map<string, CatalogueMatch[]>> {
  const variants = await prisma.productVariant.findMany({
    where: { product: { storeId, deletedAt: null } },
    select: {
      id: true,
      productId: true,
      sku: true,
      price: true,
      salePrice: true,
      product: { select: { name: true } },
    },
  });
  const bySku = new Map<string, CatalogueMatch[]>();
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
    };
    const existing = bySku.get(key);
    if (existing) existing.push(match);
    else bySku.set(key, [match]);
  }
  return bySku;
}

export function matchRows(
  rows: readonly SheetRow[],
  catalogue: ReadonlyMap<string, readonly CatalogueMatch[]>,
): MatchedRow[] {
  return rows.map((row) => ({
    line: row.line,
    sku: row.sku,
    productName: row.productName,
    cost: row.cost,
    matches: catalogue.get(skuKey(row.sku)) ?? [],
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
};

export type BuiltUpdate = { id: string; storeId: string; summary: ProposalSummary };

function itemRow(
  updateId: string,
  item: ProposedItem,
): Prisma.SupplierPriceUpdateItemCreateManyInput {
  return {
    supplierPriceUpdateId: updateId,
    uploadRow: item.line,
    sku: item.sku,
    matchedSku: item.matchedSku,
    productId: item.productId,
    productVariantId: item.productVariantId,
    productName: item.productName,
    costPrice: item.cost,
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
      select: { id: true },
    });
    if (!supplier) throw new PricingValidationError("The chosen supplier no longer exists.");
  }

  const built: BuiltUpdate[] = [];
  for (const target of args.targets) {
    const catalogue = await loadStoreCatalogue(target.storeId);
    const items = proposeItems(matchRows(args.sheet.rows, catalogue), {
      multiplier: target.multiplier,
      rounding: args.rounding,
      reviewThresholdPct: args.reviewThresholdPct,
    });
    const summary = summariseProposal(items);

    const update = await prisma.$transaction(
      async (tx) => {
        const created = await tx.supplierPriceUpdate.create({
          data: {
            storeId: target.storeId,
            supplierId: args.supplierId,
            fileName: args.fileName,
            multiplier: target.multiplier,
            rounding: args.rounding,
            reviewThresholdPct: args.reviewThresholdPct,
            status: "draft",
            createdById: args.actorUserId,
            metadata: {
              headerLine: args.sheet.headerLine,
              columns: args.sheet.columns,
              sheetRows: args.sheet.rows.length,
              builtSummary: summary,
            },
          },
        });
        for (let start = 0; start < items.length; start += INSERT_CHUNK) {
          await tx.supplierPriceUpdateItem.createMany({
            data: items.slice(start, start + INSERT_CHUNK).map((item) => itemRow(created.id, item)),
          });
        }
        return created;
      },
      { maxWait: 10_000, timeout: 120_000 },
    );

    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_update_created",
      entityType: "SupplierPriceUpdate",
      entityId: update.id,
      afterData: {
        storeId: target.storeId,
        supplierId: args.supplierId,
        fileName: args.fileName,
        multiplier: target.multiplier,
        rounding: args.rounding,
        reviewThresholdPct: args.reviewThresholdPct,
        columns: args.sheet.columns,
        ...summary,
      },
    });
    built.push({ id: update.id, storeId: target.storeId, summary });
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

  const [byStatus, byReason] = await Promise.all([
    prisma.supplierPriceUpdateItem.groupBy({
      by: ["status"],
      where: { supplierPriceUpdateId: id },
      _count: { _all: true },
    }),
    prisma.supplierPriceUpdateItem.groupBy({
      by: ["status", "reason"],
      where: { supplierPriceUpdateId: id, reason: { not: null } },
      _count: { _all: true },
    }),
  ]);
  const counts: StatusCounts = { ready: 0, needs_review: 0, unchanged: 0, blocked: 0, excluded: 0 };
  for (const row of byStatus) counts[row.status] = row._count._all;
  const reasons = byReason
    .filter((row) => row.status === "blocked" || row.status === "needs_review")
    .map((row) => ({ status: row.status, reason: row.reason ?? "", count: row._count._all }))
    .sort((a, b) => b.count - a.count);
  const total = Object.values(counts).reduce((sum, value) => sum + value, 0);
  return { update, counts, reasons, total };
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
  status: ItemStatus | null;
  reason: string | null;
  page: number;
}) {
  const where: Prisma.SupplierPriceUpdateItemWhereInput = {
    supplierPriceUpdateId: args.updateId,
    ...(args.status ? { status: args.status } : {}),
    ...(args.reason ? { reason: args.reason } : {}),
  };
  const page = Number.isInteger(args.page) && args.page > 0 ? args.page : 1;
  const [items, matching] = await Promise.all([
    prisma.supplierPriceUpdateItem.findMany({
      where,
      orderBy: [{ uploadRow: "asc" }, { id: "asc" }],
      skip: (page - 1) * ITEMS_PAGE_SIZE,
      take: ITEMS_PAGE_SIZE,
    }),
    prisma.supplierPriceUpdateItem.count({ where }),
  ]);
  return { items, matching, page, pages: Math.max(1, Math.ceil(matching / ITEMS_PAGE_SIZE)) };
}

/** Every line of one update, for the export. */
export async function exportSupplierPriceUpdateItems(updateId: string) {
  return prisma.supplierPriceUpdateItem.findMany({
    where: { supplierPriceUpdateId: updateId },
    orderBy: [{ uploadRow: "asc" }, { id: "asc" }],
  });
}

export type ItemDecision = "include" | "exclude" | "restore";

/** Which statuses a decision may be taken from, and where it leads. */
const DECISION_FROM: Record<ItemDecision, readonly ItemStatus[]> = {
  include: ["needs_review"],
  exclude: ["ready", "needs_review"],
  restore: ["excluded"],
};

async function requireDraft(updateId: string) {
  const update = await prisma.supplierPriceUpdate.findUnique({ where: { id: updateId } });
  if (!update) throw new PricingValidationError("That price update no longer exists.");
  if (update.status !== "draft") {
    throw new PricingValidationError(
      `This price update is ${update.status}; its lines can only be changed while it is a draft.`,
    );
  }
  return update;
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
  updateId: string;
  decision: ItemDecision;
  itemIds?: readonly string[];
  reason?: string | null;
}): Promise<number> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  await requireDraft(args.updateId);
  const ids = [...new Set(args.itemIds ?? [])].filter(Boolean);
  if (ids.length === 0 && !args.reason) {
    throw new PricingValidationError("Choose at least one line.");
  }
  const scope: Prisma.SupplierPriceUpdateItemWhereInput = {
    supplierPriceUpdateId: args.updateId,
    status: { in: [...DECISION_FROM[args.decision]] },
    ...(ids.length ? { id: { in: ids } } : { reason: args.reason ?? undefined }),
  };
  const stamp = { decidedById: args.actorUserId, decidedAt: new Date() };

  let changed = 0;
  if (args.decision === "include") {
    changed = (
      await prisma.supplierPriceUpdateItem.updateMany({
        where: scope,
        data: { status: "ready", ...stamp },
      })
    ).count;
  } else if (args.decision === "exclude") {
    changed = (
      await prisma.supplierPriceUpdateItem.updateMany({
        where: scope,
        data: { status: "excluded", ...stamp },
      })
    ).count;
  } else if (ids.length === 0) {
    // Restoring by reason: every such line carries that reason, so all wait.
    changed = (
      await prisma.supplierPriceUpdateItem.updateMany({
        where: scope,
        data: { status: "needs_review", ...stamp },
      })
    ).count;
  } else {
    const [waiting, ready] = await prisma.$transaction([
      prisma.supplierPriceUpdateItem.updateMany({
        where: { ...scope, reason: { not: null } },
        data: { status: "needs_review", ...stamp },
      }),
      prisma.supplierPriceUpdateItem.updateMany({
        where: { ...scope, reason: null },
        data: { status: "ready", ...stamp },
      }),
    ]);
    changed = waiting.count + ready.count;
  }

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
 */
export async function approveSupplierPriceUpdate(args: {
  actorUserId: string;
  updateId: string;
}): Promise<{ ready: number; waiting: number }> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const update = await requireDraft(args.updateId);
  const [ready, waiting] = await Promise.all([
    prisma.supplierPriceUpdateItem.count({
      where: { supplierPriceUpdateId: update.id, status: "ready" },
    }),
    prisma.supplierPriceUpdateItem.count({
      where: { supplierPriceUpdateId: update.id, status: "needs_review" },
    }),
  ]);
  if (ready === 0) {
    throw new PricingValidationError("There are no ready lines to approve.");
  }
  // Guarded on the status it was read in, so two approvals cannot both land.
  const result = await prisma.supplierPriceUpdate.updateMany({
    where: { id: update.id, status: "draft" },
    data: { status: "approved", approvedById: args.actorUserId, approvedAt: new Date() },
  });
  if (result.count !== 1) {
    throw new PricingValidationError("This price update was changed by someone else. Reload it.");
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_update_approved",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    beforeData: { status: "draft" },
    afterData: { status: "approved", readyLines: ready, linesLeftWaiting: waiting },
  });
  return { ready, waiting };
}

export async function cancelSupplierPriceUpdate(args: {
  actorUserId: string;
  updateId: string;
}): Promise<void> {
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const update = await prisma.supplierPriceUpdate.findUnique({ where: { id: args.updateId } });
  if (!update) throw new PricingValidationError("That price update no longer exists.");
  if (update.status === "cancelled") {
    throw new PricingValidationError("This price update is already cancelled.");
  }
  const result = await prisma.supplierPriceUpdate.updateMany({
    where: { id: update.id, status: update.status },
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
