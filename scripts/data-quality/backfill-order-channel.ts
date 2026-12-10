/**
 * Fill Order.channelId from the payload already stored on each order
 * (DAT-01g, December 10, 2026). The reasoning and the write surface live in
 * `src/server/services/data-quality/backfill-order-channel.ts`; this file is
 * the command line around it.
 *
 * SAFETY. Dry run is the default: it counts what would be filled, per store.
 * Nothing is written without `--apply`, and in a production environment
 * (NODE_ENV=production, RENDER set, or DEPLOY_ENV=production) `--apply`
 * additionally requires `--i-understand-this-writes-to-production`. The
 * actor is a named, active user who holds the integrations permission; the
 * audit row reads as that person's action. No BigCommerce call is made. No
 * row is deleted. Only `channelId` on rows where it is null is written.
 *
 *   pnpm orders:backfill-channel --actor-email owner@example.com
 *   pnpm orders:backfill-channel --actor-email owner@example.com --store <storeId>
 *   pnpm orders:backfill-channel --actor-email owner@example.com --apply \
 *       --i-understand-this-writes-to-production
 */

// Relative imports (not `@/`) so plain tsx resolves them without a
// tsconfig-paths plugin — matches the other scripts.
import { PERMISSIONS } from "../../src/lib/permissions";
import { writeAudit } from "../../src/server/audit";
import { prisma } from "../../src/server/db/client";
import { backfillOrderChannel } from "../../src/server/services/data-quality/backfill-order-channel";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";

export type Options = {
  actorEmail: string | null;
  storeId: string | null;
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. Unknown arguments are an error. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const options: Options = { actorEmail: null, storeId: null, apply: false, acknowledged: false };
  const valueOf = (index: number, name: string): string | { error: string } => {
    const value = argv[index + 1];
    if (value === undefined || value.startsWith("--")) return { error: `${name} needs a value.` };
    return value;
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    switch (arg) {
      case "--apply":
        options.apply = true;
        break;
      case PRODUCTION_ACK:
        options.acknowledged = true;
        break;
      case "--actor-email":
      case "--store": {
        const value = valueOf(i, arg);
        if (typeof value !== "string") return value;
        if (arg === "--actor-email") options.actorEmail = value;
        else options.storeId = value;
        i += 1;
        break;
      }
      default:
        return { error: `Unknown argument: ${arg}` };
    }
  }
  if (!options.actorEmail)
    return { error: "--actor-email is required: the audit row names the actor." };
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
  if (!holds) {
    throw new Error(
      `User ${email} does not hold ${PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS}, which this backfill requires.`,
    );
  }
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
  const stores = await prisma.store.findMany({ select: { id: true, name: true } });
  const storeName = new Map(stores.map((s) => [s.id, s.name]));
  if (parsed.storeId && !storeName.has(parsed.storeId))
    throw new Error(`No store with id ${parsed.storeId}.`);

  if (!parsed.apply) {
    const { backlog } = await backfillOrderChannel({
      storeId: parsed.storeId ?? undefined,
      apply: false,
    });
    report(backlog, storeName);
    console.log("DRY RUN: nothing written. Re-run with --apply to fill them.");
    return;
  }
  if (isProductionEnvironment(process.env) && !parsed.acknowledged) {
    console.error(
      `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`,
    );
    process.exitCode = 1;
    return;
  }
  const result = await backfillOrderChannel({ storeId: parsed.storeId ?? undefined, apply: true });
  report(result.backlog, storeName);
  console.log(`Applied. Filled the channel on ${result.ordersFilled.toLocaleString()} orders.`);
  // Nothing filled means nothing to audit.
  if (!result.applied) return;
  await writeAudit({
    actorUserId: actor.id,
    action: "orders.backfilled_channel",
    entityType: "Order",
    afterData: {
      increment: "DAT-01g",
      storeId: parsed.storeId,
      ordersFilled: result.ordersFilled,
      backlog: result.backlog,
    },
  });
}

function report(
  backlog: Awaited<ReturnType<typeof backfillOrderChannel>>["backlog"],
  storeName: Map<string, string>,
) {
  if (backlog.length === 0) {
    console.log("Every synced order already has its channel.");
    return;
  }
  for (const row of backlog) {
    console.log(
      `  ${(storeName.get(row.storeId) ?? row.storeId).padEnd(24)} ${row.pending.toLocaleString()} without a channel, ` +
        `${row.fillable.toLocaleString()} fillable from the stored payload`,
    );
  }
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /backfill-order-channel\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
