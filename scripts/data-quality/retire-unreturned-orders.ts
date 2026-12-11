/**
 * Retire the BigCommerce orders the store no longer has (DAT-01q, December
 * 11, 2026; the owner's decision DAT-POL-9). The rule and the only write of
 * `Order.deletedAt` live in `src/server/services/orders/order-retirement.ts`;
 * this file is the command line around it.
 *
 * WHAT IT DOES. For each store with a BigCommerce connection: takes the live
 * orders its latest successful full walk did not return (the DAT-01t
 * survey's candidates), asks the store for each by id now, and retires only
 * those the store answers 404 to. Then recomputes the lifetime figures of
 * every customer linked to a retired order, through the shared recompute.
 *
 * SAFETY. Dry run is the default: it reads the database and the store (GET
 * `/v2/orders/{id}`, one at a time) and prints what it would retire. Nothing
 * is written without `--apply`, and in a production environment (NODE_ENV=
 * production, RENDER set, or DEPLOY_ENV=production) `--apply` additionally
 * requires `--i-understand-this-writes-to-production`. `--apply` also needs
 * `--actor-email`: a named, active user holding the integrations permission,
 * whom the audit rows name. Output is counts only, never customer details
 * or amounts. No row is deleted; nothing is written to the store.
 *
 *   pnpm orders:retire-unreturned
 *   pnpm orders:retire-unreturned --store <storeId> --limit 50
 *   pnpm orders:retire-unreturned --actor-email <you> --apply \
 *       --i-understand-this-writes-to-production
 */

// Relative imports (not `@/`) so plain tsx resolves them, as the other scripts.
import { PERMISSIONS } from "../../src/lib/permissions";
import { writeAudit } from "../../src/server/audit";
import { prisma } from "../../src/server/db/client";
import { formatSurvey } from "../../src/server/services/data-quality/unreturned-orders";
import {
  retireUnreturnedOrders,
  type OrderRetirementRun,
} from "../../src/server/services/orders/order-retirement";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";

export type Options = {
  storeId: string | null;
  limit: number | null;
  actorEmail: string | null;
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. Unknown arguments are an error. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const options: Options = {
    storeId: null,
    limit: null,
    actorEmail: null,
    apply: false,
    acknowledged: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    switch (arg) {
      case "--apply":
        options.apply = true;
        break;
      case PRODUCTION_ACK:
        options.acknowledged = true;
        break;
      case "--store":
      case "--actor-email":
        if (value === undefined || value.startsWith("--"))
          return { error: `${arg} needs a value.` };
        if (arg === "--store") options.storeId = value;
        else options.actorEmail = value;
        i += 1;
        break;
      case "--limit": {
        const n = Number(value);
        if (!Number.isInteger(n) || n <= 0) return { error: "--limit needs a positive integer." };
        options.limit = n;
        i += 1;
        break;
      }
      default:
        return { error: `Unknown argument: ${arg}` };
    }
  }
  if (options.apply && !options.actorEmail)
    return { error: "--apply needs --actor-email: the audit rows name the actor." };
  return options;
}

/** Pure: whether this process is running against production. */
export function isProductionEnvironment(env: Record<string, string | undefined>): boolean {
  return (
    (env.NODE_ENV ?? "").toLowerCase() === "production" ||
    (env.DEPLOY_ENV ?? "").toLowerCase() === "production" ||
    Boolean(env.RENDER)
  );
}

/** Pure: whether an --apply run may write here, and if not, why not. */
export function applyRefusal(options: Options, env: Record<string, string | undefined>) {
  if (!options.apply) return null;
  if (isProductionEnvironment(env) && !options.acknowledged)
    return `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`;
  return null;
}

/** Pure: one store's run as printable lines. Counts only, never amounts or customers. */
export function formatRun(storeName: string, run: OrderRetirementRun, apply: boolean): string[] {
  const lines: string[] = [];
  if (run.walk) lines.push(...formatSurvey(storeName, run.walk.startedAt, run.survey));
  if (run.refused) {
    lines.push(`  REFUSED, nothing retired: ${run.refused}`);
    return lines;
  }
  const gone = `${run.gone} answered 404 (${run.goneSales} of them count as sales today)`;
  if (!apply) {
    lines.push(`  would retire: ${gone}; every other answer is left live.`);
  } else {
    lines.push(
      `  retired: ${run.retired} of ${gone}; ${run.leftChanged} left live because the sync touched them since the walk.`,
    );
    lines.push(`  customers whose lifetime figures changed: ${run.customersRecomputed}`);
  }
  if (run.openExceptions > 0)
    lines.push(
      `  open exceptions naming these orders: ${run.openExceptions} (left open for a person to close)`,
    );
  return lines;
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
    throw new Error(
      `User ${email} does not hold ${PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS}, which this retirement requires.`,
    );
  return { id: user.id, name: user.name };
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    return 2;
  }
  const refusal = applyRefusal(parsed, process.env);
  if (refusal) {
    console.error(refusal);
    return 1;
  }
  const actor = parsed.apply ? await resolveActor(parsed.actorEmail as string) : null;

  const connections = await prisma.integrationConnection.findMany({
    where: {
      integrationType: "bigcommerce",
      storeId: parsed.storeId ? parsed.storeId : { not: null },
    },
    select: { store: { select: { id: true, name: true } } },
  });
  const byId = new Map<string, { id: string; name: string }>();
  for (const c of connections) if (c.store) byId.set(c.store.id, c.store);
  const stores = [...byId.values()];
  if (stores.length === 0) {
    console.error("No BigCommerce connection is linked to a store.");
    return 1;
  }

  console.log(
    parsed.apply
      ? `APPLY: retiring orders the store answers 404 to. Actor ${actor?.name ?? parsed.actorEmail} (${actor?.id}). Counts only.`
      : "DRY RUN: reading the database and the store; nothing is written. Counts only.",
  );
  const runs: { store: { id: string; name: string }; run: OrderRetirementRun }[] = [];
  for (const store of stores) {
    const run = await retireUnreturnedOrders({
      storeId: store.id,
      apply: parsed.apply,
      limit: parsed.limit,
      actorUserId: actor?.id ?? null,
    });
    runs.push({ store, run });
    for (const line of formatRun(store.name, run, parsed.apply)) console.log(line);
  }

  if (parsed.apply) {
    await writeAudit({
      actorUserId: actor?.id ?? null,
      action: "orders.retirement_run",
      entityType: "Order",
      afterData: {
        increment: "DAT-01q",
        decision: "DAT-POL-9",
        limit: parsed.limit,
        stores: runs.map(({ store, run }) => ({
          storeId: store.id,
          walkSyncLogId: run.walk?.syncLogId ?? null,
          refused: run.refused,
          candidates: run.survey.candidates,
          byAnswer: run.survey.byAnswer,
          gone: run.gone,
          goneSales: run.goneSales,
          retired: run.retired,
          leftChanged: run.leftChanged,
          openExceptions: run.openExceptions,
          customersRecomputed: run.customersRecomputed,
        })),
      },
    });
  }
  console.log(parsed.apply ? "Applied." : "Dry run complete. Re-run with --apply to retire them.");
  return runs.some(({ run }) => run.refused) ? 1 : 0;
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /retire-unreturned-orders\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .then(async (code) => {
      await prisma.$disconnect();
      process.exit(code);
    })
    .catch(async (err: unknown) => {
      console.error(err instanceof Error ? err.message : String(err));
      await prisma.$disconnect();
      process.exit(1);
    });
}
