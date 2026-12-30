/**
 * Restore BigCommerce listings that a Product Studio publish changed
 * (DAT-01n, December 10, 2026).
 *
 *   pnpm catalog:restore-studio-listing --actor-email <you> --store "LifeSupply.ca" \
 *     --bigcommerce-id 39656 [--bigcommerce-id 42414 ...] \
 *     [--apply --i-understand-this-writes-to-production]
 *
 * Dry run by default: it reads each live listing and prints what it would
 * undo. With --apply it writes, through restoreProductStudioListing in
 * publish.ts, the only module that changes a listing's images or
 * description, under the same permission and flags as publishing. It undoes
 * one project's publish per listing: the Studio images it uploaded are
 * removed, the original thumbnail is flagged again, and the original
 * description is put back unless someone edited it since. Name, price, SKU,
 * stock and visibility are never touched.
 *
 * Written for the six LifeSupply.ca listings that received another
 * product's content before store-scoped keys (gap register §2.12).
 */
// Relative imports (not `@/`) so plain tsx resolves them — matches the other scripts.
import { PERMISSIONS } from "../../src/lib/permissions";
import { prisma } from "../../src/server/db/client";
import { restoreProductStudioListing } from "../../src/server/services/product-studio/publish";

export const PRODUCTION_ACK = "--i-understand-this-writes-to-production";

export type Options = {
  actorEmail: string | null;
  store: string | null;
  bigCommerceIds: string[];
  apply: boolean;
  acknowledged: boolean;
};

/** Pure: the command line to options. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const o: Options = {
    actorEmail: null,
    store: null,
    bigCommerceIds: [],
    apply: false,
    acknowledged: false,
  };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    switch (arg) {
      case "--apply":
        o.apply = true;
        break;
      case PRODUCTION_ACK:
        o.acknowledged = true;
        break;
      case "--actor-email":
      case "--store":
      case "--bigcommerce-id": {
        if (value === undefined || value.startsWith("--"))
          return { error: `${arg} needs a value.` };
        if (arg === "--actor-email") o.actorEmail = value;
        else if (arg === "--store") o.store = value;
        else {
          if (!/^[1-9][0-9]*$/.test(value))
            return { error: "--bigcommerce-id must be a BigCommerce product id." };
          o.bigCommerceIds.push(value);
        }
        i += 1;
        break;
      }
      default:
        return { error: `Unknown argument: ${arg}` };
    }
  }
  if (!o.actorEmail) return { error: "--actor-email is required: the audit row names the actor." };
  if (!o.store) return { error: "--store is required: BigCommerce ids repeat across stores." };
  if (o.bigCommerceIds.length === 0) return { error: "Give at least one --bigcommerce-id." };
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

async function resolveActor(email: string) {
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
  const permissions = [
    ...new Set(
      user.userRoles.flatMap((ur) => ur.role.rolePermissions.map((rp) => rp.permission.key)),
    ),
  ];
  if (!permissions.includes(PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE))
    throw new Error(
      `User ${email} does not hold ${PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE}.`,
    );
  return { id: user.id, name: user.name, permissions };
}

async function main() {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    process.exitCode = 1;
    return;
  }
  if (parsed.apply && isProductionEnvironment(process.env) && !parsed.acknowledged) {
    console.error(
      `REFUSED: this is a production environment. Re-run with --apply ${PRODUCTION_ACK} if that is genuinely intended.`,
    );
    process.exitCode = 1;
    return;
  }
  const actor = await resolveActor(parsed.actorEmail as string);
  const store = await prisma.store.findFirst({
    where: { name: parsed.store as string },
    select: { id: true, name: true },
  });
  if (!store) throw new Error(`No store named ${parsed.store}.`);
  console.log(`Actor: ${actor.name ?? parsed.actorEmail} (${actor.id}); store ${store.name}`);
  console.log(parsed.apply ? "APPLY: writing to the store." : "DRY RUN: reading only.");

  let failures = 0;
  for (const id of parsed.bigCommerceIds) {
    // The project whose publish wrote to this listing.
    const projects = await prisma.productStudioPublishLog.findMany({
      where: {
        storeId: store.id,
        sourceProductId: id,
        status: "succeeded",
        projectId: { not: null },
      },
      distinct: ["projectId"],
      // The listing's own product row: a project may also have published to
      // linked listings on other stores (2026-12-29); only this one is restored.
      select: { projectId: true, productId: true },
    });
    if (projects.length === 1 && !projects[0]!.productId) {
      // Without the listing's own row the restore would fall back to the
      // project's main listing, which may not be the one asked for.
      console.log(`  ${id}: SKIPPED, the publish log does not record this listing's product.`);
      failures += 1;
      continue;
    }
    if (projects.length !== 1) {
      console.log(
        `  ${id}: SKIPPED, ${projects.length} projects published to it; restore by hand from the publish log.`,
      );
      failures += 1;
      continue;
    }
    try {
      const result = await restoreProductStudioListing({
        actorUserId: actor.id,
        actorPermissions: actor.permissions,
        projectId: projects[0]!.projectId!,
        productId: projects[0]!.productId,
        apply: parsed.apply,
      });
      const plan = result.plan;
      console.log(`  ${id} "${result.liveName ?? ""}" (project ${result.projectId})`);
      console.log(
        `      thumbnail: ${plan.thumbnail ? `image ${plan.liveThumbnailImageId ?? "none"} -> ${plan.thumbnail.imageId}` : `unchanged (image ${plan.liveThumbnailImageId ?? "none"})`}; ` +
          `remove images: ${plan.deleteImageIds.join(", ") || "none"}; ` +
          `description: ${plan.description ? "restore original" : "unchanged"}`,
      );
      for (const note of plan.notes) console.log(`      note: ${note}`);
      for (const step of result.steps)
        console.log(
          `      ${step.status} ${step.kind}${step.imageId ? ` ${step.imageId}` : ""}${step.message ? `: ${step.message}` : ""}`,
        );
      if (parsed.apply && !result.applied) failures += 1;
    } catch (err) {
      console.log(`  ${id}: REFUSED, ${err instanceof Error ? err.message : String(err)}`);
      failures += 1;
    }
  }
  console.log(
    failures === 0
      ? parsed.apply
        ? "Applied."
        : "Dry run complete. Re-run with --apply to write."
      : `${failures} listing(s) not restored.`,
  );
  if (failures > 0) process.exitCode = 1;
}

// Only run when executed directly, so the test can import the pure helpers.
if (process.argv[1] && /restore-studio-listing\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
  main()
    .catch((err) => {
      console.error(err instanceof Error ? err.message : String(err));
      process.exitCode = 1;
    })
    .finally(async () => {
      await prisma.$disconnect();
    });
}
