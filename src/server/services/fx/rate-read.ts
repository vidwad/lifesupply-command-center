/**
 * USD/CAD rates on record, read only (owner decision, 2026-12-31). Nothing
 * here writes or calls out, so read-only surfaces (the assistant, the
 * recommendation page) may import it; `rates.ts` stores the rates.
 */
import { prisma } from "@/server/db/client";

import { freshRate, type UsdCadRate } from "./convert";

/** The latest USD/CAD rate on record, or null before the first is stored. */
export async function getLatestUsdCadRate(): Promise<UsdCadRate | null> {
  const row = await prisma.exchangeRate.findFirst({
    where: { base: "USD", quote: "CAD" },
    orderBy: { rateDate: "desc" },
    select: { rate: true, rateDate: true, source: true },
  });
  if (!row) return null;
  return {
    rate: Number(row.rate),
    rateDate: row.rateDate.toISOString().slice(0, 10),
    source: row.source,
  };
}

/**
 * The rate a calculation made at `at` would have used: the latest rate then
 * on record (dated and stored by `at`), or null when none was, or when it was
 * more than a week old, as the recommendation generator treats it.
 */
export async function getUsdCadRateAsOf(at: Date): Promise<UsdCadRate | null> {
  const row = await prisma.exchangeRate.findFirst({
    where: { base: "USD", quote: "CAD", rateDate: { lte: at }, fetchedAt: { lte: at } },
    orderBy: { rateDate: "desc" },
    select: { rate: true, rateDate: true, source: true },
  });
  if (!row) return null;
  return freshRate(
    {
      rate: Number(row.rate),
      rateDate: row.rateDate.toISOString().slice(0, 10),
      source: row.source,
    },
    at,
  );
}
