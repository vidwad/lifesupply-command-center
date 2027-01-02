/**
 * Confirming which store product an advertised item is (MI-03b, docs/49 §20).
 * Writes only `ad_item_mappings` and the audit log; reaches no store or
 * platform.
 *
 * A person maps an item (on a platform) to one of the store's live products,
 * or records that it is not a store product. A mapping is effective-dated:
 * a new decision ends the item's current row (its `effectiveTo` set to
 * today) and starts a new one, so the history is kept and nothing is
 * deleted; a second decision on the same day replaces that day's row. A
 * decision a Super Admin made is changed only by a Super Admin (owner
 * decisions 2026-12-31, 2027-01-01). Permission (`marketing.manage_targets`)
 * is checked by the caller.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { mayChangeWorkOf } from "@/server/services/super-admin";

import { storeItemPerformance } from "./items";
import { PLATFORM_LABEL } from "./overview";
import { resolvePeriod } from "./period";

export class ItemMappingError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "ItemMappingError";
  }
}

const todayDate = () => new Date(new Date().toISOString().slice(0, 10) + "T00:00:00Z");

function validItem(platform: string, itemId: string): { platform: string; itemId: string } {
  const id = itemId.trim();
  if (!Object.hasOwn(PLATFORM_LABEL, platform)) throw new ItemMappingError("Unknown platform.");
  if (!id || id.length > 200) throw new ItemMappingError("That item id is not valid.");
  return { platform, itemId: id };
}

/**
 * Finds the one live store product a person means by a SKU (product or
 * variant, ignoring case). Refuses when none or several match.
 */
export async function findProductBySku(storeId: string, text: string): Promise<string> {
  const sku = text.trim();
  if (!sku) throw new ItemMappingError("Give the product's SKU.");
  const [products, variants] = await Promise.all([
    prisma.product.findMany({
      where: { storeId, deletedAt: null, sku: { equals: sku, mode: "insensitive" } },
      select: { id: true },
      take: 5,
    }),
    prisma.productVariant.findMany({
      where: {
        product: { storeId, deletedAt: null },
        sku: { equals: sku, mode: "insensitive" },
      },
      select: { productId: true },
      take: 5,
    }),
  ]);
  const ids = [...new Set([...products.map((p) => p.id), ...variants.map((v) => v.productId)])];
  if (ids.length === 0)
    throw new ItemMappingError(`No live product in this store has SKU "${sku}".`);
  if (ids.length > 1) {
    throw new ItemMappingError(`${ids.length} products share SKU "${sku}"; it cannot say which.`);
  }
  return ids[0]!;
}

/** Records a decision for an item: mapped to a product, or not a store product. */
export async function decideItemMapping(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  storeId: string;
  platform: string;
  itemId: string;
  /** The product, or null to record that the item is not a store product. */
  productId: string | null;
}): Promise<void> {
  const item = validItem(args.platform, args.itemId);
  if (args.productId) {
    const product = await prisma.product.findFirst({
      where: { id: args.productId, storeId: args.storeId, deletedAt: null },
      select: { id: true },
    });
    if (!product)
      throw new ItemMappingError("That product is not one of this store's live products.");
  }
  const today = todayDate();
  const key = { storeId: args.storeId, platform: item.platform, itemId: item.itemId };
  const result = await prisma
    .$transaction(
      async (tx) => {
        const current = await tx.adItemMapping.findMany({
          where: { ...key, effectiveTo: null },
          select: {
            id: true,
            productId: true,
            status: true,
            reviewedById: true,
            effectiveFrom: true,
          },
        });
        // Today's row, current or already ended (a decision cleared earlier
        // today): the key allows one row per item and day, so it is reopened
        // rather than a second created.
        const sameDay = await tx.adItemMapping.findFirst({
          where: { ...key, effectiveFrom: today },
          select: { id: true, reviewedById: true },
        });
        if (
          !(await mayChangeWorkOf(args.actorPermissions, [
            ...current.map((c) => c.reviewedById),
            sameDay?.reviewedById,
          ]))
        ) {
          throw new ItemMappingError(
            "A Super Admin decided this item, so only a Super Admin can change the decision.",
          );
        }
        const data = {
          productId: args.productId,
          status: args.productId ? "mapped" : "unmapped",
          method: "manual",
          reviewedById: args.actorUserId,
          reviewedAt: new Date(),
        };
        const earlier = current.filter((c) => c.id !== sameDay?.id);
        if (earlier.length) {
          await tx.adItemMapping.updateMany({
            where: { id: { in: earlier.map((c) => c.id) }, effectiveTo: null },
            data: { effectiveTo: today },
          });
        }
        if (sameDay) {
          await tx.adItemMapping.update({
            where: { id: sameDay.id },
            data: { ...data, effectiveTo: null },
          });
          return { id: sameDay.id, before: current };
        }
        const created = await tx.adItemMapping.create({
          data: { ...key, ...data, effectiveFrom: today },
          select: { id: true },
        });
        return { id: created.id, before: current };
      },
      { isolationLevel: "Serializable" },
    )
    .catch((error: unknown) => {
      if (error instanceof ItemMappingError) throw error;
      if (
        (error as { code?: string })?.code === "P2034" ||
        (error as { code?: string })?.code === "P2002"
      ) {
        throw new ItemMappingError(
          "Someone decided this item at the same moment. Look again and retry.",
        );
      }
      throw error;
    });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: args.productId ? "marketing.item_mapped" : "marketing.item_not_a_product",
    entityType: "AdItemMapping",
    entityId: result.id,
    beforeData: result.before.length
      ? { current: result.before.map((c) => ({ productId: c.productId, status: c.status })) }
      : undefined,
    afterData: { ...key, productId: args.productId },
  });
}

/** Ends an item's current decision, so the automatic rules apply again. */
export async function clearItemMapping(args: {
  actorUserId: string;
  actorPermissions: readonly string[];
  storeId: string;
  mappingId: string;
}): Promise<void> {
  const row = await prisma.adItemMapping.findFirst({
    where: { id: args.mappingId, storeId: args.storeId, effectiveTo: null },
    select: {
      id: true,
      reviewedById: true,
      platform: true,
      itemId: true,
      productId: true,
      status: true,
    },
  });
  if (!row) throw new ItemMappingError("That decision no longer applies.");
  if (!(await mayChangeWorkOf(args.actorPermissions, [row.reviewedById]))) {
    throw new ItemMappingError(
      "A Super Admin decided this item, so only a Super Admin can clear the decision.",
    );
  }
  const cleared = await prisma.adItemMapping.updateMany({
    where: { id: row.id, effectiveTo: null },
    data: { effectiveTo: todayDate() },
  });
  if (cleared.count !== 1) throw new ItemMappingError("That decision changed a moment ago.");
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "marketing.item_mapping_cleared",
    entityType: "AdItemMapping",
    entityId: row.id,
    beforeData: {
      platform: row.platform,
      itemId: row.itemId,
      productId: row.productId,
      status: row.status,
    },
  });
}

/** The store's current decisions, newest first, with their products. */
export async function listItemDecisions(storeId: string) {
  const rows = await prisma.adItemMapping.findMany({
    where: { storeId, effectiveTo: null, reviewedById: { not: null } },
    select: {
      id: true,
      platform: true,
      itemId: true,
      productId: true,
      status: true,
      reviewedAt: true,
    },
    orderBy: { reviewedAt: "desc" },
    take: 200,
  });
  const ids = [...new Set(rows.map((r) => r.productId).filter((v): v is string => !!v))];
  const products = ids.length
    ? await prisma.product.findMany({
        where: { id: { in: ids }, storeId },
        select: { id: true, name: true, sku: true },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  return rows.map((r) => ({ ...r, product: r.productId ? (byId.get(r.productId) ?? null) : null }));
}

/** Items that most need a decision, most spend first. */
export const QUEUE_SIZE = 100;

/**
 * Advertised items of the last 90 days that no rule places with certainty:
 * suggested, ambiguous or unmatched, with the candidate products named.
 */
export async function itemReviewQueue(storeId: string, now: Date = new Date()) {
  const window = resolvePeriod({ period: "90d" }, now);
  const { items, tooMany } = await storeItemPerformance({
    storeId,
    from: window.from,
    to: window.to,
  });
  const seen = new Set<string>();
  const open = items
    .filter(
      (i) =>
        i.match.kind === "suggested" ||
        i.match.kind === "ambiguous" ||
        i.match.kind === "unmatched",
    )
    // One row per platform and item, whatever currency it was advertised in:
    // the decision is per platform and item.
    .filter((i) => {
      const key = `${i.platform}|${i.itemId}`;
      if (seen.has(key)) return false;
      seen.add(key);
      return true;
    })
    .slice(0, QUEUE_SIZE);
  const candidateIds = [
    ...new Set(
      open.flatMap((i) =>
        i.match.kind === "ambiguous"
          ? i.match.productIds
          : i.match.kind === "suggested"
            ? [i.match.productId]
            : [],
      ),
    ),
  ];
  const products = candidateIds.length
    ? await prisma.product.findMany({
        where: { id: { in: candidateIds }, storeId },
        select: { id: true, name: true, sku: true, deletedAt: true },
      })
    : [];
  const byId = new Map(products.map((p) => [p.id, p]));
  return {
    window,
    tooMany,
    items: open.map((i) => ({
      platform: i.platform,
      currency: i.currency,
      itemId: i.itemId,
      spend: i.spend,
      kind: i.match.kind as "suggested" | "ambiguous" | "unmatched",
      candidates: (i.match.kind === "ambiguous"
        ? i.match.productIds
        : i.match.kind === "suggested"
          ? [i.match.productId]
          : []
      )
        .map((id) => byId.get(id))
        .filter((p): p is NonNullable<typeof p> => p != null)
        .map((p) => ({ id: p.id, name: p.name, sku: p.sku, removed: p.deletedAt != null })),
    })),
  };
}
