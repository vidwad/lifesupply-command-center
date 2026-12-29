/**
 * Removes the duplicate hidden drafts a supplier price update created beside
 * listings the store already had under a SKU written differently, and
 * corrects the update's lines (docs/46 §5.5.3; owner instruction,
 * December 28, 2026).
 *
 * A dry run by default: it reads the store, prints what it would do for each
 * line and changes nothing, in the store or here. With --apply it deletes
 * each such draft from the store (permanent) and marks the records.
 *
 *   pnpm pricing:remove-duplicate-drafts --actor-email owner@example.com
 *   pnpm pricing:remove-duplicate-drafts --actor-email owner@example.com \
 *     --apply --limit 5 --i-understand-this-writes-to-production
 *
 * --update-id may be given more than once; without it every approved update
 * is looked at. --limit bounds the drafts deleted per update in one run.
 */
import { PERMISSIONS } from "../../src/lib/permissions";
import { prisma } from "../../src/server/db/client";
import { removeDuplicateDrafts } from "../../src/server/services/pricing/supplier-duplicate-drafts/remove";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";

export type Options = {
  actorEmail: string | null;
  updateIds: string[];
  limit: number | null;
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. Unknown arguments are an error. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const options: Options = {
    actorEmail: null,
    updateIds: [],
    limit: null,
    apply: false,
    acknowledged: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    if (arg === "--apply") options.apply = true;
    else if (arg === PRODUCTION_ACK) options.acknowledged = true;
    else if (arg === "--actor-email" || arg === "--update-id" || arg === "--limit") {
      const value = argv[i + 1];
      if (value === undefined || value.startsWith("--")) return { error: `${arg} needs a value.` };
      if (arg === "--actor-email") options.actorEmail = value;
      else if (arg === "--update-id") options.updateIds.push(value);
      else {
        const limit = Number(value);
        if (!Number.isInteger(limit) || limit < 1) return { error: "--limit must be 1 or more." };
        options.limit = limit;
      }
      i += 1;
    } else return { error: `Unknown argument: ${String(arg)}` };
  }
  if (!options.actorEmail)
    return { error: "--actor-email is required: the audit names the actor." };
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

async function resolveActor(email: string): Promise<string> {
  const user = await prisma.user.findUnique({
    where: { email },
    select: {
      id: true,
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
      (rp) => rp.permission.key === PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE,
    ),
  );
  if (!holds) {
    throw new Error(
      `User ${email} does not hold ${PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE}, which writing to a store requires.`,
    );
  }
  return user.id;
}

async function main(): Promise<void> {
  const options = parseArgs(process.argv.slice(2));
  if ("error" in options) {
    console.error(options.error);
    process.exitCode = 2;
    return;
  }
  if (options.apply && isProductionEnvironment(process.env) && !options.acknowledged) {
    console.error(`Refusing to apply in production without ${PRODUCTION_ACK}.`);
    process.exitCode = 2;
    return;
  }
  const actorUserId = await resolveActor(options.actorEmail!);
  const updates = await prisma.supplierPriceUpdate.findMany({
    where: options.updateIds.length ? { id: { in: options.updateIds } } : { status: "approved" },
    orderBy: [{ createdAt: "asc" }],
    select: { id: true, status: true, store: { select: { name: true } } },
  });
  console.log(
    `${options.apply ? "APPLY" : "DRY RUN"}: ${updates.length} update(s)` +
      (options.limit ? `, at most ${options.limit} deleted each` : ""),
  );
  for (const update of updates) {
    const result = await removeDuplicateDrafts({
      updateId: update.id,
      actorUserId,
      apply: options.apply,
      limit: options.limit,
    });
    console.log(`\n== ${update.store.name} (${update.id}, ${update.status}) ==`);
    for (const row of result.rows) {
      console.log(
        [
          row.verdict.padEnd(13),
          `sheet "${row.sheetSku}"`,
          `draft ${row.draftProductId ?? "-"}`,
          `twin ${row.twinProductId} "${row.twinSku}"`,
          row.reason ?? "",
        ].join("  "),
      );
    }
    const verb = options.apply ? "deleted" : "to delete";
    console.log(
      `${verb}: ${result.deleted}; already gone: ${result.alreadyGone}; never created: ${result.neverCreated}; ` +
        `kept: ${result.kept}; failed: ${result.failed}; twin listings ${options.apply ? "taken" : "to take"} off the off-list lines: ${result.twinsKept}`,
    );
    if (result.stopped) console.log(`STOPPED: ${result.stopped}`);
    if (result.failed > 0) process.exitCode = 1;
  }
}

if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/pricing/remove-duplicate-drafts.ts")) {
  main()
    .catch((error) => {
      console.error(error instanceof Error ? error.message : error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
