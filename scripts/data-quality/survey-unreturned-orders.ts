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
  classifyReading,
  excessLine,
  formatSurvey,
  lifetimeOrderExcess,
  summarise,
  type StoreReading,
  type SurveyedCandidate,
} from "../../src/server/services/data-quality/unreturned-orders";
import {
  latestFullOrderWalk,
  selectUnreturnedCandidates,
  storeOrderReader,
  type StoreOrderReader,
} from "../../src/server/services/data-quality/unreturned-orders-reads";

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

async function surveyStore(
  store: { id: string; name: string },
  otherStoreIds: readonly string[],
  options: Options,
): Promise<string[]> {
  const walk = await latestFullOrderWalk(store.id);
  if (!walk) return [`${store.name}: no successful full orders walk on record; nothing to survey.`];

  // Live rows only: an order already retired (DAT-01q) is not a candidate.
  const candidates = await selectUnreturnedCandidates({
    storeId: store.id,
    walkStartedAt: walk.startedAt,
    otherStoreIds,
    limit: options.limit,
  });

  let read: StoreOrderReader | null = null;
  const lines: string[] = [];
  if (options.storeRead && candidates.length > 0) {
    const reader = await storeOrderReader(store.id);
    if (reader.ok) read = reader.read;
    else
      lines.push(`${store.name}: store not read (${reader.reason}); every answer is "unreadable".`);
  }

  const surveyed: SurveyedCandidate[] = [];
  for (const candidate of candidates) {
    const reading: StoreReading = read
      ? await read(candidate.sourceId)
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
