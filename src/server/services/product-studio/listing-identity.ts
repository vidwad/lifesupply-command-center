/**
 * Does the live BigCommerce listing look like the product this project was
 * started from? (DAT-01j, December 10, 2026.)
 *
 * Until the store-scoped keys landed, two stores' products with the same
 * BigCommerce id shared one row, and the row could switch to the other
 * store's product between a project's creation and its publish. Six
 * LifeSupply.ca listings received another product's description and images
 * that way. A project records the product's name when it is created
 * (`title`), and publishing already reads the live listing for its restore
 * snapshot, so the two can be compared before anything is sent.
 *
 * The test: the live name's significant words (three or more characters,
 * not only digits) are looked for in the recorded name, and the listing
 * passes when at least half are present. On production's 813 published
 * products it passed every legitimate publish (793 exact matches) and failed
 * exactly the six wrong ones. A live name with no significant words passes:
 * there is nothing to judge it by.
 */
export type ListingIdentity = {
  ok: boolean;
  /** Significant words in the live name. */
  words: number;
  /** How many of them appear in the recorded name. */
  matched: number;
};

/**
 * Whether a listing still looks like the product a project was started for,
 * by the project's recorded title or its researched (confirmed) title, as
 * the publish checks it. Five projects failed this on December 30, 2026: their
 * product row had switched to another product before DAT-01j (2026-12-29 owner
 * report: a Labstix project pointing at a SECA 354 scale).
 */
export function projectMatchesListing(
  project: { title: string; confirmedTitle: string | null },
  listingName: string | null | undefined,
): boolean {
  return [project.title, project.confirmedTitle]
    .filter((name): name is string => Boolean(name))
    .some((name) => listingMatchesProject(listingName, name).ok);
}

function significantWords(text: string): string[] {
  const words = text
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !/^[0-9]+$/.test(w));
  return [...new Set(words)];
}

export function listingMatchesProject(
  liveName: string | null | undefined,
  recordedName: string | null | undefined,
): ListingIdentity {
  const words = significantWords(liveName ?? "");
  if (words.length === 0) return { ok: true, words: 0, matched: 0 };
  const recorded = (recordedName ?? "").toLowerCase();
  const matched = words.filter((w) => recorded.includes(w)).length;
  return { ok: matched * 2 >= words.length, words: words.length, matched };
}
