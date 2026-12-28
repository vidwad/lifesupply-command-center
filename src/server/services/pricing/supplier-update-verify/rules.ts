/**
 * The rules of the verification check on a supplier price update (docs/46
 * §5.6): which lines are sampled, and what must be true of each in the
 * store. Pure: no database, no request. The service reads the update's own
 * records and the store, hands both to these functions, and stores what
 * they say.
 *
 * The owner's rules these hold an update to: a listing the store already
 * had gets its regular price and nothing else (price = cost with the
 * heavy-item fee, times the multiplier); a listing on sale, or one whose
 * price needed no change, is left as it was; a new product is a hidden
 * draft carrying what the sheet gave; a listing the supplier dropped is
 * hidden, never deleted.
 */
import { costPlusPrice, landedCost, type RoundingMode } from "../supplier-price-update/cost-plus";

/** Lines one check samples, and the least a small group is given. */
export const VERIFY_SAMPLE_SIZE = 100;
export const VERIFY_MIN_PER_KIND = 10;
/** Store reads in flight at once, and how long one check may take. */
export const VERIFY_CONCURRENCY = 4;
export const VERIFY_TIME_BUDGET_MS = 75_000;
/** A check marked running for longer than this died with its request. */
export const VERIFY_STALE_MS = 3 * 60 * 1000;

export const VERIFY_KINDS = ["price_sent", "price_left", "created", "archived"] as const;
export type VerifyKind = (typeof VERIFY_KINDS)[number];

export const VERIFY_KIND_LABELS: Record<VerifyKind, string> = {
  price_sent: "Price sent",
  price_left: "Price left as it was",
  created: "New product created",
  archived: "Listing hidden",
};

/**
 * How many lines of each kind a sample takes. Every kind that has lines gets
 * up to VERIFY_MIN_PER_KIND, so a few created or hidden listings are not
 * crowded out by thousands of prices; the rest of the sample is shared in
 * proportion to what remains. Never more of a kind than it has.
 */
export function allocateSample(
  available: Readonly<Record<VerifyKind, number>>,
  size: number = VERIFY_SAMPLE_SIZE,
): Record<VerifyKind, number> {
  const have = (kind: VerifyKind) => Math.max(0, Math.floor(available[kind] ?? 0));
  const taken = { price_sent: 0, price_left: 0, created: 0, archived: 0 };
  const total = VERIFY_KINDS.reduce((sum, kind) => sum + have(kind), 0);
  let left = Math.max(0, Math.min(Math.floor(size), total));
  const floor = Math.min(VERIFY_MIN_PER_KIND, Math.floor(left / VERIFY_KINDS.length));
  for (const kind of VERIFY_KINDS) {
    taken[kind] = Math.min(have(kind), floor);
    left -= taken[kind];
  }
  // The rest in proportion, then one at a time to the kind with most unused.
  const spare = (kind: VerifyKind) => have(kind) - taken[kind];
  const spareTotal = VERIFY_KINDS.reduce((sum, kind) => sum + spare(kind), 0);
  if (spareTotal > 0 && left > 0) {
    const share = left;
    for (const kind of VERIFY_KINDS) {
      const extra = Math.min(spare(kind), Math.floor((share * spare(kind)) / spareTotal));
      taken[kind] += extra;
      left -= extra;
    }
  }
  while (left > 0) {
    const kind = [...VERIFY_KINDS].sort((a, b) => spare(b) - spare(a))[0]!;
    if (spare(kind) <= 0) break;
    taken[kind] += 1;
    left -= 1;
  }
  return taken;
}

export type Check = { label: string; ok: boolean; expected: string; found: string };

export type LineOutcome = "passed" | "failed" | "unreadable";

export type LineResult = {
  itemId: string;
  sku: string;
  name: string;
  kind: VerifyKind;
  outcome: LineOutcome;
  /** Why the line could not be read, when it could not. */
  note: string | null;
  checks: Check[];
};

/** How a product stands in the store, read just now. */
export type LiveState = {
  sku: string | null;
  name: string | null;
  /** The regular and promotional price a shopper is charged from. */
  price: number | null;
  salePrice: number | null;
  isVisible: boolean | null;
  availability: string | null;
  binPickingNumber: string | null;
  description: string;
};

/** The catalogue's copy of a listing, from the last product sync. */
export type CatalogueCopy = { name: string; description: string | null; syncedAt: Date | null };

const cents = (value: number | null | undefined): number | null =>
  value == null || !Number.isFinite(value) ? null : Math.round(value * 100);

const money = (value: number | null | undefined): string => {
  const c = cents(value);
  return c == null ? "none" : (c / 100).toFixed(2);
};

const sameMoney = (a: number | null | undefined, b: number | null | undefined): boolean =>
  cents(a) != null && cents(a) === cents(b);

/** No promotional price and a promotional price of zero are the same thing. */
const sameSale = (a: number | null | undefined, b: number | null | undefined): boolean =>
  (cents(a) ?? 0) === (cents(b) ?? 0);

const key = (value: string | null | undefined): string => (value ?? "").trim().toLowerCase();
const words = (value: string | null | undefined): string =>
  (value ?? "").replace(/\s+/g, " ").trim();
const shown = (value: string | null | undefined): string => words(value).slice(0, 120) || "none";

const day = (value: Date | null): string => (value ? value.toISOString().slice(0, 10) : "unknown");

function skuCheck(expected: string | null, live: LiveState): Check {
  return {
    label: "The listing is the one reviewed (same SKU)",
    ok: !!key(expected) && key(expected) === key(live.sku),
    expected: shown(expected),
    found: shown(live.sku),
  };
}

/**
 * That nothing but the price moved: the store's name and description against
 * the catalogue's copy from the last product sync. A copy synced after the
 * update was sent can only show a change made since that sync.
 */
function contentChecks(copy: CatalogueCopy | null, live: LiveState): Check[] {
  if (!copy) return [];
  const before = (copy.description ?? "").trim();
  const now = live.description.trim();
  return [
    {
      label: "Name not changed",
      ok: words(copy.name) === words(live.name),
      expected: shown(copy.name),
      found: shown(live.name),
    },
    {
      label: "Description not changed",
      ok: before === now,
      expected: `the catalogue's copy of ${day(copy.syncedAt)} (${before.length} characters)`,
      found: before === now ? "the same text" : `different text (${now.length} characters)`,
    },
  ];
}

export type PriceLine = {
  matchedSku: string | null;
  costPrice: number | null;
  heavyFee: number | null;
  /** The regular price the reviewer saw. */
  currentRegularPrice: number | null;
  proposedPrice: number | null;
};

export type PriceSettings = { multiplier: number; rounding: RoundingMode };

/** The price the owner's rule gives a line; null when it has no cost. */
export function rulePrice(line: PriceLine, settings: PriceSettings): number | null {
  if (line.costPrice == null || !Number.isFinite(line.costPrice)) return null;
  return costPlusPrice(
    landedCost(line.costPrice, line.heavyFee),
    settings.multiplier,
    settings.rounding,
  );
}

/** A line whose price the update sent to the store. */
export function checkPriceSent(args: {
  line: PriceLine;
  settings: PriceSettings;
  /** The attempt that sent it; null when the store already showed the price. */
  sent: { newPrice: number | null; oldSalePrice: number | null } | null;
  copy: CatalogueCopy | null;
  live: LiveState;
}): Check[] {
  const { line, settings, sent, copy, live } = args;
  const rule = rulePrice(line, settings);
  const checks: Check[] = [
    {
      label: "The approved price follows the rule (cost with heavy-item fee, times the multiplier)",
      ok: sameMoney(rule, line.proposedPrice),
      expected: rule == null ? "no cost on record" : money(rule),
      found: money(line.proposedPrice),
    },
  ];
  if (sent) {
    checks.push({
      label: "The price sent is the price approved",
      ok: sameMoney(sent.newPrice, line.proposedPrice),
      expected: money(line.proposedPrice),
      found: money(sent.newPrice),
    });
  }
  checks.push(
    {
      label: "The store shows the new regular price",
      ok: sameMoney(live.price, line.proposedPrice),
      expected: money(line.proposedPrice),
      found: money(live.price),
    },
    skuCheck(line.matchedSku, live),
  );
  if (sent) {
    checks.push({
      label: "Sale price not changed",
      ok: sameSale(live.salePrice, sent.oldSalePrice),
      expected: money(sent.oldSalePrice),
      found: money(live.salePrice),
    });
  }
  return [...checks, ...contentChecks(copy, live)];
}

/**
 * A line the update left alone. One already at the right price must still
 * show the price reviewed. One the send skipped (on sale, or the store's
 * price had moved since the review) is held only to "no price was sent":
 * its price in the store is expected to differ from the one reviewed, or to
 * have a sale that may since have ended, so neither is checked.
 */
export function checkPriceLeft(args: {
  line: PriceLine;
  /** True for a listing that needed no change; false for one the send skipped. */
  expectReviewedPrice: boolean;
  /** Whether any attempt of this update set a price on it that still stands. */
  hasStandingSend: boolean;
  copy: CatalogueCopy | null;
  live: LiveState;
}): Check[] {
  const { line, expectReviewedPrice, hasStandingSend, copy, live } = args;
  const checks: Check[] = [
    {
      label: "This update sent no price for it",
      ok: !hasStandingSend,
      expected: "no price sent",
      found: hasStandingSend ? "a price was sent" : "no price sent",
    },
  ];
  if (expectReviewedPrice) {
    checks.push({
      label: "The store still shows the regular price that was reviewed",
      ok: sameMoney(live.price, line.currentRegularPrice),
      expected: money(line.currentRegularPrice),
      found: money(live.price),
    });
  }
  return [...checks, skuCheck(line.matchedSku, live), ...contentChecks(copy, live)];
}

/** A product the update created, against what the request asked for. */
export function checkCreated(args: {
  asked: {
    sku: string;
    name: string;
    price: number | null;
    binPickingNumber: string;
    /** The description the request carried; null on a request from before it carried one. */
    description: string | null;
  };
  proposedPrice: number | null;
  live: LiveState;
}): Check[] {
  const { asked, proposedPrice, live } = args;
  const checks: Check[] = [
    skuCheck(asked.sku, live),
    {
      label: "Name as on the supplier's sheet",
      ok: words(asked.name) === words(live.name),
      expected: shown(asked.name),
      found: shown(live.name),
    },
    {
      label: "Created at the approved price",
      ok: sameMoney(asked.price, proposedPrice) && sameMoney(live.price, proposedPrice),
      expected: money(proposedPrice),
      found: money(live.price),
    },
    {
      label: "Carries the supplier's marker",
      ok: key(asked.binPickingNumber) === key(live.binPickingNumber),
      expected: shown(asked.binPickingNumber),
      found: shown(live.binPickingNumber),
    },
    {
      label: "Hidden from shoppers",
      ok: live.isVisible === false,
      expected: "hidden",
      found: live.isVisible === false ? "hidden" : live.isVisible ? "visible" : "not stated",
    },
    {
      label: "Cannot be bought",
      ok: live.availability === "disabled",
      expected: "disabled",
      found: shown(live.availability),
    },
  ];
  if (asked.description != null) {
    const want = asked.description.trim();
    const got = live.description.trim();
    checks.push({
      label: "Carries the supplier's description",
      ok: want === got,
      expected: `the description sent (${want.length} characters)`,
      found: want === got ? "the same text" : `different text (${got.length} characters)`,
    });
  }
  return checks;
}

/** A listing the update hid because the supplier no longer lists it. */
export function checkArchived(args: {
  sku: string | null;
  currentRegularPrice: number | null;
  copy: CatalogueCopy | null;
  live: LiveState;
}): Check[] {
  const { sku, currentRegularPrice, copy, live } = args;
  const checks: Check[] = [
    {
      label: "Still in the store (hidden, not deleted)",
      ok: true,
      expected: "the listing exists",
      found: "the listing exists",
    },
    {
      label: "Hidden from shoppers",
      ok: live.isVisible === false,
      expected: "hidden",
      found: live.isVisible === false ? "hidden" : live.isVisible ? "visible" : "not stated",
    },
    {
      label: "Cannot be bought",
      ok: live.availability === "disabled",
      expected: "disabled",
      found: shown(live.availability),
    },
    skuCheck(sku, live),
  ];
  if (currentRegularPrice != null) {
    checks.push({
      label: "Price not changed",
      ok: sameMoney(live.price, currentRegularPrice),
      expected: money(currentRegularPrice),
      found: money(live.price),
    });
  }
  return [...checks, ...contentChecks(copy, live)];
}

/** A line passes only when every one of its checks does. */
export const outcomeOf = (checks: readonly Check[]): LineOutcome =>
  checks.length > 0 && checks.every((check) => check.ok) ? "passed" : "failed";

/** The one check of a line whose listing the store says it does not have. */
export function missingFromStore(kind: VerifyKind): Check[] {
  return [
    {
      label:
        kind === "archived"
          ? "Still in the store (hidden, not deleted)"
          : "The listing is in the store",
      ok: false,
      expected: "the listing exists",
      found: "the store has no such listing",
    },
  ];
}

export type VerificationTotals = {
  checked: number;
  passed: number;
  failed: number;
  unreadable: number;
};

export function totalsOf(results: readonly LineResult[]): VerificationTotals {
  const count = (outcome: LineOutcome) => results.filter((r) => r.outcome === outcome).length;
  return {
    checked: results.length,
    passed: count("passed"),
    failed: count("failed"),
    unreadable: count("unreadable"),
  };
}
