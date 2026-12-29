/**
 * Removes the duplicate hidden drafts the first live supplier update created,
 * and corrects this database's record of them (docs/46 §5.5.3; owner
 * instruction, December 28, 2026).
 *
 * A sheet line whose SKU the store writes differently ("3M 1527-0" against
 * "A3M 1527-0", "DYND 11554" against "DYND11554") was taken for a new
 * product. For each such line of an update this:
 *
 * - deletes the product created for it, when one was, and only when the
 *   store still shows it as the hidden, not purchasable draft that was
 *   created (same SKU, same supplier marker) and still has the twin listing
 *   under the other way of writing the SKU;
 * - marks the line and its record of creation as a duplicate removed, or,
 *   when nothing was created, sets the line aside so nothing is;
 * - takes the twin listing off the "no longer on the list" lines of the same
 *   update: it is on the supplier's list, and is kept.
 *
 * The only module that deletes a listing, through
 * `integrations/bigcommerce/product-draft-delete.ts`. It is run from one
 * script by a named person, never from a page, a worker or a schedule; a
 * test fails if anything else names it. A plan is always made first and
 * nothing is deleted unless asked to apply.
 */
import { looseSkuKey, storeSkuForms } from "@/lib/sku-match";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { readDraftListing } from "@/server/integrations/bigcommerce/new-listing-read";
import { deleteBigCommerceDraftProduct } from "@/server/integrations/bigcommerce/product-draft-delete";
import {
  resolveStoreCredentials,
  type StoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";

import { loadTwinIndex, twinsOf } from "../sku-twins";
import { flagsBlockingSupplierProductCreate } from "../supplier-product-create/create-read";
import { mayBeOurDraft } from "../supplier-product-create/rules";
import { SEND_LEASE_MS } from "../supplier-price-send/rules";

export const DUPLICATE_REMOVED = "duplicate_removed";
/** Set aside before anything was created for it. */
export const DUPLICATE_NOT_CREATED = "duplicate_of_listing";

export type DuplicateVerdict =
  /** A draft of ours beside a twin the store still has: to delete. */
  | "delete"
  /** The store no longer has the draft: only the records are corrected. */
  | "already_gone"
  /** Nothing was created for the line: it is set aside. */
  | "never_created"
  /** Left alone, with the reason. */
  | "kept";

export type DuplicatePlanRow = {
  itemId: string;
  logId: string | null;
  sheetSku: string;
  /** The store's id for the draft created for the line, if one was. */
  draftProductId: string | null;
  twinProductId: string;
  twinSku: string;
  verdict: DuplicateVerdict;
  /** Why a draft is kept, when it is. */
  reason: string | null;
};

export type DuplicateRemovalResult = {
  updateId: string;
  storeId: string;
  rows: DuplicatePlanRow[];
  deleted: number;
  alreadyGone: number;
  neverCreated: number;
  kept: number;
  failed: number;
  /** Twin listings taken off the "no longer on the list" lines. */
  twinsKept: number;
  stopped: string | null;
};

type Line = {
  id: string;
  sku: string;
  sendNote: string | null;
};

/**
 * What the store says about one draft and its twin. A draft is deleted only
 * on a clear answer to both reads; anything else keeps it.
 */
async function judge(args: {
  credentials: StoreCredentials;
  sheetSku: string;
  binPickingNumber: string;
  draftProductId: string;
  twinProductId: string;
}): Promise<{ verdict: "delete" | "already_gone" | "kept"; reason: string | null }> {
  const draft = await readDraftListing({
    credentials: args.credentials,
    productId: args.draftProductId,
  });
  if (!draft.ok) {
    return draft.status === 404
      ? { verdict: "already_gone", reason: null }
      : { verdict: "kept", reason: "draft_not_read" };
  }
  if (
    !mayBeOurDraft(draft.listing, { sku: args.sheetSku, binPickingNumber: args.binPickingNumber })
  ) {
    // Shown, purchasable, renamed or re-marked since: a person's, not ours.
    return { verdict: "kept", reason: "draft_changed_since_created" };
  }
  const twin = await readDraftListing({
    credentials: args.credentials,
    productId: args.twinProductId,
  });
  if (!twin.ok) return { verdict: "kept", reason: "twin_not_read" };
  const forms = storeSkuForms(args.sheetSku);
  if (
    twin.listing.id === args.draftProductId ||
    !forms.includes(looseSkuKey(twin.listing.sku)) ||
    looseSkuKey(twin.listing.sku) === "" ||
    // The same SKU letter for letter is not "written differently": the
    // store would not hold two of those, and nothing is assumed about it.
    (twin.listing.sku ?? "").trim().toLowerCase() === args.sheetSku.trim().toLowerCase()
  ) {
    return { verdict: "kept", reason: "twin_not_confirmed" };
  }
  return { verdict: "delete", reason: null };
}

/**
 * Plans, and when asked applies, the removal for one update. `limit` bounds
 * how many drafts are deleted in one call, so the first run can be small.
 */
export async function removeDuplicateDrafts(args: {
  updateId: string;
  actorUserId: string;
  apply: boolean;
  limit?: number | null;
}): Promise<DuplicateRemovalResult> {
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, storeId: true, status: true },
  });
  if (!update) throw new Error("That price update does not exist.");
  const result: DuplicateRemovalResult = {
    updateId: update.id,
    storeId: update.storeId,
    rows: [],
    deleted: 0,
    alreadyGone: 0,
    neverCreated: 0,
    kept: 0,
    failed: 0,
    twinsKept: 0,
    stopped: null,
  };
  if (args.apply) {
    const off = await flagsBlockingSupplierProductCreate();
    if (off.length > 0) {
      throw new Error(`Writing to the store is switched off (${off.join(", ")}).`);
    }
  }
  const resolved = await resolveStoreCredentials(update.storeId);
  if (!resolved.ok) throw new Error(resolved.reason);
  const credentials = resolved.credentials;

  const twins = await loadTwinIndex(update.storeId);
  const lines: Line[] = await prisma.supplierPriceUpdateItem.findMany({
    where: { supplierPriceUpdateId: update.id, kind: "new_product" },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    select: { id: true, sku: true, sendNote: true },
  });

  // Every product this feature created in the store, for any update. One
  // of these is never the listing "the store already had": two sheet lines
  // that read alike ("DM TR 8024", "DM TR8024") made drafts of each other,
  // and neither is deleted on the strength of the other.
  const ours = new Set(
    (
      await prisma.supplierProductCreateLog.findMany({
        where: { storeId: update.storeId, bigcommerceProductId: { not: null } },
        select: { bigcommerceProductId: true },
      })
    ).map((row) => row.bigcommerceProductId ?? ""),
  );

  // No batch may work the update while this does, and this waits for none.
  let lease: Date | null = null;
  if (args.apply) {
    const now = new Date();
    lease = new Date(now.getTime() + SEND_LEASE_MS);
    const leased = await prisma.supplierPriceUpdate.updateMany({
      where: { id: update.id, OR: [{ sendLeaseUntil: null }, { sendLeaseUntil: { lt: now } }] },
      data: { sendLeaseUntil: lease },
    });
    if (leased.count !== 1) throw new Error("A batch for this update is running. Try again later.");
  }
  const renew = async (): Promise<boolean> => {
    if (!lease) return true;
    const until = new Date(Date.now() + SEND_LEASE_MS);
    const held = await prisma.supplierPriceUpdate.updateMany({
      where: { id: update.id, sendLeaseUntil: lease },
      data: { sendLeaseUntil: until },
    });
    if (held.count !== 1) return false;
    lease = until;
    return true;
  };

  const keptTwinIds = new Set<string>();
  // Only products the store was asked to delete and did.
  const deletedProductIds: string[] = [];
  try {
    for (const line of lines) {
      // Dealt with by an earlier run.
      if (line.sendNote === DUPLICATE_REMOVED || line.sendNote === DUPLICATE_NOT_CREATED) continue;
      const log = await prisma.supplierProductCreateLog.findFirst({
        where: {
          supplierPriceUpdateItemId: line.id,
          status: "sent",
          bigcommerceProductId: { not: null },
        },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: { id: true, bigcommerceProductId: true, binPickingNumber: true },
      });
      const draftProductId = log?.bigcommerceProductId ?? null;
      // A twin is a listing under another way of writing the SKU. One under
      // the very SKU is the catalogue's own copy of the draft, or a listing
      // the create step already refused the line for.
      const different = twinsOf(twins, line.sku, draftProductId).filter(
        (listing) => listing.sku.trim().toLowerCase() !== line.sku.trim().toLowerCase(),
      );
      if (different.length === 0) continue; // not a duplicate
      const found = different.filter((listing) => !ours.has(listing.productId));
      if (found.length !== 1) {
        // Not judged, and said so: two listings it could be are not guessed
        // between, and one of our own drafts is not "the listing the store
        // already had". A person looks at these.
        const shown = found[0] ?? different[0]!;
        result.rows.push({
          itemId: line.id,
          logId: log?.id ?? null,
          sheetSku: line.sku,
          draftProductId,
          twinProductId: shown.productId,
          twinSku: shown.sku,
          verdict: "kept",
          reason: found.length > 1 ? "several_twins" : "twin_is_our_draft",
        });
        result.kept += 1;
        continue;
      }
      const twin = found[0]!;

      const row: DuplicatePlanRow = {
        itemId: line.id,
        logId: log?.id ?? null,
        sheetSku: line.sku,
        draftProductId,
        twinProductId: twin.productId,
        twinSku: twin.sku,
        verdict: "never_created",
        reason: null,
      };
      if (draftProductId && log) {
        if (!(await renew())) {
          result.stopped = "Another batch took the update over. Nothing further was done.";
          break;
        }
        const judged = await judge({
          credentials,
          sheetSku: line.sku,
          binPickingNumber: log.binPickingNumber,
          draftProductId,
          twinProductId: twin.productId,
        });
        row.verdict = judged.verdict;
        row.reason = judged.reason;
      }
      result.rows.push(row);

      if (row.verdict === "kept") {
        result.kept += 1;
        continue;
      }
      if (row.verdict === "delete") {
        if (args.limit != null && result.deleted >= args.limit) {
          result.stopped = `Stopped at the limit of ${args.limit}. Run again to carry on.`;
          result.rows.pop();
          break;
        }
        if (args.apply) {
          // On record before the request: what is about to be deleted.
          await prisma.supplierProductCreateLog.update({
            where: { id: row.logId! },
            data: { categoryState: "queued", categoryNote: DUPLICATE_REMOVED },
          });
          const off = await flagsBlockingSupplierProductCreate();
          if (off.length > 0) {
            result.stopped = `Writing to the store was switched off (${off.join(", ")}).`;
            result.rows.pop();
            break;
          }
          const gone = await deleteBigCommerceDraftProduct({
            credentials,
            productId: row.draftProductId!,
          });
          if (!gone.ok && gone.status !== 404) {
            await prisma.supplierProductCreateLog.update({
              where: { id: row.logId! },
              data: { categoryState: "failed", categoryNote: DUPLICATE_REMOVED },
            });
            result.failed += 1;
            result.stopped = `The store did not delete product ${row.draftProductId} (${String(gone.status)}). Nothing further was done.`;
            break;
          }
          deletedProductIds.push(row.draftProductId!);
        }
        result.deleted += 1;
      } else if (row.verdict === "already_gone") {
        result.alreadyGone += 1;
      } else {
        result.neverCreated += 1;
      }
      keptTwinIds.add(twin.productId);

      if (!args.apply) continue;
      if (row.verdict === "never_created") {
        // Never created, and never to be: set aside like a line a person ignored.
        await prisma.supplierPriceUpdateItem.updateMany({
          where: { id: row.itemId, kind: "new_product" },
          data: {
            status: "excluded",
            sendNote: DUPLICATE_NOT_CREATED,
            decidedById: args.actorUserId,
            decidedAt: new Date(),
          },
        });
      } else {
        await prisma.supplierPriceUpdateItem.updateMany({
          where: { id: row.itemId, kind: "new_product" },
          data: { sendStatus: "rolled_back", sendNote: DUPLICATE_REMOVED },
        });
        await prisma.supplierProductCreateLog.update({
          where: { id: row.logId! },
          data: {
            status: "rolled_back",
            reason: DUPLICATE_REMOVED,
            categoryState: "skipped",
            categoryNote: DUPLICATE_REMOVED,
          },
        });
      }
    }

    // The twin listings are on the supplier's list: none stays marked to
    // archive, or waiting to be decided, as one the supplier dropped.
    if (keptTwinIds.size > 0) {
      const products = await prisma.product.findMany({
        where: {
          storeId: update.storeId,
          sourceSystem: "bigcommerce",
          sourceId: { in: [...keptTwinIds] },
        },
        select: { id: true },
      });
      const where = {
        supplierPriceUpdateId: update.id,
        kind: "not_on_list" as const,
        productId: { in: products.map((product) => product.id) },
        status: { in: ["ready" as const, "needs_review" as const] },
        sendStatus: null,
      };
      if (args.apply) {
        const kept = await prisma.supplierPriceUpdateItem.updateMany({
          where,
          data: { status: "excluded", decidedById: args.actorUserId, decidedAt: new Date() },
        });
        result.twinsKept = kept.count;
      } else {
        result.twinsKept = await prisma.supplierPriceUpdateItem.count({ where });
      }
    }
  } finally {
    if (lease) {
      await prisma.supplierPriceUpdate.updateMany({
        where: { id: update.id, sendLeaseUntil: lease },
        data: { sendLeaseUntil: null },
      });
    }
    // Written here so a run that fails part way still leaves a record of
    // who ran it and what it had deleted by then.
    if (args.apply) {
      await writeAudit({
        actorUserId: args.actorUserId,
        action: "pricing.supplier_duplicate_drafts_removed",
        entityType: "SupplierPriceUpdate",
        entityId: update.id,
        afterData: {
          storeId: update.storeId,
          deleted: deletedProductIds.length,
          alreadyGone: result.alreadyGone,
          neverCreated: result.neverCreated,
          kept: result.kept,
          failed: result.failed,
          twinsKept: result.twinsKept,
          stopped: result.stopped,
          deletedProductIds: deletedProductIds.slice(0, 500),
        },
      });
    }
  }
  return result;
}
