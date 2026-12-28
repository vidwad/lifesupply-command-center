/**
 * Whether a background run of the supplier price send is still going.
 *
 * Kept apart from run.ts so that the page can ask without loading the module
 * that starts runs and, through it, the one that writes to a store. Pure: no
 * database, no request.
 */

/** A run not heard from for this long has died with its worker. */
export const RUN_STALE_MS = 5 * 60 * 1000;

export const ACTIVE_RUN_STATUSES = ["queued", "running"] as const;

/** Queued or running, and heard from lately. */
export function runIsLive(
  run: { status: string; startedAt: Date; heartbeatAt: Date | null },
  now: Date = new Date(),
): boolean {
  if (!(ACTIVE_RUN_STATUSES as readonly string[]).includes(run.status)) return false;
  const last = run.heartbeatAt ?? run.startedAt;
  return now.getTime() - last.getTime() < RUN_STALE_MS;
}
