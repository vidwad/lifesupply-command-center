/**
 * Dispatch a BigCommerce sync or a reconciliation from a one-off job, exactly
 * as the Admin pages do (December 10, 2026, owner's instruction to run the
 * customers full sync and the September and October reconciliations).
 *
 * WHY. The Admin buttons need the owner's browser session. A one-off job on
 * the web service runs with the service's environment, so it can call the
 * same dispatch functions the API routes call: each queued store gets its
 * IntegrationSyncLog row (which the per-entity watermark reads, DAT-01a) and
 * an Inngest event the worker runs. Nothing here talks to BigCommerce; the
 * worker does, through the existing sync and reconciliation functions.
 *
 * SAFETY. Dry run is the default: it prints the plan per connection and the
 * last runs of that type. Nothing is queued without `--apply`, and in a
 * production environment `--apply` additionally needs
 * `--i-understand-this-writes-to-production`. A run of the same type already
 * marked running for a connection within the last six hours refuses the
 * apply, so a second job cannot double-dispatch. The actor is a named,
 * active user holding the integrations permission; one audit row records
 * the dispatch.
 *
 *   pnpm sync:dispatch --actor-email owner@example.com --sync customers --mode full
 *   pnpm sync:dispatch --actor-email owner@example.com --reconcile-month 2026-09
 *   … --apply --i-understand-this-writes-to-production
 */

// Relative imports (not `@/`) so plain tsx resolves them — matches the other scripts.
import { PERMISSIONS } from "../../src/lib/permissions";
import { writeAudit } from "../../src/server/audit";
import { prisma } from "../../src/server/db/client";
import {
  dispatchBigCommerceReconciliation,
  dispatchBigCommerceSync,
  planBigCommerceDispatch,
} from "../../src/server/services/sync/bigcommerce-dispatch";
import { parseReconciliationRequest } from "../../src/server/services/sync/reconciliation-request";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";
export const RUNNING_GUARD_HOURS = 6;

type Entity = "customers" | "orders" | "products";
type Mode = "full" | "incremental";

export type Options = {
  actorEmail: string | null;
  sync: Entity | null;
  mode: Mode | null;
  reconcileMonth: string | null;
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. Exactly one of --sync or --reconcile-month. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const o: Options = {
    actorEmail: null,
    sync: null,
    mode: null,
    reconcileMonth: null,
    apply: false,
    acknowledged: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    const needValue = (name: string): string | { error: string } =>
      value === undefined || value.startsWith("--") ? { error: `${name} needs a value.` } : value;
    switch (arg) {
      case "--apply":
        o.apply = true;
        break;
      case PRODUCTION_ACK:
        o.acknowledged = true;
        break;
      case "--actor-email":
      case "--sync":
      case "--mode":
      case "--reconcile-month": {
        const v = needValue(arg);
        if (typeof v !== "string") return v;
        if (arg === "--actor-email") o.actorEmail = v;
        else if (arg === "--sync") {
          if (v !== "customers" && v !== "orders" && v !== "products")
            return { error: "--sync must be customers, orders or products." };
          o.sync = v;
        } else if (arg === "--mode") {
          if (v !== "full" && v !== "incremental")
            return { error: "--mode must be full or incremental." };
          o.mode = v;
        } else o.reconcileMonth = v;
        i += 1;
        break;
      }
      default:
        return { error: `Unknown argument: ${arg}` };
    }
  }
  if (!o.actorEmail) return { error: "--actor-email is required: the audit row names the actor." };
  if (Boolean(o.sync) === Boolean(o.reconcileMonth))
    return { error: "Give exactly one of --sync <entity> or --reconcile-month <YYYY-MM>." };
  if (o.sync && !o.mode) return { error: "--sync needs --mode full or --mode incremental." };
  if (!o.sync && o.mode) return { error: "--mode only goes with --sync." };
  return o;
}

/** Pure: whether this process is running against production. */
export function isProductionEnvironment(env: Record<string, string | undefined>): boolean {
  return (
    (env.NODE_ENV ?? "").toLowerCase() === "production" ||
    (env.DEPLOY_ENV ?? "").toLowerCase() === "production" ||
    Boolean(env.RENDER)
  );
}

async function resolveActor(email: string): Promise<{ id: string; name: string | null }> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
      name: true,
      status: true,
      userRoles: {
        select: {
          role: {
            select: { rolePermissions: { select: { permission: { select: { key: true } } } } },
          },
        },
      },
    },
  });
  if (!user) throw new Error(`No user with email ${email}.`);
  if (user.status !== "active") throw new Error(`User ${email} is ${user.status}, not active.`);
  const holds = user.userRoles.some((ur) =>
    ur.role.rolePermissions.some(
      (rp) => rp.permission.key === PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS,
    ),
  );
  if (!holds)
    throw new Error(`User ${email} does not hold ${PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS}.`);
  return { id: user.id, name: user.name };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  const actor = await resolveActor(parsed.actorEmail as string);
  console.log(`Actor: ${actor.name ?? parsed.actorEmail} (${actor.id})`);

  const syncType = parsed.sync ? `${parsed.sync}.${parsed.mode}` : "reconciliation";
  let rangeLabel: string | null = null;
  let range;
  if (parsed.reconcileMonth) {
    const r = parseReconciliationRequest({ month: parsed.reconcileMonth }, new Date());
    if ("error" in r) throw new Error(r.error);
    range = r.range;
    rangeLabel = r.range?.label ?? null;
  }

  const connections = await prisma.integrationConnection.findMany({
    where: { integrationType: "bigcommerce", status: "configured" },
    select: {
      id: true,
      name: true,
      storeId: true,
      store: { select: { id: true, name: true, platform: true, divisionId: true } },
    },
    orderBy: { name: "asc" },
  });
  const plan = planBigCommerceDispatch(connections);
  const since = new Date(Date.now() - RUNNING_GUARD_HOURS * 3_600_000);
  let blocked = false;
  console.log(`Plan for ${syncType}${rangeLabel ? ` (${rangeLabel})` : ""}:`);
  for (const item of plan) {
    if (item.decision === "skip") {
      console.log(`  skip      ${item.connectionName}: ${item.reason}`);
      continue;
    }
    const runs = await prisma.integrationSyncLog.findMany({
      where: { integrationConnectionId: item.connectionId, syncType },
      orderBy: { startedAt: "desc" },
      take: 3,
      select: { status: true, startedAt: true, recordsProcessed: true },
    });
    const running = runs.find((r) => r.status === "running" && r.startedAt >= since);
    if (running) blocked = true;
    console.log(
      `  ${running ? "RUNNING " : "dispatch "} ${item.store.name}: last runs ` +
        (runs.length === 0
          ? "none"
          : runs
              .map(
                (r) => `${r.status} ${r.startedAt.toISOString()} (${r.recordsProcessed} records)`,
              )
              .join("; ")),
    );
  }

  if (!parsed.apply) {
    console.log("DRY RUN: nothing queued. Re-run with --apply to dispatch.");
    return;
  }
  if (isProductionEnvironment(process.env) && !parsed.acknowledged) {
    console.error(
      `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`,
    );
    process.exitCode = 1;
    return;
  }
  if (blocked) {
    console.error(
      `REFUSED: a ${syncType} run is already marked running within the last ${RUNNING_GUARD_HOURS} hours.`,
    );
    process.exitCode = 1;
    return;
  }

  const jobs = parsed.sync
    ? await dispatchBigCommerceSync({
        entity: parsed.sync,
        mode: parsed.mode as Mode,
        actorUserId: actor.id,
      })
    : await dispatchBigCommerceReconciliation({ actorUserId: actor.id, range });
  for (const j of jobs) {
    console.log(
      `  ${j.status.padEnd(7)} ${j.storeName ?? j.connectionName}${j.syncLogId ? ` sync log ${j.syncLogId}` : ""}${j.reason ? ` (${j.reason})` : ""}`,
    );
  }
  await writeAudit({
    actorUserId: actor.id,
    action: "sync.bigcommerce.dispatched_by_job",
    entityType: "integration_sync_log",
    afterData: {
      syncType,
      rangeLabel,
      jobs: jobs.map((j) => ({ status: j.status, storeId: j.storeId, syncLogId: j.syncLogId })),
    },
  });
  console.log(
    `Applied. Queued ${jobs.filter((j) => j.status === "queued").length}; the worker runs them.`,
  );
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /dispatch-bigcommerce\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
