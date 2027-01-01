/**
 * USD/CAD rates on record (owner decision, 2026-12-31). The worker stores
 * the Bank of Canada's daily rate each weekday; every conversion uses the
 * latest one on record and shows its date. Reading never calls out.
 */
import { prisma } from "@/server/db/client";
import { writeAudit } from "@/server/audit";
import {
  BANK_OF_CANADA,
  fetchUsdCadObservations,
} from "@/server/integrations/bank-of-canada/valet";

import type { UsdCadRate } from "./convert";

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
 * Reads the last days' rates from the Bank of Canada and stores any not on
 * record. A published rate is not changed afterwards, so a day already stored
 * is left as it is.
 */
export async function refreshUsdCadRates(args: {
  actorUserId?: string | null;
  recent?: number;
}): Promise<{ read: number; stored: number; latest: string | null }> {
  const observations = await fetchUsdCadObservations(args.recent ?? 10);
  const result = await prisma.exchangeRate.createMany({
    data: observations.map((item) => ({
      base: "USD",
      quote: "CAD",
      rateDate: new Date(item.date + "T00:00:00Z"),
      rate: item.rate,
      source: BANK_OF_CANADA,
    })),
    skipDuplicates: true,
  });
  const latest =
    observations
      .map((item) => item.date)
      .sort()
      .at(-1) ?? null;
  if (result.count > 0) {
    await writeAudit({
      actorUserId: args.actorUserId ?? null,
      action: "fx.usd_cad_rates_stored",
      entityType: "ExchangeRate",
      entityId: "USD/CAD",
      afterData: { stored: result.count, latest },
    });
  }
  return { read: observations.length, stored: result.count, latest };
}
