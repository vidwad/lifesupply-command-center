/**
 * Nightly incremental BigCommerce syncs (DAT-01c, December 10, 2026).
 *
 * Until now every sync was started by a person from the Admin page, so the
 * order data went weeks without a refresh. The owner authorised the recovery
 * runs (a customers full sync and the relink) and the program's DAT-POL-4
 * recommendation follows them with nightly incrementals. This module is the
 * schedule's dispatch: for one entity it queues an incremental run per
 * mapped store through the same `dispatchBigCommerceSync` the Admin buttons
 * use, so each run gets its sync-log row (the per-entity watermark reads it)
 * and the worker runs it.
 *
 * Guard: a store whose run of the same entity (full or incremental) is still
 * marked running within the last six hours is skipped with a reason, so a
 * long full sync is never overlapped. Reads only from BigCommerce through the
 * existing sync functions; writes nothing to it.
 */
import { prisma } from "@/server/db/client";
import { writeAudit } from "@/server/audit";
import { SyncStatus } from "@prisma/client";

import { dispatchBigCommerceSync, type DispatchedJob } from "./bigcommerce-dispatch";
import { STUCK_SYNC_THRESHOLD_MS } from "./stuck-syncs";

export type ScheduledEntity = "products" | "customers" | "orders";

/** The guard window is the stuck-sync threshold: past it a running row is stuck, not live. */
export const RUNNING_GUARD_HOURS = STUCK_SYNC_THRESHOLD_MS / 3_600_000;

/**
 * Orders wait for tonight's customers run so new orders link to new accounts:
 * the orders run reads its customer map once, at its start, and an order
 * whose customer is not in it stays unlinked until a manual relink. The wait
 * is bounded; after it the orders run goes ahead and the audit row says so.
 */
export const ORDERS_WAIT_FOR_CUSTOMERS = { checks: 6, intervalMinutes: 10 } as const;

/** The UTC cron for each entity: products first, customers next, orders last so new orders link to new accounts. */
export const NIGHTLY_CRONS: Record<ScheduledEntity, string> = {
  products: "10 7 * * *",
  customers: "40 7 * * *",
  orders: "10 8 * * *",
};

export type RunningRow = { integrationConnectionId: string; syncType: string; startedAt: Date };

/** Pure: which connections to skip because a run of this entity is still running. */
export function runningSkips(
  entity: ScheduledEntity,
  rows: readonly RunningRow[],
  now: Date,
  guardHours = RUNNING_GUARD_HOURS,
): Map<string, string> {
  const since = now.getTime() - guardHours * 3_600_000;
  const skips = new Map<string, string>();
  for (const row of rows) {
    if (!row.syncType.startsWith(`${entity}.`)) continue;
    if (row.startedAt.getTime() < since) continue;
    skips.set(
      row.integrationConnectionId,
      `a ${row.syncType} run started ${row.startedAt.toISOString()} is still marked running`,
    );
  }
  return skips;
}

/** True while a customers run on any store is still marked running inside the guard window. */
export async function customersRunStillRunning(now = new Date()): Promise<boolean> {
  const count = await prisma.integrationSyncLog.count({
    where: {
      status: SyncStatus.running,
      syncType: { in: ["customers.full", "customers.incremental"] },
      startedAt: { gte: new Date(now.getTime() - RUNNING_GUARD_HOURS * 3_600_000) },
    },
  });
  return count > 0;
}

/** Queues tonight's incremental for one entity across every mapped store. */
export async function dispatchScheduledIncremental(
  entity: ScheduledEntity,
  now = new Date(),
  note: string | null = null,
): Promise<DispatchedJob[]> {
  const running = await prisma.integrationSyncLog.findMany({
    where: {
      status: SyncStatus.running,
      syncType: { in: [`${entity}.full`, `${entity}.incremental`] },
      startedAt: { gte: new Date(now.getTime() - RUNNING_GUARD_HOURS * 3_600_000) },
    },
    select: { integrationConnectionId: true, syncType: true, startedAt: true },
  });
  const jobs = await dispatchBigCommerceSync({
    entity,
    mode: "incremental",
    actorUserId: null,
    skipConnections: runningSkips(entity, running, now),
  });
  await writeAudit({
    actorUserId: null,
    action: "sync.bigcommerce.scheduled_dispatch",
    entityType: "integration_sync_log",
    afterData: {
      entity,
      mode: "incremental",
      note,
      jobs: jobs.map((j) => ({
        status: j.status,
        storeId: j.storeId,
        syncLogId: j.syncLogId,
        reason: j.reason ?? null,
      })),
    },
  });
  return jobs;
}
