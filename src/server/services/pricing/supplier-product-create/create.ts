/**
 * Creates, in a store, the products a supplier's sheet has and the store
 * does not, from an approved supplier price update. Each is created as a
 * hidden draft that cannot be bought (docs/46 §5.5).
 *
 * The only module that calls the product creator
 * (integrations/bigcommerce/product-create-write.ts), which can create a
 * hidden, not purchasable product and change nothing that exists. Nothing is
 * deleted, in the store or here, and no listing the store already has is
 * written to: a SKU the store holds is refused.
 *
 * What holds a batch back, in order: the permission to write to the store;
 * three flags (the feature's own, off by default and in the kill-switch
 * set); an approved update; no background price run on the update; an
 * approved Approval row of type `supplier_product_create`; a supplier marker
 * to give the products; the store's credentials; and a lease, shared with
 * the price send and the archive, so two batches never work one update at
 * once.
 *
 * For each line: the store is asked first whether it has the SKU; a row
 * holding what is asked for is written before the request; and the flags,
 * the update's status and the lease are read again before every write, so
 * the kill switch stops a running batch.
 *
 * A batch is started by a person, from the page. There is no background
 * function for it.
 */
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import {
  findStoreListingsBySku,
  readDraftListing,
} from "@/server/integrations/bigcommerce/new-listing-read";
import {
  buildProductCreateRequestPayload,
  createBigCommerceDraftProduct,
  type ProductCreateOutcome,
} from "@/server/integrations/bigcommerce/product-create-write";
import {
  resolveStoreCredentials,
  type StoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";

import type { Prisma } from "@prisma/client";

import { SEND_LEASE_MS } from "../supplier-price-send/rules";
import { ACTIVE_RUN_STATUSES, runIsLive } from "../supplier-price-send/run-state";
import { loadTwinIndex, twinsOf, type TwinIndex } from "../sku-twins";
import { PricingValidationError } from "../validation";
import { approvedCreateApprovalId } from "./approval";
import {
  createLinesWhere,
  flagsBlockingSupplierProductCreate,
  supplierMarkerToWrite,
} from "./create-read";
import {
  buildDraft,
  attemptMayHaveLanded,
  chooseCategory,
  confirmedHidden,
  CREATE_ACCESS_REFUSED,
  CREATE_CATEGORY_REFUSED,
  CREATE_LANDED_REASON,
  CREATE_MAYBE_OURS,
  CREATE_NOT_CONFIRMED_HIDDEN,
  CREATE_NOT_LANDED_REASON,
  CREATE_PERMISSION,
  CREATE_REJECTION_STATUSES,
  CREATE_TIME_BUDGET_MS,
  CREATE_UNKNOWN_REASON,
  isOurDraft,
  mayBeOurDraft,
  storeMessage,
  MAX_CONSECUTIVE_CREATE_FAILURES,
  MAX_CREATE_BATCH,
  supplierCategoryOf,
  type StoreCategory,
} from "./rules";

export type CreateBatchArgs = {
  updateId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
  batchSize: number;
  /** For tests: the clock. */
  now?: () => number;
};

export type CreateStopKind = "time_limit" | "rate_limited" | "rejections" | "unclear" | "store";

export type CreateBatchResult = {
  attempted: number;
  /** Created by a request in this batch. */
  created: number;
  /** Found already created: an earlier attempt had landed after all. */
  alreadyThere: number;
  refused: number;
  failed: number;
  stopped: string | null;
  stopKind: CreateStopKind | null;
};

const emptyResult = (): CreateBatchResult => ({
  attempted: 0,
  created: 0,
  alreadyThere: 0,
  refused: 0,
  failed: 0,
  stopped: null,
  stopKind: null,
});

type Lease = { until: Date };
type Opened = {
  storeId: string;
  credentials: StoreCredentials;
  lease: Lease;
  marker: string;
  categories: StoreCategory[];
  twins: TwinIndex;
};

async function openBatch(args: CreateBatchArgs): Promise<Opened> {
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_product_create_refused",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: { reason },
    });
    throw new PricingValidationError(message);
  };

  if (!args.actorPermissions.includes(CREATE_PERMISSION)) {
    return refuse(
      "missing_permission",
      "You do not have permission to write to BigCommerce. Approving an update does not grant it.",
    );
  }
  const off = await flagsBlockingSupplierProductCreate();
  if (off.length > 0) {
    return refuse(
      "flags_off",
      `Creating products in a store is switched off (${off.join(", ")}). The switch is the owner's.`,
    );
  }
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, storeId: true, status: true, approvedAt: true, supplierMarkers: true },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  if (update.status !== "approved" || update.approvedAt == null) {
    return refuse(
      "not_approved",
      `This price update is ${update.status}. Products can be created only for an approved update.`,
    );
  }
  const runs = await prisma.supplierPriceSendRun.findMany({
    where: { supplierPriceUpdateId: update.id, status: { in: [...ACTIVE_RUN_STATUSES] } },
    select: { status: true, startedAt: true, heartbeatAt: true },
  });
  if (runs.some((run) => runIsLive(run))) {
    return refuse(
      "run_going",
      "A background price run is working on this update. Stop it, or wait for it to finish, first.",
    );
  }
  // Creating needs its own Approval row. The approvals to send prices and
  // to hide listings do not cover it.
  if ((await approvedCreateApprovalId(update.id)) == null) {
    return refuse(
      "no_create_approval",
      "Creating this update's new products has not been approved. Ask for approval on this page; it is decided on the Approvals page.",
    );
  }
  const marker = await supplierMarkerToWrite(update);
  if (!marker) {
    return refuse(
      "no_marker",
      "This update has no supplier marker to give its new products, so the next sheet could not tell them for this supplier's. Nothing was created.",
    );
  }
  const resolved = await resolveStoreCredentials(update.storeId);
  if (!resolved.ok) return refuse("no_store_connection", resolved.reason);

  // Read before the lease is taken, so a failure here leaves none held.
  const twins = await loadTwinIndex(update.storeId);

  const now = new Date();
  const until = new Date(now.getTime() + SEND_LEASE_MS);
  const leased = await prisma.supplierPriceUpdate.updateMany({
    where: {
      id: update.id,
      status: "approved",
      OR: [{ sendLeaseUntil: null }, { sendLeaseUntil: { lt: now } }],
    },
    data: { sendLeaseUntil: until },
  });
  if (leased.count !== 1) {
    return refuse(
      "batch_running",
      "Another batch for this update is still running. Wait for it to finish, then look at the counts again.",
    );
  }
  // The store's categories as the catalogue sync last read them: a new
  // product is filed under one of these, by the store's own id for it.
  const categories = await prisma.category.findMany({
    where: { storeId: update.storeId, sourceSystem: "bigcommerce" },
    select: {
      sourceSystem: true,
      sourceId: true,
      name: true,
      isActive: true,
      parentCategoryId: true,
    },
  });
  return {
    storeId: update.storeId,
    credentials: resolved.credentials,
    lease: { until },
    marker,
    categories,
    twins,
  };
}

/** Read before every write: the flags, the update's status, and the lease. */
async function stillAllowed(args: CreateBatchArgs, lease: Lease): Promise<string | null> {
  const off = await flagsBlockingSupplierProductCreate();
  if (off.length > 0) {
    return `Creating products was switched off while this batch ran (${off.join(", ")}). Nothing further was created.`;
  }
  const until = new Date(Date.now() + SEND_LEASE_MS);
  const held = await prisma.supplierPriceUpdate.updateMany({
    where: { id: args.updateId, status: "approved", sendLeaseUntil: lease.until },
    data: { sendLeaseUntil: until },
  });
  if (held.count !== 1) {
    return "This update was cancelled, or another batch took it over, while this batch ran. Nothing further was created.";
  }
  lease.until = until;
  return null;
}

async function closeBatch(updateId: string, lease: Lease): Promise<void> {
  await prisma.supplierPriceUpdate.updateMany({
    where: { id: updateId, sendLeaseUntil: lease.until },
    data: { sendLeaseUntil: null },
  });
}

const clampBatch = (size: number): number =>
  Number.isInteger(size) && size > 0 ? Math.min(size, MAX_CREATE_BATCH) : 0;

const rejected = (status: number | "network" | "shape"): boolean =>
  typeof status === "number" && CREATE_REJECTION_STATUSES.includes(status);

const responseStatus = (outcome: ProductCreateOutcome): string =>
  outcome.ok ? "200" : String(outcome.status);

const asJson = (value: unknown): Prisma.InputJsonValue | undefined =>
  value == null ? undefined : (JSON.parse(JSON.stringify(value)) as Prisma.InputJsonValue);

const amount = (value: Prisma.Decimal | null): number | null =>
  value == null ? null : Number(value);

const sameSku = (a: string | null, b: string): boolean =>
  a != null && a.trim().toLowerCase() === b.trim().toLowerCase();

const LINE_SELECT = {
  id: true,
  sku: true,
  productName: true,
  proposedPrice: true,
  costPrice: true,
  heavyFee: true,
  upc: true,
  manufacturer: true,
  sheetDetails: true,
  sendStatus: true,
} as const;

type Asked = { id: string; sku: string; name: string; binPickingNumber: string };

/**
 * Whether the store holds, under this SKU, the product one of our attempts
 * asked for. "ours" carries the store's id for it; "theirs" is any other
 * listing under the SKU; "none" is the store saying it has no such SKU.
 */
async function lookForSku(
  credentials: StoreCredentials,
  sku: string,
  asked: Asked | null,
): Promise<
  | { found: "none" }
  | { found: "ours"; productId: string }
  | { found: "perhaps"; productId: string }
  | { found: "theirs" }
  | { found: "unreadable"; status: number | "network" | "shape" }
> {
  const listed = await findStoreListingsBySku({ credentials, sku });
  if (!listed.ok) return { found: "unreadable", status: listed.status };
  if (listed.matches.length === 0) return { found: "none" };
  const productIds = [...new Set(listed.matches.map((match) => match.productId))];
  if (asked == null || productIds.length !== 1) return { found: "theirs" };
  const read = await readDraftListing({ credentials, productId: productIds[0]! });
  if (!read.ok) return { found: "unreadable", status: read.status };
  if (isOurDraft(read.listing, asked)) return { found: "ours", productId: read.listing.id };
  return mayBeOurDraft(read.listing, asked)
    ? { found: "perhaps", productId: read.listing.id }
    : { found: "theirs" };
}

/**
 * Creates the next new products of an approved update: at most `batchSize`,
 * and for at most the time budget.
 */
export async function createSupplierProductsBatch(
  args: CreateBatchArgs,
): Promise<CreateBatchResult> {
  const size = clampBatch(args.batchSize);
  if (size === 0) throw new PricingValidationError("Choose how many products to create.");
  const opened = await openBatch(args);
  const now = args.now ?? Date.now;
  const began = now();
  const result = emptyResult();
  const stop = (kind: CreateStopKind, message: string) => {
    result.stopKind = kind;
    result.stopped = message;
  };

  try {
    const base = createLinesWhere(args.updateId);
    // Lines whose last attempt is unsettled come first: the store is asked
    // about each again before anything new is created. Then those never
    // tried, then those that failed, least recently tried first.
    const unsettled = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: "queued" },
      orderBy: [{ sku: "asc" }, { id: "asc" }],
      take: size,
      select: LINE_SELECT,
    });
    const fresh = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: null },
      orderBy: [{ sku: "asc" }, { id: "asc" }],
      take: Math.max(0, size - unsettled.length),
      select: LINE_SELECT,
    });
    const again = await prisma.supplierPriceUpdateItem.findMany({
      where: { ...base, sendStatus: "failed" },
      orderBy: [{ sendTriedAt: { sort: "asc", nulls: "first" } }, { id: "asc" }],
      take: Math.max(0, size - unsettled.length - fresh.length),
      select: LINE_SELECT,
    });

    let rejections = 0;
    let readFailures = 0;
    for (const line of [...unsettled, ...fresh, ...again]) {
      if (now() - began > CREATE_TIME_BUDGET_MS) {
        stop("time_limit", "This batch ran out of time. Press again to carry on.");
        break;
      }
      // Held on every line, not only before a write: a batch may now run for
      // minutes, and a long stretch of lines that end without a write (the
      // store already has the SKU, say) would otherwise let the lease lapse
      // and a second batch start beside this one.
      const lost = await stillAllowed(args, opened.lease);
      if (lost) {
        stop("store", lost);
        break;
      }
      result.attempted += 1;
      const mark = (
        sendStatus: "refused" | "failed" | "queued" | "sent",
        sendNote: string | null,
      ) =>
        prisma.supplierPriceUpdateItem.update({
          where: { id: line.id },
          data: {
            sendStatus,
            sendNote,
            sendTriedAt: new Date(),
            ...(sendStatus === "sent" ? { sentAt: new Date() } : {}),
          },
        });
      const closeOpen = (reason: string) =>
        prisma.supplierProductCreateLog.updateMany({
          where: { supplierPriceUpdateItemId: line.id, status: "queued" },
          data: { status: "failed", reason, completedAt: new Date() },
        });
      const landed = async (logId: string, productId: string) => {
        await prisma.supplierProductCreateLog.update({
          where: { id: logId },
          data: {
            status: "sent",
            reason: CREATE_LANDED_REASON,
            bigcommerceProductId: productId,
            completedAt: new Date(),
          },
        });
        await mark("sent", null);
        result.alreadyThere += 1;
      };

      // A product the store was not clearly heard to create stays on the
      // line, queued, with the store's id for a person to look at.
      const perhaps = async (logId: string, productId: string, extra: object = {}) => {
        await prisma.supplierProductCreateLog.update({
          where: { id: logId },
          data: {
            status: "queued",
            reason: CREATE_MAYBE_OURS,
            bigcommerceProductId: productId,
            ...extra,
          },
        });
        await mark("queued", CREATE_MAYBE_OURS);
        result.failed += 1;
      };

      // The latest attempt on this line, if it could have reached the store
      // without this side knowing: a product the store now holds under the
      // SKU is ours only if it is what that attempt asked for. An attempt
      // the store plainly refused claims nothing.
      const last = await prisma.supplierProductCreateLog.findFirst({
        where: { supplierPriceUpdateItemId: line.id },
        orderBy: [{ createdAt: "desc" }, { id: "desc" }],
        select: {
          id: true,
          sku: true,
          name: true,
          binPickingNumber: true,
          status: true,
          reason: true,
        },
      });
      const latest = last != null && attemptMayHaveLanded(last) ? last : null;

      // The store is asked before anything else: its answer, not the
      // Command Center's copy of the catalogue, says whether the SKU is free.
      const looked = await lookForSku(opened.credentials, line.sku, latest);
      if (looked.found === "unreadable") {
        if (looked.status === 429) {
          // The store said nothing about this line: it keeps its place.
          result.attempted -= 1;
          stop(
            "rate_limited",
            "The store asked for fewer requests. Wait a minute, then press again.",
          );
          break;
        }
        // An unsettled line that cannot be read stays unsettled.
        if (line.sendStatus !== "queued") await mark("failed", "read_failed");
        result.failed += 1;
        readFailures += 1;
        if (readFailures >= MAX_CONSECUTIVE_CREATE_FAILURES) {
          stop(
            "store",
            "The store could not be read several times running. Nothing further was tried.",
          );
          break;
        }
        continue;
      }
      readFailures = 0;
      if (looked.found === "ours" && latest) {
        // An earlier attempt created it after all. Other attempts on the
        // line that were left open created nothing.
        await prisma.supplierProductCreateLog.updateMany({
          where: { supplierPriceUpdateItemId: line.id, status: "queued", id: { not: latest.id } },
          data: { status: "failed", reason: CREATE_NOT_LANDED_REASON, completedAt: new Date() },
        });
        await landed(latest.id, looked.productId);
        continue;
      }
      if (looked.found === "perhaps" && latest) {
        // A hidden draft with our marker, under another name. Neither
        // claimed nor disowned: other open attempts created nothing, and
        // this one keeps the store's id for a person.
        await prisma.supplierProductCreateLog.updateMany({
          where: { supplierPriceUpdateItemId: line.id, status: "queued", id: { not: latest.id } },
          data: { status: "failed", reason: CREATE_NOT_LANDED_REASON, completedAt: new Date() },
        });
        await perhaps(latest.id, looked.productId);
        continue;
      }
      if (looked.found !== "none") {
        // The store has a listing under this SKU that is not our draft. It
        // is left exactly as it is: nothing is created and nothing written.
        await closeOpen("sku_already_in_store");
        await mark("refused", "sku_already_in_store");
        result.refused += 1;
        continue;
      }
      // The store has no such SKU: an attempt left open did not land.
      await closeOpen(CREATE_NOT_LANDED_REASON);

      // The store lists the product under another way of writing the SKU
      // ("A3M 1527-0" for the sheet's "3M 1527-0"): creating it would make a
      // second listing of one product.
      if (twinsOf(opened.twins, line.sku).length > 0) {
        await mark("refused", "similar_sku_in_store");
        result.refused += 1;
        continue;
      }

      const built = buildDraft(
        {
          sku: line.sku,
          productName: line.productName,
          proposedPrice: amount(line.proposedPrice),
          costPrice: amount(line.costPrice),
          heavyFee: amount(line.heavyFee),
          upc: line.upc,
          manufacturer: line.manufacturer,
          categoryId:
            chooseCategory(supplierCategoryOf(line.sheetDetails), opened.categories)?.id ?? null,
        },
        opened.marker,
      );
      if (!built.ok) {
        await mark("refused", built.reason);
        result.refused += 1;
        continue;
      }
      const draft = built.draft;

      const blocked = await stillAllowed(args, opened.lease);
      if (blocked) {
        result.attempted -= 1;
        stop("store", blocked);
        break;
      }
      // The row goes in before the request: what was asked for is on record
      // whatever happens to the answer.
      const log = await prisma.supplierProductCreateLog.create({
        data: {
          supplierPriceUpdateId: args.updateId,
          supplierPriceUpdateItemId: line.id,
          storeId: opened.storeId,
          sku: draft.sku,
          name: draft.name,
          binPickingNumber: draft.binPickingNumber,
          price: draft.price,
          status: "queued",
          requestPayload: buildProductCreateRequestPayload(draft),
          actorUserId: args.actorUserId,
        },
        select: { id: true },
      });
      await mark("queued", null);
      const wrote = await createBigCommerceDraftProduct({
        credentials: opened.credentials,
        draft,
      });
      const answered = {
        responseStatus: responseStatus(wrote),
        responseBody: asJson(wrote.response),
      };

      if (wrote.ok && wrote.created.id != null && sameSku(wrote.created.sku, draft.sku)) {
        // The store says the product exists. Whether it also says it is
        // hidden decides if the batch may go on.
        const hidden = confirmedHidden(wrote.created);
        const note = hidden ? null : CREATE_NOT_CONFIRMED_HIDDEN;
        await prisma.supplierProductCreateLog.update({
          where: { id: log.id },
          data: {
            status: "sent",
            reason: note,
            bigcommerceProductId: wrote.created.id,
            completedAt: new Date(),
            ...answered,
            // Created with a category: nothing is left for the filing step.
            ...(draft.categoryId === null
              ? {}
              : {
                  categoryState: "filed",
                  categoryId: String(draft.categoryId),
                  categoryFiledAt: new Date(),
                }),
          },
        });
        await mark("sent", note);
        result.created += 1;
        rejections = 0;
        if (!hidden) {
          stop(
            "unclear",
            `The store created the product for SKU ${draft.sku} and did not confirm that it is hidden and not purchasable. Look at it in BigCommerce now. Nothing further was created.`,
          );
          break;
        }
        continue;
      }
      if (!wrote.ok && wrote.status === 429) {
        await prisma.supplierProductCreateLog.update({
          where: { id: log.id },
          data: { status: "failed", reason: "store_busy", completedAt: new Date(), ...answered },
        });
        await mark("failed", "store_busy");
        result.failed += 1;
        stop(
          "rate_limited",
          "The store asked for fewer requests. Wait a minute, then press again.",
        );
        break;
      }
      if (!wrote.ok && (wrote.status === 401 || wrote.status === 403)) {
        // Refused outright: nothing was created, and nothing will be until
        // the store's API account is allowed to create products.
        await prisma.supplierProductCreateLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            reason: CREATE_ACCESS_REFUSED,
            completedAt: new Date(),
            ...answered,
          },
        });
        await mark("failed", CREATE_ACCESS_REFUSED);
        result.failed += 1;
        stop(
          "store",
          "The store refused the request: its API account may not be allowed to create products. Nothing was created and nothing further was tried.",
        );
        break;
      }
      if (!wrote.ok && (rejected(wrote.status) || wrote.status === "shape")) {
        // The store said no and created nothing. One case is ours all the
        // same: a conflict because an earlier attempt, judged lost, had
        // created the product in the meantime. The store is asked.
        if (wrote.status === 409) {
          const again = await lookForSku(opened.credentials, draft.sku, {
            id: log.id,
            sku: draft.sku,
            name: draft.name,
            binPickingNumber: draft.binPickingNumber,
          });
          if (again.found === "ours") {
            await prisma.supplierProductCreateLog.update({
              where: { id: log.id },
              data: answered,
            });
            await landed(log.id, again.productId);
            rejections = 0;
            continue;
          }
          if (again.found === "perhaps") {
            await perhaps(log.id, again.productId, answered);
            continue;
          }
          if (again.found === "unreadable") {
            // The conflict may be our own earlier product, and the store
            // could not be asked. Not refused: the line stays unsettled and
            // the next press asks again.
            await prisma.supplierProductCreateLog.update({
              where: { id: log.id },
              data: { reason: CREATE_UNKNOWN_REASON, ...answered },
            });
            await mark("queued", CREATE_UNKNOWN_REASON);
            result.failed += 1;
            stop(
              "unclear",
              "The store reported a conflict for one product and could not then be read, so it is not known whether an earlier attempt created it. Wait a few minutes; the next press asks the store about that SKU first.",
            );
            break;
          }
        }
        if (draft.categoryId !== null && /categor/i.test(storeMessage(wrote.response))) {
          // The store refused the category it was given: one it has removed
          // since the last catalogue sync, most likely. Nothing is wrong with
          // the line, and every other line of that category would be refused
          // the same way, so the batch stops here and the line is tried again.
          await prisma.supplierProductCreateLog.update({
            where: { id: log.id },
            data: {
              status: "failed",
              reason: CREATE_CATEGORY_REFUSED,
              completedAt: new Date(),
              ...answered,
            },
          });
          await mark("failed", CREATE_CATEGORY_REFUSED);
          result.failed += 1;
          stop(
            "store",
            "The store refused the category a product was to be filed under. Nothing further was tried. Run a catalogue sync so the store's categories are up to date, then press again.",
          );
          break;
        }
        await prisma.supplierProductCreateLog.update({
          where: { id: log.id },
          data: {
            status: "failed",
            reason: "store_rejected",
            completedAt: new Date(),
            ...answered,
          },
        });
        // Left for a person: the same request would be refused again.
        await mark("refused", "store_rejected");
        result.refused += 1;
        rejections += 1;
        if (rejections >= MAX_CONSECUTIVE_CREATE_FAILURES) {
          stop(
            "rejections",
            "The store rejected several products running. Nothing further was tried; look at what it said for the lines left for a person.",
          );
          break;
        }
        continue;
      }
      // No clear answer: the product may or may not exist. The row stays
      // open and the store is asked about the SKU before anything else.
      await prisma.supplierProductCreateLog.update({
        where: { id: log.id },
        data: { reason: CREATE_UNKNOWN_REASON, ...answered },
      });
      await mark("queued", CREATE_UNKNOWN_REASON);
      result.failed += 1;
      stop(
        "unclear",
        "The store did not answer clearly for one product, so it is not known whether it was created. Wait a few minutes; the next press asks the store about that SKU first.",
      );
      break;
    }
  } finally {
    await closeBatch(args.updateId, opened.lease);
  }

  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_product_create_batch",
    entityType: "SupplierPriceUpdate",
    entityId: args.updateId,
    afterData: { ...result },
  });
  return result;
}
