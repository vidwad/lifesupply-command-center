/**
 * Which imported figure counts (MI-01, docs/49 §4). Pure.
 *
 * Every fact belongs to the import run that brought it. For each key (a
 * campaign and day, or a campaign, day and conversion action) the figure that
 * counts is the one from the latest confirmed run that holds the key; a
 * reversed, pending or discarded run never counts. Importing the same days
 * again therefore replaces them rather than adding to them, and reversing a
 * run brings back whatever the run before it said, with nothing deleted.
 */

export type RunStatus = "pending" | "confirmed" | "discarded" | "reversed";

export type RunStamp = { id?: string; status: string; confirmedAt: Date | null };

/** The fact per key from the latest confirmed run; others are dropped. */
export function currentFacts<T extends { run: RunStamp }>(
  facts: readonly T[],
  keyOf: (fact: T) => string,
): T[] {
  const best = new Map<string, T>();
  for (const fact of facts) {
    if (fact.run.status !== "confirmed" || !fact.run.confirmedAt) continue;
    const key = keyOf(fact);
    const held = best.get(key);
    const later =
      !held ||
      fact.run.confirmedAt > held.run.confirmedAt! ||
      // Two runs confirmed in the same millisecond: the later id, so the
      // choice never depends on the order rows were read in.
      (fact.run.confirmedAt.getTime() === held.run.confirmedAt!.getTime() &&
        (fact.run.id ?? "") > (held.run.id ?? ""));
    if (later) best.set(key, fact);
  }
  return [...best.values()];
}

export const campaignDayKey = (fact: { adCampaignId: string; date: Date | string }): string =>
  `${fact.adCampaignId}|${typeof fact.date === "string" ? fact.date : fact.date.toISOString().slice(0, 10)}`;

export const conversionKey = (fact: {
  adCampaignId: string;
  date: Date | string;
  conversionAction: string;
}): string => `${campaignDayKey(fact)}|${fact.conversionAction}`;

export const itemDayKey = (fact: {
  adCampaignId: string;
  date: Date | string;
  itemId: string;
}): string => `${campaignDayKey(fact)}|${fact.itemId}`;

/** How long a staged import waits for confirmation before it cannot be confirmed. */
export const PENDING_IMPORT_HOURS = 24;

export function pendingExpired(createdAt: Date, now: Date): boolean {
  return now.getTime() - createdAt.getTime() > PENDING_IMPORT_HOURS * 3_600_000;
}
