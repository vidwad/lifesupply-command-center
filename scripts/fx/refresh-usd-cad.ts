/**
 * Reads the Bank of Canada's recent USD/CAD rates and stores any not on
 * record (owner decision, 2026-12-31). For the first fill, and by hand if
 * the worker missed days. Writes only exchange_rates rows (public data).
 *
 *   pnpm fx:refresh            # the last 30 business days
 */
import { refreshUsdCadRates } from "../../src/server/services/fx/rates";

async function main(): Promise<void> {
  const result = await refreshUsdCadRates({ recent: 30 });
  console.log(
    `USD/CAD: read ${String(result.read)}, stored ${String(result.stored)} new, latest ${result.latest ?? "none"}.`,
  );
}

main()
  .catch((error: unknown) => {
    console.error(error);
    process.exitCode = 1;
  })
  .finally(async () => {
    const { prisma } = await import("../../src/server/db/client");
    await prisma.$disconnect();
  });
