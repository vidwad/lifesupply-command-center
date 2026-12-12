/**
 * The reads behind the unreturned-orders survey (DAT-01t) and the order
 * retirement (DAT-01q), shared so both ask the same question the same way:
 * which of a store's orders did its latest successful full walk not return,
 * and what does the store say when asked for each by id.
 *
 * READ-ONLY. Bounded database selects and GETs of `/v2/orders/{id}`, one at a
 * time. The pure classification lives in `unreturned-orders.ts`; the only
 * writer of an order's retirement is `services/orders/order-retirement.ts`.
 */
import { prisma } from "@/server/db/client";
import {
  BC_BASE,
  resolveStoreCredentials,
} from "@/server/integrations/bigcommerce/store-credentials";
import { LIVE_ORDER_WHERE } from "@/server/services/orders/sale-rule";

import {
  copyKey,
  copyKeys,
  readingFromResponse,
  type Candidate,
  type StoreReading,
} from "./unreturned-orders";

/** The store's latest successful full orders walk, the evidence of absence. */
export type FullOrderWalk = {
  syncLogId: string;
  startedAt: Date;
  /** Orders the walk could not store; a success has none. */
  recordsFailed: number;
  /** Orders the walk's list returned, from the sync log; null when not recorded. */
  ordersScanned: number | null;
};

/**
 * A full walk upserts every order its list returns and records success only
 * when none failed, so a live row last written before the walk began was not
 * in the list. Partial and failed walks are never evidence.
 */
export async function latestFullOrderWalk(storeId: string): Promise<FullOrderWalk | null> {
  const walk = await prisma.integrationSyncLog.findFirst({
    where: {
      syncType: "orders.full",
      status: "success",
      integrationConnection: { integrationType: "bigcommerce", storeId },
    },
    orderBy: { startedAt: "desc" },
    select: { id: true, startedAt: true, recordsFailed: true, metadata: true },
  });
  if (!walk) return null;
  const scanned =
    walk.metadata && typeof walk.metadata === "object" && !Array.isArray(walk.metadata)
      ? (walk.metadata as Record<string, unknown>).ordersScanned
      : undefined;
  return {
    syncLogId: walk.id,
    startedAt: walk.startedAt,
    recordsFailed: walk.recordsFailed,
    ordersScanned: typeof scanned === "number" && Number.isFinite(scanned) ? scanned : null,
  };
}

/** The live rows last written before the walk began: the candidate filter. */
function candidateWhere(storeId: string, walkStartedAt: Date) {
  return {
    storeId,
    sourceSystem: "bigcommerce",
    ...LIVE_ORDER_WHERE,
    updatedAt: { lt: walkStartedAt },
  };
}

/** How many candidates there are, whatever a `limit` takes of them. */
export async function countUnreturnedCandidates(
  storeId: string,
  walkStartedAt: Date,
): Promise<number> {
  return prisma.order.count({ where: candidateWhere(storeId, walkStartedAt) });
}

/** A candidate with the customer it is linked to, for the lifetime recompute. */
export type CandidateRow = Candidate & { customerId: string | null };

/**
 * The store's live BigCommerce orders last written before the walk began,
 * oldest first, with whether each copies another store's order. Already
 * retired rows are not candidates. Served by `(storeId, orderDate)`; the
 * copy lookups by the store-scoped unique key, one store at a time.
 */
export async function selectUnreturnedCandidates(args: {
  storeId: string;
  walkStartedAt: Date;
  otherStoreIds: readonly string[];
  limit?: number | null;
}): Promise<CandidateRow[]> {
  const rows = await prisma.order.findMany({
    where: candidateWhere(args.storeId, args.walkStartedAt),
    orderBy: { orderDate: "asc" },
    take: args.limit ?? undefined,
    select: {
      id: true,
      sourceId: true,
      orderDate: true,
      grandTotal: true,
      status: true,
      paymentStatus: true,
      customerId: true,
    },
  });
  const ids = rows.map((r) => r.sourceId).filter((s): s is string => Boolean(s));
  // One equality lookup per other store, so each is served by the
  // store-scoped unique key rather than a whole-table scan.
  const others: { sourceId: string | null; orderDate: Date; grandTotal: { toString(): string } }[] =
    [];
  for (const otherId of ids.length ? args.otherStoreIds : []) {
    others.push(
      ...(await prisma.order.findMany({
        where: { storeId: otherId, sourceSystem: "bigcommerce", sourceId: { in: ids } },
        select: { sourceId: true, orderDate: true, grandTotal: true },
      })),
    );
  }
  const copies = copyKeys(others.map((o) => ({ ...o, grandTotal: o.grandTotal.toString() })));

  return rows
    .filter((r) => r.sourceId)
    .map((r) => ({
      id: r.id,
      sourceId: r.sourceId as string,
      orderDate: r.orderDate,
      status: r.status,
      paymentStatus: r.paymentStatus,
      customerId: r.customerId,
      customerLinked: r.customerId !== null,
      copyOfOtherStore: copies.has(
        copyKey(r.sourceId as string, r.orderDate, r.grandTotal.toString()),
      ),
    }));
}

/**
 * The positive control: the store's newest live BigCommerce order that the
 * walk (or a later sync) wrote. The store must return it before any 404 is
 * believed. Served by `(storeId, orderDate)`, newest first.
 */
export async function latestWalkedOrder(
  storeId: string,
  walkStartedAt: Date,
): Promise<{ sourceId: string; orderDate: Date } | null> {
  const row = await prisma.order.findFirst({
    where: {
      storeId,
      sourceSystem: "bigcommerce",
      ...LIVE_ORDER_WHERE,
      sourceId: { not: null },
      updatedAt: { gte: walkStartedAt },
    },
    orderBy: { orderDate: "desc" },
    select: { sourceId: true, orderDate: true },
  });
  return row?.sourceId ? { sourceId: row.sourceId, orderDate: row.orderDate } : null;
}

/** Asks the store for one order by its BigCommerce id. */
export type StoreOrderReader = (sourceId: string) => Promise<StoreReading>;

/** GET `/v2/orders/{id}` with one retry after a 429. Never throws. */
export async function readStoreOrder(
  storeHash: string,
  apiToken: string,
  sourceId: string,
): Promise<StoreReading> {
  const url = `${BC_BASE}/stores/${encodeURIComponent(storeHash)}/v2/orders/${encodeURIComponent(sourceId)}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        headers: { "X-Auth-Token": apiToken, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return readingFromResponse("network", "");
    }
    if (res.status === 429 && attempt === 0) {
      const waitMs = Number(res.headers.get("X-Rate-Limit-Time-Reset-Ms") ?? "5000");
      await new Promise((r) => setTimeout(r, Math.min(Math.max(waitMs, 1000), 30_000)));
      continue;
    }
    return readingFromResponse(res.status, await res.text());
  }
  return { kind: "failed", status: 429 };
}

/** A reader bound to the store's own credentials, or why there is none. */
export async function storeOrderReader(
  storeId: string,
): Promise<{ ok: true; read: StoreOrderReader } | { ok: false; reason: string }> {
  const outcome = await resolveStoreCredentials(storeId);
  if (!outcome.ok) return { ok: false, reason: outcome.reason };
  const { storeHash, apiToken } = outcome.credentials;
  return { ok: true, read: (sourceId) => readStoreOrder(storeHash, apiToken, sourceId) };
}
