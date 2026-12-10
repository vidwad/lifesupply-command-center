/**
 * The channel backfill's queries by shape, and its batching: it fills only
 * null channels from a positive-integer payload value, in bounded batches,
 * and stops when a batch comes back short.
 */
import { describe, expect, it, vi } from "vitest";

import { applyChannelBackfill, channelBacklogSql } from "./backfill-order-channel";

const flat = (sql: string) => sql.replace(/\s+/g, " ");

describe("channelBacklogSql", () => {
  it("counts only synced orders without a channel, and those fillable from the payload", () => {
    const sql = flat(channelBacklogSql().text);
    expect(sql).toContain(`WHERE o."channelId" IS NULL AND o."sourceSystem" = 'bigcommerce'`);
    expect(sql).toContain(`'channel_id') ~ '^[1-9][0-9]{0,9}$')::int AS fillable`);
    expect(channelBacklogSql("s1").values).toEqual(["s1"]);
    expect(flat(channelBacklogSql("s1").text)).toContain(`AND o."storeId" = $1`);
  });
});

describe("applyChannelBackfill", () => {
  it("updates only null channels from a positive-integer payload value, in batches, until a short batch", async () => {
    const executeRaw = vi
      .fn()
      .mockResolvedValueOnce(5000)
      .mockResolvedValueOnce(5000)
      .mockResolvedValueOnce(12);
    const total = await applyChannelBackfill({}, { $executeRaw: executeRaw } as never);
    expect(total).toBe(10012);
    expect(executeRaw).toHaveBeenCalledTimes(3);
    const sql = flat((executeRaw.mock.calls[0]?.[0] as { text: string }).text);
    expect(sql).toContain(
      `UPDATE orders o SET "channelId" = (o.metadata -> 'bcRaw' ->> 'channel_id')::int`,
    );
    expect(sql).toContain(`WHERE i."channelId" IS NULL AND i."sourceSystem" = 'bigcommerce'`);
    expect(sql).toContain(`~ '^[1-9][0-9]{0,9}$'`);
    expect(sql).toContain(`::bigint < 2147483648`);
    expect(sql).toContain(`LIMIT $1`);
    expect(sql).not.toMatch(/DELETE|"customerId"|status/);
  });

  it("scopes to a store when asked and stops after one short batch", async () => {
    const executeRaw = vi.fn().mockResolvedValueOnce(3);
    const total = await applyChannelBackfill({ storeId: "s1", batchSize: 100 }, {
      $executeRaw: executeRaw,
    } as never);
    expect(total).toBe(3);
    expect(executeRaw).toHaveBeenCalledTimes(1);
    const call = executeRaw.mock.calls[0]?.[0] as { text: string; values: unknown[] };
    expect(flat(call.text)).toContain(`AND i."storeId" = $1 LIMIT $2`);
    expect(call.values).toEqual(["s1", 100]);
  });
});
