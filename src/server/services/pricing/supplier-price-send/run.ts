/**
 * Background runs of the supplier price send: the same batches a person can
 * press on the page, worked through one after another on the worker until
 * the update is done or something needs a person.
 *
 * Owner decision, December 27, 2026: the send may run in the background, as
 * the catalogue sync does, when a person starts it. This is the one place
 * where a price write does not happen inside the request of the person who
 * asked for it, so what it may and may not do is narrow:
 *
 *   - A run is started by a person holding the write permission, from an
 *     approved update that has its approval to send. Nothing here is
 *     scheduled, and nothing starts a run but `startSupplierPriceRun`.
 *   - A run does nothing a pressed batch cannot. It calls the same
 *     `sendSupplierPriceBatch` and `rollbackSupplierPriceBatch`, so every
 *     gate, every per-line check, the log row before each request, the lease
 *     and the re-check before every write apply unchanged.
 *   - It acts as the person who started it, and reads that person's
 *     permissions again before every batch: a permission taken away stops
 *     the run at the next batch.
 *   - It carries on only when a batch ended for want of time or lines. It
 *     waits and tries again, a bounded number of times, when the store asks
 *     it to slow down. On anything else (an unclear answer, rejections in a
 *     row, the store unreadable, a switch turned off, the update cancelled)
 *     it stops and says why, and a person decides.
 *   - It tries a line the store rejected, or could not be read for, at most
 *     once: only lines last tried before the run began are tried again. So
 *     a run always ends, and never sends the same refused price twice.
 *   - A person can stop it from the page; it stops before its next batch.
 *     A run that has been closed, by a person or as dead, writes nothing
 *     more: it reads its own row before every batch.
 *   - One run at a time in the whole environment, and none during the
 *     nightly sync window, which shares the store's request limit.
 *   - It lasts ninety minutes at most, inside the job system's limit for one
 *     invocation; a person starts another to continue.
 *   - If the worker restarts mid-run the run simply ends where it was. Each
 *     line's state is in the database, so a new run picks up from there;
 *     the page shows a run whose heartbeat has gone quiet as stalled.
 *
 * This module has no client for the store. It reaches one only through the
 * two batch functions.
 */
import { mayChangeWorkOf } from "@/server/services/super-admin";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { inngest } from "@/server/inngest/client";
import { logger } from "@/server/logger";
import { loadCurrentPermissions } from "@/server/services/product-studio/autopilot-publish";

import { PricingValidationError } from "../validation";
import { approvedSendApprovalId } from "./approval";
import { SEND_PERMISSION } from "./rules";
import { ACTIVE_RUN_STATUSES, inNightlySyncWindow, RUN_STALE_MS, runIsLive } from "./run-state";
import { rollbackSupplierPriceBatch, sendSupplierPriceBatch, type BatchResult } from "./send";
import { flagsBlockingSupplierPriceSend, rollbackEligibleWhere } from "./send-read";

export const SUPPLIER_PRICE_RUN_EVENT = "pricing/supplier-price-send.run";

export type RunKind = "send" | "rollback";

/** Lines a run takes at a time: small, so a stop is heard soon. */
export const RUN_BATCH_SIZE = 25;
/** The wait before each line, to stay inside the store's request limits. */
export const RUN_PAUSE_MS = 400;
/** How long a run waits when the store asks it to slow down. */
export const RUN_RATE_LIMIT_WAIT_MS = 30_000;
/** How many times in a row it will wait like that before stopping. */
export const RUN_MAX_RATE_LIMIT_WAITS = 5;
/** The most batches one run works through; a new run continues after that. */
export const RUN_MAX_BATCHES = 2_000;
/**
 * The longest one run goes on. The job system allows one invocation two
 * hours; a run stops well inside that and a person starts another.
 */
export const RUN_MAX_MS = 90 * 60 * 1000;

const ACTIVE = ACTIVE_RUN_STATUSES;

const NIGHTLY_MESSAGE =
  "The nightly syncs run between 06:30 and 09:30 UTC and share the store's request limit. Start a run outside that window.";

/**
 * Starts a background run for an update. The checks here are the same the
 * first batch will make; they are made now so that a person is told at once
 * instead of finding a run that stopped at its first step.
 */
export async function startSupplierPriceRun(args: {
  updateId: string;
  kind: RunKind;
  actorUserId: string;
  actorPermissions: readonly string[];
  now?: Date;
}): Promise<{ runId: string }> {
  const at = args.now ?? new Date();
  const refuse = async (reason: string, message: string): Promise<never> => {
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "pricing.supplier_price_run_refused",
      entityType: "SupplierPriceUpdate",
      entityId: args.updateId,
      afterData: { kind: args.kind, reason },
    });
    throw new PricingValidationError(message);
  };
  if (!args.actorPermissions.includes(SEND_PERMISSION)) {
    return refuse(
      "missing_permission",
      "You do not have permission to write prices to BigCommerce. Approving an update does not grant it.",
    );
  }
  const off = await flagsBlockingSupplierPriceSend();
  if (off.length > 0) {
    return refuse(
      "flags_off",
      `Sending prices to a store is switched off (${off.join(", ")}). The switch is the owner's.`,
    );
  }
  if (inNightlySyncWindow(at)) return refuse("nightly_window", NIGHTLY_MESSAGE);
  const update = await prisma.supplierPriceUpdate.findUnique({
    where: { id: args.updateId },
    select: { id: true, status: true, approvedAt: true, createdById: true, approvedById: true },
  });
  if (!update) return refuse("not_found", "That price update no longer exists.");
  // No one starts what they may not stop (owner decision, 2026-12-31).
  if (!(await mayChangeWorkOf(args.actorPermissions, [update.createdById, update.approvedById]))) {
    return refuse(
      "super_admin_update",
      "A Super Admin created or approved this price update, so only a Super Admin can send it.",
    );
  }
  const allowed = args.kind === "send" ? ["approved"] : ["approved", "cancelled"];
  if (!allowed.includes(update.status) || update.approvedAt == null) {
    return refuse(
      "not_approved",
      args.kind === "send"
        ? `This price update is ${update.status}. Only an approved update can be sent to a store.`
        : `This price update is ${update.status}. Prices can be put back only for an update that was approved.`,
    );
  }
  if (args.kind === "send" && (await approvedSendApprovalId(update.id)) == null) {
    return refuse(
      "no_send_approval",
      "Sending this update to the store has not been approved. Ask for approval on this page; it is decided on the Approvals page.",
    );
  }
  // One run at a time, for any update: the worker takes them one after
  // another, and a second would sit unseen behind the first and begin when
  // nobody was watching.
  const going = await prisma.supplierPriceSendRun.findMany({
    where: { status: { in: [...ACTIVE] } },
    select: { id: true, status: true, startedAt: true, heartbeatAt: true },
  });
  if (going.some((run) => runIsLive(run, at))) {
    return refuse(
      "run_going",
      "A background run is already going, for this update or another. Stop it, or wait for it to finish.",
    );
  }
  // A run that died with its worker is closed before another begins.
  for (const dead of going) {
    await prisma.supplierPriceSendRun.updateMany({
      where: { id: dead.id, status: { in: [...ACTIVE] } },
      data: {
        status: "stopped",
        finishedAt: at,
        message: "This run was not heard from again; the worker was probably restarted.",
      },
    });
  }

  const run = await prisma.supplierPriceSendRun.create({
    data: {
      supplierPriceUpdateId: update.id,
      kind: args.kind,
      status: "queued",
      startedById: args.actorUserId,
      startedAt: at,
    },
    select: { id: true },
  });
  // Two presses at the same moment can both pass the check above. Looked at
  // again now that both rows exist, the one created first stands and the
  // other gives way before any event is sent.
  const queued = await prisma.supplierPriceSendRun.findMany({
    where: { status: { in: [...ACTIVE] } },
    orderBy: [{ startedAt: "asc" }, { id: "asc" }],
    select: { id: true },
  });
  if (queued[0]?.id !== run.id) {
    await prisma.supplierPriceSendRun.updateMany({
      where: { id: run.id, status: "queued" },
      data: { status: "stopped", finishedAt: at, message: "Another run was started first." },
    });
    return refuse(
      "run_going",
      "A background run is already going, for this update or another. Stop it, or wait for it to finish.",
    );
  }
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_run_started",
    entityType: "SupplierPriceUpdate",
    entityId: update.id,
    afterData: { runId: run.id, kind: args.kind },
  });
  try {
    await inngest.send({
      id: "supplier-price-run-" + run.id,
      name: SUPPLIER_PRICE_RUN_EVENT,
      data: { runId: run.id },
    });
  } catch (error) {
    // The worker was never told. The row is closed, so that it does not sit
    // as a run about to begin and keep another from being started.
    const closed = await prisma.supplierPriceSendRun.updateMany({
      where: { id: run.id, status: "queued" },
      data: {
        status: "stopped",
        finishedAt: new Date(),
        message: "The run could not be handed to the worker and did not begin.",
      },
    });
    logger.error({ runId: run.id, error }, "supplier price run could not be queued");
    // The call can fail after the worker was told all the same. If the row
    // was no longer waiting, the run may be going: say that, not "nothing".
    throw new PricingValidationError(
      closed.count === 1
        ? "The run could not be handed to the worker, so it did not begin. Nothing was sent. Try again in a moment."
        : "Handing the run to the worker reported an error, but the run may have begun. Look at the runs below before starting another.",
    );
  }
  return { runId: run.id };
}

/** Asks a going run to stop. It stops before its next batch. */
export async function requestStopSupplierPriceRun(args: {
  runId: string;
  actorUserId: string;
  actorPermissions: readonly string[];
}): Promise<void> {
  if (!args.actorPermissions.includes(SEND_PERMISSION)) {
    throw new PricingValidationError(
      "You do not have permission to write prices to BigCommerce, so you cannot stop a run either.",
    );
  }
  // A run a Super Admin started, or on a Super Admin's update, is stopped
  // only by a Super Admin (owner decision, 2026-12-31).
  const owners = await prisma.supplierPriceSendRun.findUnique({
    where: { id: args.runId },
    select: {
      startedById: true,
      update: { select: { createdById: true, approvedById: true } },
    },
  });
  if (
    owners &&
    !(await mayChangeWorkOf(args.actorPermissions, [
      owners.startedById,
      owners.update.createdById,
      owners.update.approvedById,
    ]))
  ) {
    throw new PricingValidationError(
      "A Super Admin started this run or owns its price update, so only a Super Admin can stop it.",
    );
  }
  const asked = await prisma.supplierPriceSendRun.updateMany({
    where: { id: args.runId, status: { in: [...ACTIVE] }, stopRequestedAt: null },
    data: { stopRequestedAt: new Date(), stopRequestedById: args.actorUserId },
  });
  if (asked.count !== 1) {
    throw new PricingValidationError("That run is not going, or has already been asked to stop.");
  }
  const run = await prisma.supplierPriceSendRun.findUnique({
    where: { id: args.runId },
    select: { supplierPriceUpdateId: true },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "pricing.supplier_price_run_stop_requested",
    entityType: "SupplierPriceUpdate",
    entityId: run?.supplierPriceUpdateId ?? args.runId,
    afterData: { runId: args.runId },
  });
}

type Totals = Pick<
  BatchResult,
  "attempted" | "written" | "alreadyThere" | "skipped" | "refused" | "failed"
>;

type Ended = { status: "completed" | "stopped"; message: string | null };

/**
 * Works a run through, batch after batch. Called by the worker's function
 * and by nothing else. `sleep` is the worker's to supply: this module keeps
 * no timers of its own.
 */
export async function executeSupplierPriceRun(
  runId: string,
  deps: { sleep: (ms: number) => Promise<void>; now?: () => number },
): Promise<Ended> {
  const now = deps.now ?? (() => Date.now());
  const began = now();
  // A run that waited too long to be taken up is not started: by now the
  // page has shown it as dead, and nobody is expecting it to begin.
  const waiting = await prisma.supplierPriceSendRun.findUnique({
    where: { id: runId },
    select: { status: true, startedAt: true },
  });
  if (waiting?.status === "queued" && began - waiting.startedAt.getTime() >= RUN_STALE_MS) {
    await prisma.supplierPriceSendRun.updateMany({
      where: { id: runId, status: "queued" },
      data: {
        status: "stopped",
        finishedAt: new Date(began),
        message: "This run waited too long to start and was not begun. Start another.",
      },
    });
    return { status: "stopped", message: "This run waited too long to start." };
  }
  // Only a queued run is taken up: a second delivery of the same event, or a
  // run already stopped, does nothing.
  const taken = await prisma.supplierPriceSendRun.updateMany({
    where: { id: runId, status: "queued" },
    data: { status: "running", heartbeatAt: new Date(began) },
  });
  if (taken.count !== 1)
    return { status: "stopped", message: "This run was not waiting to start." };
  const run = await prisma.supplierPriceSendRun.findUniqueOrThrow({
    where: { id: runId },
    select: { id: true, supplierPriceUpdateId: true, kind: true, startedById: true },
  });
  const kind: RunKind = run.kind === "rollback" ? "rollback" : "send";
  // One run at a time, checked again here: two starts at the very same
  // moment can each have thought itself first. Whichever is taken up while
  // another is alive gives way without touching the store.
  const others = await prisma.supplierPriceSendRun.findMany({
    where: { id: { not: run.id }, status: { in: [...ACTIVE] } },
    select: { status: true, startedAt: true, heartbeatAt: true },
  });
  if (others.some((other) => runIsLive(other, new Date(began)))) {
    await prisma.supplierPriceSendRun.updateMany({
      where: { id: run.id, status: "running" },
      data: {
        status: "stopped",
        finishedAt: new Date(began),
        message: "Another background run was already going, so this one did not begin.",
      },
    });
    return { status: "stopped", message: "Another background run was already going." };
  }
  const totals: Totals = {
    attempted: 0,
    written: 0,
    alreadyThere: 0,
    skipped: 0,
    refused: 0,
    failed: 0,
  };
  let batches = 0;
  let rateLimitWaits = 0;

  /**
   * Closes the run, if it is still this run's to close. A run that was
   * closed from outside (as dead, when another was started) is left as it
   * was found.
   */
  const finish = async (status: Ended["status"], message: string | null): Promise<Ended> => {
    const closed = await prisma.supplierPriceSendRun.updateMany({
      where: { id: run.id, status: "running" },
      data: {
        status,
        message,
        finishedAt: new Date(now()),
        heartbeatAt: new Date(now()),
        batches,
        ...totals,
      },
    });
    if (closed.count === 1) {
      await writeAudit({
        actorUserId: run.startedById,
        action: "pricing.supplier_price_run_finished",
        entityType: "SupplierPriceUpdate",
        entityId: run.supplierPriceUpdateId,
        afterData: { runId: run.id, kind, status, message, batches, ...totals },
      });
    }
    logger.info({ runId: run.id, kind, status, batches, ...totals }, "supplier price run finished");
    return { status, message };
  };

  try {
    for (;;) {
      const state = await prisma.supplierPriceSendRun.findUnique({
        where: { id: run.id },
        select: { status: true, stopRequestedAt: true },
      });
      // Closed from outside: write nothing more, and leave the row alone.
      if (state?.status !== "running") {
        return { status: "stopped", message: "This run was closed and has stopped." };
      }
      if (state.stopRequestedAt) return finish("stopped", "Stopped by a person.");
      if (batches >= RUN_MAX_BATCHES || now() - began > RUN_MAX_MS) {
        return finish("stopped", "This run reached its limit. Start another to continue.");
      }
      if (inNightlySyncWindow(new Date(now()))) {
        return finish("stopped", `${NIGHTLY_MESSAGE} This run stopped as the window began.`);
      }
      if (!run.startedById) {
        return finish("stopped", "The person who started this run is no longer on record.");
      }
      // The run acts as the person who started it, with the permissions that
      // person holds now, not the ones held when it began.
      const permissions = await loadCurrentPermissions(run.startedById);

      let result: BatchResult;
      try {
        const batch = kind === "send" ? sendSupplierPriceBatch : rollbackSupplierPriceBatch;
        result = await batch({
          updateId: run.supplierPriceUpdateId,
          actorUserId: run.startedById,
          actorPermissions: permissions,
          batchSize: RUN_BATCH_SIZE,
          pause: () => deps.sleep(RUN_PAUSE_MS),
          runId: run.id,
          // A line the store rejected, or could not be read for, is tried
          // again only if its last try was before this run: once a run.
          retryBefore: new Date(began),
        });
      } catch (error) {
        // A gate refused the batch: a switch off, the update cancelled, the
        // approval or the permission gone, another batch holding the update.
        if (error instanceof PricingValidationError) return finish("stopped", error.message);
        throw error;
      }
      batches += 1;
      totals.attempted += result.attempted;
      totals.written += result.written;
      totals.alreadyThere += result.alreadyThere;
      totals.skipped += result.skipped;
      totals.refused += result.refused;
      totals.failed += result.failed;
      const alive = await prisma.supplierPriceSendRun.updateMany({
        where: { id: run.id, status: "running" },
        data: { heartbeatAt: new Date(now()), batches, ...totals, message: result.stopped },
      });
      if (alive.count !== 1) {
        return { status: "stopped", message: "This run was closed and has stopped." };
      }

      if (result.stopKind === "rate_limited") {
        rateLimitWaits += 1;
        if (rateLimitWaits > RUN_MAX_RATE_LIMIT_WAITS) {
          return finish(
            "stopped",
            "The store kept asking for fewer requests. Nothing is lost; start another run later.",
          );
        }
        await deps.sleep(RUN_RATE_LIMIT_WAIT_MS);
        // Heard from again after the wait, so a long wait is not taken for a death.
        await prisma.supplierPriceSendRun.updateMany({
          where: { id: run.id, status: "running" },
          data: { heartbeatAt: new Date(now()) },
        });
        continue;
      }
      rateLimitWaits = 0;
      // Out of time for one batch is not a problem: the next batch carries on.
      if (result.stopKind === "time_limit") continue;
      // Anything else that ended a batch early needs a person.
      if (result.stopKind != null) return finish("stopped", result.stopped);
      // A batch that found nothing to do means the update is worked through.
      if (result.attempted === 0) {
        // Worked through is not the same as all done: lines the store
        // rejected, or that failed, are still to be looked at.
        // Counted from what is there now, not from this run's attempts: a
        // line that failed once and went through later is not left.
        if (kind === "rollback") {
          const left = await prisma.supplierPriceSendLog.count({
            where: rollbackEligibleWhere(run.supplierPriceUpdateId),
          });
          return finish(
            "completed",
            left > 0
              ? "Worked through, but some prices could not be put back. Look at the count of prices still to put back; another run tries them again."
              : null,
          );
        }
        const lines = (sendStatus: "queued" | "failed" | "refused") =>
          prisma.supplierPriceUpdateItem.count({
            where: {
              supplierPriceUpdateId: run.supplierPriceUpdateId,
              kind: "price_update",
              status: "ready",
              sendStatus,
            },
          });
        // Failed lines are tried again by another run; refused ones never
        // are (the listing is gone, or is not the one reviewed), so the two
        // are told apart.
        const again = (await lines("queued")) + (await lines("failed"));
        const refused = await lines("refused");
        const parts = [
          again > 0
            ? "some lines were rejected or failed and have not been sent; another run tries them again"
            : null,
          refused > 0
            ? "some lines were refused and are left for a person; a run does not try those again"
            : null,
        ].filter((part) => part != null);
        return finish(
          "completed",
          parts.length > 0
            ? `Worked through, but ${parts.join(", and ")}. They are listed below.`
            : null,
        );
      }
    }
  } catch (error) {
    // Something unexpected. The row is closed so the page does not show the
    // run as going, and the error is left to the worker's own reporting.
    await finish(
      "stopped",
      "This run ended on an unexpected error. Nothing is lost; look at the lines below, then start another.",
    );
    throw error;
  }
}
