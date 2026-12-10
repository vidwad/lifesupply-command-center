/**
 * Fill `Order.channelId` from the payload already stored on each order
 * (DAT-01g, December 10, 2026).
 *
 * Every synced order keeps its raw BigCommerce payload in `metadata.bcRaw`,
 * which carries `channel_id`. The order sync writes the column for every
 * order it touches from now on; this fills the rest without reading the
 * store, so the channel of every historical order is known before any
 * Catalyst prelaunch channel places a test order. Only rows whose column is
 * still null and whose payload carries a positive integer channel are
 * written; a payload without one stays null, visibly. The regex and the
 * bigint guard keep a value that would overflow the integer column out of
 * the cast, so a bad payload cannot abort a batch. Nothing else changes and
 * nothing is deleted.
 */
import { Prisma, type PrismaClient } from "@prisma/client";

import { prisma } from "@/server/db/client";

export type ChannelBacklog = {
  storeId: string;
  /** Orders still without a channel. */
  pending: number;
  /** Of those, how many have a usable channel in their payload. */
  fillable: number;
};

/** Read-only: what the backfill would touch, per store. */
export function channelBacklogSql(storeId?: string): Prisma.Sql {
  const storeClause = storeId ? Prisma.sql`AND o."storeId" = ${storeId}` : Prisma.empty;
  return Prisma.sql`
    SELECT
      o."storeId" AS "storeId",
      count(*)::int AS pending,
      count(*) FILTER (WHERE (o.metadata -> 'bcRaw' ->> 'channel_id') ~ '^[1-9][0-9]{0,9}$')::int AS fillable
    FROM orders o
    WHERE o."channelId" IS NULL
      AND o."sourceSystem" = 'bigcommerce'
      ${storeClause}
    GROUP BY 1
  `;
}

/**
 * The write, in batches by primary key so each statement stays short on the
 * production database. Returns rows changed.
 */
export async function applyChannelBackfill(
  args: { storeId?: string; batchSize?: number },
  db: Pick<PrismaClient, "$executeRaw"> = prisma,
): Promise<number> {
  const batch = Math.max(1, Math.min(args.batchSize ?? 5000, 20000));
  const storeClause = args.storeId ? Prisma.sql`AND i."storeId" = ${args.storeId}` : Prisma.empty;
  let total = 0;
  for (;;) {
    const changed = await db.$executeRaw(Prisma.sql`
      UPDATE orders o
      SET "channelId" = (o.metadata -> 'bcRaw' ->> 'channel_id')::int
      WHERE o.id IN (
        SELECT i.id FROM orders i
        WHERE i."channelId" IS NULL
          AND i."sourceSystem" = 'bigcommerce'
          AND (i.metadata -> 'bcRaw' ->> 'channel_id') ~ '^[1-9][0-9]{0,9}$'
          AND (i.metadata -> 'bcRaw' ->> 'channel_id')::bigint < 2147483648
          ${storeClause}
        LIMIT ${batch}
      )
    `);
    total += changed;
    if (changed < batch) break;
  }
  return total;
}

export async function backfillOrderChannel(args: {
  storeId?: string;
  apply: boolean;
}): Promise<{ backlog: ChannelBacklog[]; ordersFilled: number; applied: boolean }> {
  const backlog = await prisma.$queryRaw<ChannelBacklog[]>(channelBacklogSql(args.storeId));
  const fillable = backlog.reduce((n, row) => n + row.fillable, 0);
  if (!args.apply || fillable === 0) return { backlog, ordersFilled: 0, applied: false };
  const ordersFilled = await applyChannelBackfill({ storeId: args.storeId });
  return { backlog, ordersFilled, applied: true };
}
