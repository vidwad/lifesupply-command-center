/**
 * Relink orders stored without a customer to the customers that exist now
 * (DAT-01a2, December 9, 2026). The reasoning and the write surface live in
 * `src/server/services/data-quality/relink-order-customers.ts`; this file is
 * the command line around it.
 *
 * RUN ORDER. After the watermark fix (PR #291) is deployed and the owner has
 * run a customers FULL sync from Admin → Integrations, so the missing
 * accounts exist. Before that the dry run reports every registered order as
 * "customer still missing" and nothing is linkable, which is itself the
 * evidence that the full sync is still needed.
 *
 * SAFETY. Dry run is the default: it plans and prints counts. Nothing is
 * written without `--apply`, and in a production environment (NODE_ENV=
 * production, RENDER set, or DEPLOY_ENV=production) `--apply` additionally
 * requires `--i-understand-this-writes-to-production`. The actor is a named,
 * active user who holds the integrations permission; the audit row reads as
 * that person's action. No BigCommerce call is made. No row is deleted.
 *
 *   pnpm orders:relink-customers --actor-email owner@example.com
 *   pnpm orders:relink-customers --actor-email owner@example.com --store <storeId>
 *   pnpm orders:relink-customers --actor-email owner@example.com --apply \
 *       --i-understand-this-writes-to-production
 */

// Relative imports (not `@/`) so plain tsx resolves them without a
// tsconfig-paths plugin — matches the other scripts.
import { PERMISSIONS } from "../../src/lib/permissions";
import { writeAudit } from "../../src/server/audit";
import { prisma } from "../../src/server/db/client";
import { relinkOrderCustomers } from "../../src/server/services/data-quality/relink-order-customers";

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
      `User ${email} does not hold ${PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS}, which this relink requires.`,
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

  const stores = await prisma.store.findMany({
    where: parsed.storeId ? { id: parsed.storeId } : {},
    select: { id: true, name: true },
  });
  if (parsed.storeId && stores.length === 0) throw new Error(`No store with id ${parsed.storeId}.`);
  const storeName = new Map(stores.map((s) => [s.id, s.name]));

  if (!parsed.apply) {
    const { plan } = await relinkOrderCustomers({
      storeId: parsed.storeId ?? undefined,
      apply: false,
    });
    report(plan, storeName);
    console.log("DRY RUN: nothing written. Re-run with --apply to relink them.");
    return;
  }
  if (isProductionEnvironment(process.env) && !parsed.acknowledged) {
    console.error(
      `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`,
    );
    process.exitCode = 1;
    return;
  }

  const result = await relinkOrderCustomers({ storeId: parsed.storeId ?? undefined, apply: true });
  report(result.plan, storeName);
  console.log(
    `Applied. Relinked ${result.ordersRelinked.toLocaleString()} orders; ` +
      `${result.customersRecomputed.toLocaleString()} customers' lifetime figures changed.`,
  );
  // Nothing linked means nothing to audit: an "applied" row with zero counts
  // would read as a change that never happened.
  if (!result.applied) return;
  await writeAudit({
    actorUserId: actor.id,
    action: "orders.relinked_customers",
    entityType: "Order",
    afterData: {
      increment: "DAT-01a2",
      storeId: parsed.storeId,
      ordersRelinked: result.ordersRelinked,
      customersRecomputed: result.customersRecomputed,
      linkableByStore: result.plan.linkableByStore,
      registeredStillMissing: result.plan.registeredStillMissing,
      guest: result.plan.guest,
      noPayload: result.plan.noPayload,
    },
  });
}

function report(
  plan: Awaited<ReturnType<typeof relinkOrderCustomers>>["plan"],
  storeName: Map<string, string>,
) {
  console.log(`${plan.linkable.length.toLocaleString()} unlinked orders can be linked now:`);
  for (const [storeId, count] of Object.entries(plan.linkableByStore)) {
    console.log(`  ${(storeName.get(storeId) ?? storeId).padEnd(24)} ${count.toLocaleString()}`);
  }
  console.log(
    `Left alone: ${plan.registeredStillMissing.toLocaleString()} registered orders whose customer is still not synced ` +
      `(run the customers full sync first), ${plan.guest.toLocaleString()} guest orders without a billing email, ` +
      `${plan.noPayload.toLocaleString()} orders without a stored payload.`,
  );
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /relink-order-customers\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
