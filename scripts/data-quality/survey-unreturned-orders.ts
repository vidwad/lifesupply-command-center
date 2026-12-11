/**
 * Survey the orders the store no longer returns (DAT-01t, December 11, 2026):
 * the evidence for the owner's DAT-POL-9 decision. The classification lives
 * in `src/server/services/data-quality/unreturned-orders.ts`; this file is
 * the command line around it.
 *
 * READ-ONLY. There is no apply mode. It reads the database and asks
 * BigCommerce for each candidate order by id (GET `/v2/orders/{id}`), one
 * request at a time. It writes nothing anywhere and prints counts only.
 *
 *   pnpm orders:survey-unreturned
 *   pnpm orders:survey-unreturned --store <storeId>
 *   pnpm orders:survey-unreturned --no-store-read     # database facts only
 *   pnpm orders:survey-unreturned --limit 50          # first 50 per store
 */

// Relative imports (not `@/`) so plain tsx resolves them, as the other scripts.
import { prisma } from "../../src/server/db/client";
import {
  BC_BASE,
  resolveStoreCredentials,
} from "../../src/server/integrations/bigcommerce/store-credentials";
import {
  classifyReading,
  copyKey,
  copyKeys,
  excessLine,
  formatSurvey,
  lifetimeOrderExcess,
  readingFromResponse,
  summarise,
  type Candidate,
  type StoreReading,
  type SurveyedCandidate,
} from "../../src/server/services/data-quality/unreturned-orders";

export type Options = { storeId: string | null; storeRead: boolean; limit: number | null };

/** Pure: the command line to options. Unknown arguments are an error. */
export function parseArgs(argv: string[]): Options | { error: string } {
  const options: Options = { storeId: null, storeRead: true, limit: null };
  for (let i = 0; i < argv.length; i += 1) {
    const arg = argv[i];
    const value = argv[i + 1];
    switch (arg) {
      case "--no-store-read":
        options.storeRead = false;
        break;
      case "--store":
        if (value === undefined || value.startsWith("--"))
          return { error: "--store needs a value." };
        options.storeId = value;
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
  return options;
}

async function readOrder(
  storeHash: string,
  apiToken: string,
  sourceId: string,
): Promise<StoreReading> {
  const url = `${BC_BASE}/stores/${encodeURIComponent(storeHash)}/v2/orders/${encodeURIComponent(sourceId)}`;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    let res: Response;
    try {
      res = await fetch(url, {
        method: "GET",
        headers: { "X-Auth-Token": apiToken, Accept: "application/json" },
        cache: "no-store",
        signal: AbortSignal.timeout(30_000),
      });
    } catch {
      return readingFromResponse("network", "");
    }
    if (res.status === 429 && attempt === 0) {
      const waitMs = Number(res.headers.get("X-Rate-Limit-Time-Reset-Ms") ?? "5000");
      await new Promise((r) => setTimeout(r, Math.min(Math.max(waitMs, 1000), 30_000)));
      continue;
    }
    return readingFromResponse(res.status, await res.text());
  }
  return { kind: "failed", status: 429 };
}

async function surveyStore(
  store: { id: string; name: string },
  otherStoreIds: readonly string[],
  options: Options,
): Promise<string[]> {
  const walk = await prisma.integrationSyncLog.findFirst({
    where: {
      syncType: "orders.full",
      status: "success",
      integrationConnection: { integrationType: "bigcommerce", storeId: store.id },
    },
    orderBy: { startedAt: "desc" },
    select: { startedAt: true },
  });
  if (!walk) return [`${store.name}: no successful full orders walk on record; nothing to survey.`];

  const rows = await prisma.order.findMany({
    where: { storeId: store.id, sourceSystem: "bigcommerce", updatedAt: { lt: walk.startedAt } },
    orderBy: { orderDate: "asc" },
    take: options.limit ?? undefined,
    select: {
      id: true,
      sourceId: true,
      orderDate: true,
      grandTotal: true,
      status: true,
      paymentStatus: true,
      customerId: true,
    },
  });
  const ids = rows.map((r) => r.sourceId).filter((s): s is string => Boolean(s));
  // One equality lookup per other store, so each is served by the
  // store-scoped unique key rather than a whole-table scan.
  const others: { sourceId: string | null; orderDate: Date; grandTotal: { toString(): string } }[] =
    [];
  for (const otherId of ids.length ? otherStoreIds : []) {
    others.push(
      ...(await prisma.order.findMany({
        where: { storeId: otherId, sourceSystem: "bigcommerce", sourceId: { in: ids } },
        select: { sourceId: true, orderDate: true, grandTotal: true },
      })),
    );
  }
  const copies = copyKeys(others.map((o) => ({ ...o, grandTotal: o.grandTotal.toString() })));

  const candidates: Candidate[] = rows
    .filter((r) => r.sourceId)
    .map((r) => ({
      id: r.id,
      sourceId: r.sourceId as string,
      orderDate: r.orderDate,
      status: r.status,
      paymentStatus: r.paymentStatus,
      customerLinked: r.customerId !== null,
      copyOfOtherStore: copies.has(
        copyKey(r.sourceId as string, r.orderDate, r.grandTotal.toString()),
      ),
    }));

  let credentials: { storeHash: string; apiToken: string } | null = null;
  const lines: string[] = [];
  if (options.storeRead && candidates.length > 0) {
    const outcome = await resolveStoreCredentials(store.id);
    if (outcome.ok) credentials = outcome.credentials;
    else
      lines.push(
        `${store.name}: store not read (${outcome.reason}); every answer is "unreadable".`,
      );
  }

  const surveyed: SurveyedCandidate[] = [];
  for (const candidate of candidates) {
    const reading: StoreReading = credentials
      ? await readOrder(credentials.storeHash, credentials.apiToken, candidate.sourceId)
      : { kind: "failed", status: "network" };
    surveyed.push({ ...candidate, answer: classifyReading(reading, candidate.orderDate) });
  }
  if (!options.storeRead)
    lines.push(`${store.name}: --no-store-read, every answer is "unreadable".`);
  const report = await prisma.reconciliationReport.findFirst({
    where: { storeId: store.id, status: { in: ["ok", "discrepancies"] } },
    orderBy: { createdAt: "desc" },
    select: { createdAt: true, metrics: true },
  });
  return [
    ...lines,
    ...formatSurvey(store.name, walk.startedAt, summarise(surveyed)),
    options.limit === null
      ? excessLine(surveyed.length, lifetimeOrderExcess(report?.metrics), report?.createdAt ?? null)
      : "  check: --limit given; candidates not tied to the reconciliation.",
  ];
}

async function main(): Promise<number> {
  const parsed = parseArgs(process.argv.slice(2));
  if ("error" in parsed) {
    console.error(parsed.error);
    return 2;
  }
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
  const allStoreIds = (await prisma.store.findMany({ select: { id: true } })).map((s) => s.id);
  if (stores.length === 0) {
    console.error("No BigCommerce connection is linked to a store.");
    return 1;
  }
  console.log("Read-only survey: nothing is written. Counts only.");
  for (const store of stores) {
    for (const line of await surveyStore(
      store,
      allStoreIds.filter((id) => id !== store.id),
      parsed,
    ))
      console.log(line);
  }
  return 0;
}

if (process.argv[1] && /survey-unreturned-orders\.ts$/.test(process.argv[1].replace(/\\/g, "/"))) {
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
