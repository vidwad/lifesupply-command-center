/**
 * Whether a background run of the supplier price send is still going, and
 * when one may be started.
 *
 * Kept apart from run.ts so that the page, and the batch code, can ask
 * without loading the module that starts runs. Pure: no database, no
 * request.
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

/**
 * The nightly syncs run between 06:30 and 09:30 UTC and share the store's
 * request limit with a run. No run is started in that window, and one that
 * is going stops as it begins.
 */
export function inNightlySyncWindow(at: Date): boolean {
  const minutes = at.getUTCHours() * 60 + at.getUTCMinutes();
  return minutes >= 6 * 60 + 30 && minutes < 9 * 60 + 30;
}
