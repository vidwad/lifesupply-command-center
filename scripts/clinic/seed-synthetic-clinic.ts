/**
 * Make one demonstration clinic account for the clinic supply module
 * (CLN-02, docs/90-day-program/work-packages/CLN-01.md).
 *
 * WHAT IT MAKES. A customer row marked synthetic, a clinic account on it
 * flagged `isSynthetic`, two sites, two demonstration users (an account
 * admin and a buyer assigned to one site) who hold only `clinic.access`,
 * and one supply list of products already in the store's synced catalogue.
 * It also makes sure the four `clinic.*` permission rows exist and that the
 * Super Admin role holds them, as the seed would.
 *
 * WHERE IT RUNS. A local database only. CLN-01 D-7 keeps synthetic records
 * out of production until the owner decides otherwise, so the script
 * refuses any database host other than localhost, unless that exact host is
 * named in CLINIC_SYNTHETIC_DB_HOST (for a staging database) and the
 * environment is not production. It never runs against production.
 *
 * SAFETY. Dry run is the default: nothing is written without `--apply`.
 * The demonstration users' password comes from CLINIC_DEMO_PASSWORD; none
 * is written into this file.
 *
 *   pnpm clinic:seed-synthetic                 # dry run
 *   CLINIC_DEMO_PASSWORD=... pnpm clinic:seed-synthetic --apply
 */
import { hash } from "bcryptjs";

// Relative imports, as in the other scripts.
import { ALL_PERMISSION_KEYS } from "../../src/lib/permissions";
import { prisma } from "../../src/server/db/client";

export const SYNTHETIC_SOURCE = "synthetic";
export const SYNTHETIC_CUSTOMER_ID = "cln-02-demonstration";
export const DEMO_ROLE = "Clinic Demonstration Member";
export const DEMO_ADMIN_EMAIL = "clinic.admin@lifesupply.local";
export const DEMO_BUYER_EMAIL = "clinic.buyer@lifesupply.local";
const HOSTED_DATABASE = /(^|\.)(render\.com|amazonaws\.com|supabase\.co|neon\.tech)$/i;
const LOCAL_HOSTS = new Set(["localhost", "127.0.0.1", "::1", "[::1]"]);

export type Environment = {
  databaseUrl: string | undefined;
  allowedHost: string | undefined;
  nodeEnv: string | undefined;
  render: string | undefined;
  deployEnv: string | undefined;
};

/** Why the script may not write to this database, or null when it may. */
export function refusal(env: Environment): string | null {
  if (env.nodeEnv === "production" || env.render || env.deployEnv === "production") {
    return "This is a production environment. Synthetic clinic records are never written to production.";
  }
  let host: string;
  try {
    host = new URL(env.databaseUrl ?? "").hostname;
  } catch {
    return "DATABASE_URL is missing or cannot be read.";
  }
  if (LOCAL_HOSTS.has(host)) return null;
  // The production database is a hosted one. A hosted database is never
  // accepted, whatever is named: a laptop pointed at it has none of the
  // environment variables above.
  if (HOSTED_DATABASE.test(host)) {
    return "The database is a hosted one. Synthetic clinic records are written only to a local database or a staging host you run yourself.";
  }
  if (env.allowedHost && env.allowedHost === host) return null;
  return `The database host is not local. To use a staging database, set CLINIC_SYNTHETIC_DB_HOST to its exact host name.`;
}

const clinicKeys = () => ALL_PERMISSION_KEYS.filter((key) => key.startsWith("clinic."));

async function ensurePermissions(): Promise<void> {
  for (const key of clinicKeys()) {
    const [moduleName, action] = key.split(".");
    await prisma.permission.upsert({
      where: { key },
      create: { key, module: moduleName ?? "clinic", action: action ?? "unknown" },
      update: {},
    });
  }
  const permissions = await prisma.permission.findMany({ where: { key: { in: clinicKeys() } } });
  const superAdmin = await prisma.role.findUnique({ where: { name: "Super Admin" } });
  if (superAdmin) {
    await prisma.rolePermission.createMany({
      data: permissions.map((p) => ({ roleId: superAdmin.id, permissionId: p.id })),
      skipDuplicates: true,
    });
  }
  const demoRole = await prisma.role.upsert({
    where: { name: DEMO_ROLE },
    create: {
      name: DEMO_ROLE,
      description: "Demonstration clinic-side user: the clinic supply module only.",
    },
    update: {},
  });
  const access = permissions.find((p) => p.key === "clinic.access");
  if (access) {
    await prisma.rolePermission.createMany({
      data: [{ roleId: demoRole.id, permissionId: access.id }],
      skipDuplicates: true,
    });
  }
}

async function ensureUser(email: string, name: string, passwordHash: string): Promise<string> {
  // Never take over an account that is not a demonstration user already.
  const existing = await prisma.user.findUnique({
    where: { email },
    select: { userRoles: { select: { role: { select: { name: true } } } } },
  });
  if (existing && !existing.userRoles.some((held) => held.role.name === DEMO_ROLE)) {
    throw new Error(
      `A user ${email} already exists and is not a demonstration user. Nothing was changed for it.`,
    );
  }
  const user = await prisma.user.upsert({
    where: { email },
    create: { email, name, passwordHash, status: "active", title: "Demonstration user" },
    update: { passwordHash, status: "active" },
  });
  const role = await prisma.role.findUniqueOrThrow({ where: { name: DEMO_ROLE } });
  await prisma.userRole.upsert({
    where: { userId_roleId: { userId: user.id, roleId: role.id } },
    create: { userId: user.id, roleId: role.id },
    update: {},
  });
  return user.id;
}

async function main(): Promise<void> {
  const apply = process.argv.includes("--apply");
  const blocked = refusal({
    databaseUrl: process.env.DATABASE_URL,
    allowedHost: process.env.CLINIC_SYNTHETIC_DB_HOST,
    nodeEnv: process.env.NODE_ENV,
    render: process.env.RENDER,
    deployEnv: process.env.DEPLOY_ENV,
  });
  if (blocked) {
    console.error(`Refused: ${blocked}`);
    process.exitCode = 1;
    return;
  }

  const store = await prisma.store.findFirst({
    where: { name: "LifeSupply.ca" },
    select: { id: true, name: true, divisionId: true },
  });
  if (!store) {
    console.error("Refused: no store named LifeSupply.ca in this database.");
    process.exitCode = 1;
    return;
  }
  const variants = await prisma.productVariant.findMany({
    where: { product: { storeId: store.id, deletedAt: null } },
    orderBy: [{ sku: "asc" }, { id: "asc" }],
    take: 5,
    select: {
      id: true,
      sku: true,
      optionSummary: true,
      productId: true,
      product: { select: { name: true } },
    },
  });
  const existing = await prisma.customer.findFirst({
    where: { storeId: store.id, sourceSystem: SYNTHETIC_SOURCE, sourceId: SYNTHETIC_CUSTOMER_ID },
    select: { id: true },
  });

  console.log(`Store: ${store.name}`);
  console.log(`Catalogue products for the supply list: ${variants.length}`);
  console.log(`Demonstration account already present: ${existing ? "yes" : "no"}`);
  if (!apply) {
    console.log("Dry run. Nothing was written. Add --apply to write.");
    return;
  }
  if (existing) {
    console.log("Nothing to do: the demonstration account is already there.");
    return;
  }
  const password = process.env.CLINIC_DEMO_PASSWORD;
  if (!password || password.length < 12) {
    console.error(
      "Refused: set CLINIC_DEMO_PASSWORD (12 characters or more) for the demonstration users.",
    );
    process.exitCode = 1;
    return;
  }

  await ensurePermissions();
  const passwordHash = await hash(password, 12);
  const adminId = await ensureUser(DEMO_ADMIN_EMAIL, "Demonstration Clinic Admin", passwordHash);
  const buyerId = await ensureUser(DEMO_BUYER_EMAIL, "Demonstration Clinic Buyer", passwordHash);

  const customer = await prisma.customer.create({
    data: {
      storeId: store.id,
      divisionId: store.divisionId,
      sourceSystem: SYNTHETIC_SOURCE,
      sourceId: SYNTHETIC_CUSTOMER_ID,
      companyName: "Demonstration Clinic (synthetic)",
      customerType: "clinic",
      notes: "Synthetic record for the clinic supply demonstration. Not a customer.",
    },
    select: { id: true },
  });
  const account = await prisma.clinicAccount.create({
    data: {
      customerId: customer.id,
      storeId: store.id,
      name: "Demonstration Clinic (synthetic)",
      status: "active",
      isSynthetic: true,
      termsReference: "Demonstration only",
      sites: { create: [{ name: "Main Street site" }, { name: "Harbour site" }] },
    },
    select: { id: true, sites: { select: { id: true, name: true }, orderBy: { name: "desc" } } },
  });
  const main = account.sites.find((site) => site.name === "Main Street site")!;
  await prisma.clinicAccountMember.createMany({
    data: [
      { clinicAccountId: account.id, userId: adminId, role: "admin", siteIds: [] },
      { clinicAccountId: account.id, userId: buyerId, role: "buyer", siteIds: [main.id] },
    ],
  });
  await prisma.supplyList.create({
    data: {
      clinicAccountId: account.id,
      siteId: main.id,
      name: "Monthly consumables",
      createdById: buyerId,
      lines: {
        create: variants.map((variant, index) => ({
          productId: variant.productId,
          variantId: variant.id,
          productName: variant.product.name,
          sku: variant.sku,
          packDescription: variant.optionSummary,
          defaultQty: index + 1,
        })),
      },
    },
  });
  console.log(
    `Wrote the demonstration account ${account.id} with 2 sites, 2 members and 1 supply list.`,
  );
  console.log(`Sign in as ${DEMO_ADMIN_EMAIL} or ${DEMO_BUYER_EMAIL} with CLINIC_DEMO_PASSWORD.`);
}

// Only when run as a script, so a test can import `refusal`.
if (process.argv[1]?.replace(/\\/g, "/").endsWith("scripts/clinic/seed-synthetic-clinic.ts")) {
  main()
    .catch((error: unknown) => {
      console.error(error);
      process.exitCode = 1;
    })
    .finally(() => prisma.$disconnect());
}
