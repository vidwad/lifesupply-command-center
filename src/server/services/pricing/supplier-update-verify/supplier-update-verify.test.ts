/**
 * The progress page's counts and the verification check on a supplier price
 * update (docs/46 §5.6): what is sampled, what each kind of line is held
 * to, how a check behaves against a stand-in store, and that none of it can
 * write to a store or to anything but its own record.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import { buildProgress, type GroupedLines } from "../supplier-update-progress/progress";

import {
  verifyLine,
  verifyLines,
  type SampledLine,
  type StoreProduct,
  type StoreReader,
} from "./check-lines";
import {
  allocateSample,
  checkArchived,
  checkCreated,
  checkPriceLeft,
  checkPriceSent,
  outcomeOf,
  rulePrice,
  totalsOf,
  VERIFY_SAMPLE_SIZE,
  type LiveState,
} from "./rules";

const settings = { multiplier: 1.6, rounding: "cent" as const };

const live = (overrides: Partial<LiveState> = {}): LiveState => ({
  sku: "ABC-1",
  name: "Folding Walker",
  price: 160,
  salePrice: null,
  isVisible: true,
  availability: "available",
  binPickingNumber: "BBM01",
  description: "<p>A sturdy walker.</p>",
  ...overrides,
});

const copy = {
  name: "Folding Walker",
  description: "<p>A sturdy walker.</p>",
  syncedAt: new Date("2026-12-27T22:40:00Z"),
};

const priceLine = {
  matchedSku: "ABC-1",
  costPrice: 100,
  heavyFee: null,
  currentRegularPrice: 150,
  proposedPrice: 160,
};

const failed = (checks: { label: string; ok: boolean }[]) =>
  checks.filter((check) => !check.ok).map((check) => check.label);

// --------------------------------------------------------------- sample ----

describe("which lines a check samples", () => {
  it("takes a hundred, with small groups represented beside thousands of prices", () => {
    const taken = allocateSample({ price_sent: 9000, price_left: 4000, created: 30, archived: 5 });
    expect(taken.price_sent + taken.price_left + taken.created + taken.archived).toBe(
      VERIFY_SAMPLE_SIZE,
    );
    expect(taken.archived).toBe(5);
    expect(taken.created).toBeGreaterThanOrEqual(10);
    expect(taken.price_sent).toBeGreaterThan(taken.price_left);
  });

  it("never takes more of a kind than it has, and takes everything when there is little", () => {
    expect(allocateSample({ price_sent: 7, price_left: 0, created: 2, archived: 0 })).toEqual({
      price_sent: 7,
      price_left: 0,
      created: 2,
      archived: 0,
    });
    expect(allocateSample({ price_sent: 0, price_left: 0, created: 0, archived: 0 })).toEqual({
      price_sent: 0,
      price_left: 0,
      created: 0,
      archived: 0,
    });
    const one = allocateSample({ price_sent: 500, price_left: 0, created: 0, archived: 0 });
    expect(one).toEqual({ price_sent: 100, price_left: 0, created: 0, archived: 0 });
  });

  it("fills the sample for any mix of counts", () => {
    for (const counts of [
      [3, 400, 12, 1],
      [50, 50, 50, 50],
      [1, 1, 1, 200],
      [99, 0, 0, 1],
      [20, 30, 25, 26],
    ]) {
      const available = {
        price_sent: counts[0]!,
        price_left: counts[1]!,
        created: counts[2]!,
        archived: counts[3]!,
      };
      const taken = allocateSample(available);
      const total = counts.reduce((sum, n) => sum + n, 0);
      expect(
        taken.price_sent + taken.price_left + taken.created + taken.archived,
        JSON.stringify(counts),
      ).toBe(Math.min(100, total));
      for (const kind of ["price_sent", "price_left", "created", "archived"] as const) {
        expect(taken[kind]).toBeLessThanOrEqual(available[kind]);
        expect(taken[kind]).toBeGreaterThanOrEqual(0);
      }
    }
  });
});

// ---------------------------------------------------------------- rules ----

describe("a price that was sent", () => {
  const sent = { newPrice: 160, oldSalePrice: null };

  it("passes when the store shows the rule's price and nothing else moved", () => {
    const checks = checkPriceSent({ line: priceLine, settings, sent, copy, live: live() });
    expect(failed(checks)).toEqual([]);
    expect(outcomeOf(checks)).toBe("passed");
    expect(checks.map((check) => check.label)).toEqual([
      "The approved price follows the rule (cost with heavy-item fee, times the multiplier)",
      "The price sent is the price approved",
      "The store shows the new regular price",
      "The listing is the one reviewed (same SKU)",
      "Sale price not changed",
      "Name not changed",
      "Description not changed",
    ]);
  });

  it("adds the heavy-item fee to the cost before the multiplier", () => {
    expect(rulePrice({ ...priceLine, heavyFee: 25 }, settings)).toBe(200);
    expect(rulePrice({ ...priceLine, costPrice: 12.35 }, settings)).toBe(19.76);
    expect(rulePrice({ ...priceLine, costPrice: null }, settings)).toBeNull();
  });

  it("fails each thing that is wrong, by name", () => {
    const wrongRule = checkPriceSent({
      line: { ...priceLine, proposedPrice: 170 },
      settings,
      sent: { newPrice: 170, oldSalePrice: null },
      copy,
      live: live({ price: 170 }),
    });
    expect(failed(wrongRule)).toEqual([
      "The approved price follows the rule (cost with heavy-item fee, times the multiplier)",
    ]);

    expect(
      failed(checkPriceSent({ line: priceLine, settings, sent, copy, live: live({ price: 150 }) })),
    ).toEqual(["The store shows the new regular price"]);
    expect(
      failed(
        checkPriceSent({ line: priceLine, settings, sent, copy, live: live({ sku: "OTHER" }) }),
      ),
    ).toEqual(["The listing is the one reviewed (same SKU)"]);
    expect(
      failed(
        checkPriceSent({ line: priceLine, settings, sent, copy, live: live({ salePrice: 99 }) }),
      ),
    ).toEqual(["Sale price not changed"]);
    expect(
      failed(
        checkPriceSent({
          line: priceLine,
          settings,
          sent,
          copy,
          live: live({ name: "Walker", description: "<p>Rewritten.</p>" }),
        }),
      ),
    ).toEqual(["Name not changed", "Description not changed"]);
    expect(
      failed(
        checkPriceSent({
          line: priceLine,
          settings,
          sent: { newPrice: 161, oldSalePrice: null },
          copy,
          live: live(),
        }),
      ),
    ).toEqual(["The price sent is the price approved"]);
  });

  it("treats no sale price and a sale price of zero as the same, and spacing as nothing", () => {
    const checks = checkPriceSent({
      line: priceLine,
      settings,
      sent: { newPrice: 160, oldSalePrice: 0 },
      copy: { ...copy, name: "Folding  Walker " },
      live: live({ salePrice: null, description: " <p>A sturdy walker.</p> " }),
    });
    expect(failed(checks)).toEqual([]);
  });

  it("a line the store already showed at the price has no attempt to compare", () => {
    const checks = checkPriceSent({ line: priceLine, settings, sent: null, copy, live: live() });
    expect(checks.map((check) => check.label)).not.toContain(
      "The price sent is the price approved",
    );
    expect(outcomeOf(checks)).toBe("passed");
  });

  it("never stores a description: only how long it is", () => {
    const long = "<p>" + "secret words ".repeat(50) + "</p>";
    const checks = checkPriceSent({
      line: priceLine,
      settings,
      sent,
      copy: { ...copy, description: long },
      live: live({ description: long + "!" }),
    });
    expect(JSON.stringify(checks)).not.toContain("secret words");
  });
});

describe("a price that was left alone", () => {
  it("passes when no price was sent and the store shows the price reviewed", () => {
    const checks = checkPriceLeft({
      line: priceLine,
      expectReviewedPrice: true,
      hasStandingSend: false,
      copy,
      live: live({ price: 150, salePrice: 120 }),
    });
    expect(outcomeOf(checks)).toBe("passed");
  });

  it("fails when a price was sent after all, or the store's price is another", () => {
    expect(
      failed(
        checkPriceLeft({
          line: priceLine,
          expectReviewedPrice: true,
          hasStandingSend: true,
          copy,
          live: live({ price: 150 }),
        }),
      ),
    ).toEqual(["This update sent no price for it"]);
    expect(
      failed(
        checkPriceLeft({
          line: priceLine,
          expectReviewedPrice: true,
          hasStandingSend: false,
          copy,
          live: live({ price: 160 }),
        }),
      ),
    ).toEqual(["The store still shows the regular price that was reviewed"]);
  });
});

describe("a price the send skipped", () => {
  it("is not held to the price reviewed: the store's price had moved, or a sale may have ended", () => {
    // Skipped because the store's price changed since the review.
    const moved = checkPriceLeft({
      line: priceLine,
      expectReviewedPrice: false,
      hasStandingSend: false,
      copy,
      live: live({ price: 172.5 }),
    });
    expect(outcomeOf(moved)).toBe("passed");
    expect(moved.map((check) => check.label)).not.toContain(
      "The store still shows the regular price that was reviewed",
    );
    // Skipped on sale, and the sale has ended since.
    const saleOver = checkPriceLeft({
      line: priceLine,
      expectReviewedPrice: false,
      hasStandingSend: false,
      copy,
      live: live({ price: 150, salePrice: null }),
    });
    expect(outcomeOf(saleOver)).toBe("passed");
  });

  it("still fails when a price of this update stands on it", () => {
    expect(
      failed(
        checkPriceLeft({
          line: priceLine,
          expectReviewedPrice: false,
          hasStandingSend: true,
          copy,
          live: live({ price: 160 }),
        }),
      ),
    ).toEqual(["This update sent no price for it"]);
  });
});

describe("a product that was created", () => {
  const asked = {
    sku: "ABC-1",
    name: "Folding Walker",
    price: 160,
    binPickingNumber: "BBM01",
    description: "<p>Folding Walker</p>",
  };
  const draft = live({
    isVisible: false,
    availability: "disabled",
    description: "<p>Folding Walker</p>",
  });

  it("passes as a hidden draft with what the sheet gave", () => {
    expect(outcomeOf(checkCreated({ asked, proposedPrice: 160, live: draft }))).toBe("passed");
  });

  it("fails when it can be seen or bought, or does not carry what was asked", () => {
    expect(
      failed(checkCreated({ asked, proposedPrice: 160, live: { ...draft, isVisible: true } })),
    ).toEqual(["Hidden from shoppers"]);
    expect(
      failed(
        checkCreated({ asked, proposedPrice: 160, live: { ...draft, availability: "available" } }),
      ),
    ).toEqual(["Cannot be bought"]);
    expect(
      failed(
        checkCreated({
          asked,
          proposedPrice: 160,
          live: { ...draft, price: 1, binPickingNumber: null, description: "", name: "X" },
        }),
      ),
    ).toEqual([
      "Name as on the supplier's sheet",
      "Created at the approved price",
      "Carries the supplier's marker",
      "Carries the supplier's description",
    ]);
    // An isVisible the store did not state is not "hidden".
    expect(
      failed(checkCreated({ asked, proposedPrice: 160, live: { ...draft, isVisible: null } })),
    ).toEqual(["Hidden from shoppers"]);
  });

  it("does not ask for a description of a product created before one was sent", () => {
    const checks = checkCreated({
      asked: { ...asked, description: null },
      proposedPrice: 160,
      live: { ...draft, description: "" },
    });
    expect(outcomeOf(checks)).toBe("passed");
  });
});

describe("a listing that was hidden", () => {
  const hidden = live({ isVisible: false, availability: "disabled", price: 150 });

  it("passes when it is hidden, cannot be bought, and is otherwise as it was", () => {
    const checks = checkArchived({ sku: "ABC-1", currentRegularPrice: 150, copy, live: hidden });
    expect(outcomeOf(checks)).toBe("passed");
  });

  it("fails when it is still shown, still for sale, or changed", () => {
    expect(
      failed(
        checkArchived({
          sku: "ABC-1",
          currentRegularPrice: 150,
          copy,
          live: { ...hidden, isVisible: true, availability: "available", price: 10 },
        }),
      ),
    ).toEqual(["Hidden from shoppers", "Cannot be bought", "Price not changed"]);
  });
});

describe("totals", () => {
  it("a line with no checks is never a pass", () => {
    expect(outcomeOf([])).toBe("failed");
  });
  it("counts each outcome", () => {
    const line = (outcome: "passed" | "failed" | "unreadable") => ({
      itemId: outcome,
      sku: "S",
      name: "N",
      kind: "price_sent" as const,
      outcome,
      note: null,
      checks: [],
    });
    expect(totalsOf([line("passed"), line("passed"), line("failed"), line("unreadable")])).toEqual({
      checked: 4,
      passed: 2,
      failed: 1,
      unreadable: 1,
    });
  });
});

// ---------------------------------------------------- against a store ----

const storeProduct = (overrides: Partial<StoreProduct> = {}): StoreProduct => ({
  ...live(),
  baseVariantId: "9001",
  ...overrides,
});

const sampled = (overrides: Partial<SampledLine> = {}): SampledLine => ({
  itemId: "i1",
  kind: "price_sent",
  sku: "ABC-1",
  name: "Folding Walker",
  price: priceLine,
  neededNoChange: true,
  copy,
  productSourceId: "501",
  variantSourceId: "9001",
  sent: { scope: "product", productId: "501", variantId: null, newPrice: 160, oldSalePrice: null },
  created: null,
  archivedProductId: null,
  ...overrides,
});

type FakeVariant = { sku: string | null; price: number | null; salePrice: number | null };

function fakeStore(
  products: Record<string, StoreProduct>,
  variants: Record<string, FakeVariant> = {},
): StoreReader & { calls: string[] } {
  const calls: string[] = [];
  const missing = {
    ok: false as const,
    status: 404,
    message: "BigCommerce returned HTTP 404 reading the listing.",
  };
  return {
    calls,
    product: async (productId) => {
      calls.push(`product ${productId}`);
      const product = products[productId];
      return product ? { ok: true, product } : missing;
    },
    variant: async (productId, variantId) => {
      calls.push(`variant ${productId}/${variantId}`);
      const variant = variants[`${productId}/${variantId}`];
      return variant ? { ok: true, variant } : missing;
    },
  };
}

describe("checking a line against the store", () => {
  it("reads the product once for a price on a product without options", async () => {
    const store = fakeStore({ "501": storeProduct() });
    const result = await verifyLine(sampled(), settings, store);
    expect(result).toMatchObject({ outcome: "passed", kind: "price_sent", note: null });
    expect(store.calls).toEqual(["product 501"]);
  });

  it("reads the variant for a price that is a variant's own", async () => {
    const store = fakeStore(
      { "501": storeProduct({ sku: "PARENT", price: 10, baseVariantId: null }) },
      { "501/77": { sku: "ABC-1", price: 160, salePrice: null } },
    );
    const result = await verifyLine(
      sampled({
        sent: {
          scope: "variant",
          productId: "501",
          variantId: "77",
          newPrice: 160,
          oldSalePrice: null,
        },
      }),
      settings,
      store,
    );
    expect(result.outcome).toBe("passed");
    expect(store.calls).toEqual(["product 501", "variant 501/77"]);
  });

  it("a variant that takes its price from its product is read as the product's price", async () => {
    const store = fakeStore(
      { "501": storeProduct({ price: 150, baseVariantId: null }) },
      { "501/9001": { sku: "ABC-1", price: null, salePrice: null } },
    );
    const result = await verifyLine(sampled({ kind: "price_left", sent: null }), settings, store);
    expect(result.outcome).toBe("passed");
  });

  it("reports a wrong price as a failed line with what was expected and found", async () => {
    const store = fakeStore({ "501": storeProduct({ price: 155 }) });
    const result = await verifyLine(sampled(), settings, store);
    expect(result.outcome).toBe("failed");
    expect(result.checks.find((check) => !check.ok)).toEqual({
      label: "The store shows the new regular price",
      ok: false,
      expected: "160.00",
      found: "155.00",
    });
  });

  it("a listing the store does not have is a failure; a read that failed is not", async () => {
    const gone = await verifyLine(sampled({ kind: "archived" }), settings, fakeStore({}));
    expect(gone.outcome).toBe("failed");
    expect(gone.checks[0]).toMatchObject({ found: "the store has no such listing" });

    const down: StoreReader = {
      product: async () => ({ ok: false, status: 503, message: "BigCommerce returned HTTP 503." }),
      variant: async () => ({ ok: false, status: 503, message: "x" }),
    };
    expect(await verifyLine(sampled(), settings, down)).toMatchObject({
      outcome: "unreadable",
      note: "BigCommerce returned HTTP 503.",
      checks: [],
    });
  });

  it("a line with no store id, or ids that do not place the price, cannot be read", async () => {
    const store = fakeStore({ "501": storeProduct({ baseVariantId: "9999" }) });
    expect(
      await verifyLine(sampled({ sent: null, productSourceId: null }), settings, store),
    ).toMatchObject({ outcome: "unreadable" });
    expect(await verifyLine(sampled({ sent: null }), settings, store)).toMatchObject({
      outcome: "unreadable",
    });
    expect(
      await verifyLine(sampled({ kind: "created", created: null }), settings, store),
    ).toMatchObject({ outcome: "unreadable" });
  });

  it("checks a created product by the id the store gave it", async () => {
    const store = fakeStore({
      "777": storeProduct({
        isVisible: false,
        availability: "disabled",
        description: "<p>Folding Walker</p>",
      }),
    });
    const result = await verifyLine(
      sampled({
        kind: "created",
        sent: null,
        productSourceId: null,
        created: {
          productId: "777",
          name: "Folding Walker",
          price: 160,
          binPickingNumber: "BBM01",
          description: "<p>Folding Walker</p>",
        },
      }),
      settings,
      store,
    );
    expect(result.outcome).toBe("passed");
    expect(store.calls).toEqual(["product 777"]);
  });

  it("works a whole sample, stops at the deadline, and survives a reader that throws", async () => {
    const store = fakeStore({ "501": storeProduct() });
    const lines = Array.from({ length: 30 }, (_, i) => sampled({ itemId: `i${i}` }));
    const { results: all } = await verifyLines({
      lines,
      settings,
      reader: store,
      deadline: Date.now() + 60_000,
    });
    expect(all).toHaveLength(30);
    expect(all.map((r) => r.itemId)).toEqual(lines.map((l) => l.itemId));

    let ticks = 0;
    const { results: some } = await verifyLines({
      lines,
      settings,
      reader: store,
      deadline: 5,
      now: () => (ticks += 1),
    });
    expect(some.length).toBeGreaterThan(0);
    expect(some.length).toBeLessThan(30);

    const broken: StoreReader = {
      product: async () => {
        throw new Error("boom");
      },
      variant: async () => {
        throw new Error("boom");
      },
    };
    const { results: thrown } = await verifyLines({
      lines: lines.slice(0, 2),
      settings,
      reader: broken,
      deadline: Date.now() + 60_000,
    });
    expect(thrown).toEqual([
      expect.objectContaining({ outcome: "unreadable", note: "boom" }),
      expect.objectContaining({ outcome: "unreadable", note: "boom" }),
    ]);
  });
});

describe("when the store asks for fewer requests", () => {
  it("starts no further line, and says so", async () => {
    let reads = 0;
    const busy: StoreReader = {
      product: async () => {
        reads += 1;
        return reads <= 2
          ? { ok: true, product: storeProduct() }
          : {
              ok: false,
              status: 429,
              message: "BigCommerce returned HTTP 429 reading the listing.",
            };
      },
      variant: async () => ({ ok: false, status: 429, message: "x" }),
    };
    const lines = Array.from({ length: 40 }, (_, i) => sampled({ itemId: `i${i}` }));
    const { results, rateLimited } = await verifyLines({
      lines,
      settings,
      reader: busy,
      deadline: Date.now() + 60_000,
    });
    expect(rateLimited).toBe(true);
    // The lines in flight when it was said finish; none after them starts.
    expect(reads).toBeLessThanOrEqual(8);
    expect(results.length).toBeLessThan(10);
    expect(results.filter((r) => r.outcome === "passed")).toHaveLength(2);
    expect(results.every((r) => r.outcome !== "failed")).toBe(true);
  });

  it("a skipped line among the sample is checked without the reviewed price", async () => {
    const store = fakeStore({ "501": storeProduct({ price: 172.5 }) });
    const skipped = await verifyLine(
      sampled({ kind: "price_left", sent: null, neededNoChange: false }),
      settings,
      store,
    );
    expect(skipped.outcome).toBe("passed");
    const unchanged = await verifyLine(
      sampled({ kind: "price_left", sent: null, neededNoChange: true }),
      settings,
      store,
    );
    expect(unchanged.outcome).toBe("failed");
  });
});

// ------------------------------------------------------------- progress ----

describe("the progress page's counts", () => {
  const row = (
    kind: string,
    status: string,
    sendStatus: string | null,
    n: number,
    up = 0,
    down = 0,
    already = 0,
  ): GroupedLines => ({ kind, status, sendStatus, n, up, down, already });

  it("splits prices sent into upward, downward and the same, and counts what is left", () => {
    const progress = buildProgress([
      row("price_update", "ready", "sent", 100, 70, 20),
      row("price_update", "ready", null, 40, 30, 10),
      row("price_update", "ready", "failed", 5, 5, 0),
      row("price_update", "ready", "skipped", 8, 8, 0),
      row("price_update", "ready", "refused", 2, 0, 2),
      row("price_update", "ready", "rolled_back", 3, 3, 0),
      row("price_update", "unchanged", null, 60),
      row("price_update", "needs_review", null, 4, 4, 0),
      row("price_update", "blocked", null, 6),
      row("price_update", "excluded", null, 1),
    ]);
    expect(progress.prices).toEqual({
      approved: 158,
      done: 100,
      waiting: 45,
      skipped: 8,
      refused: 2,
      failed: 5,
      undone: 3,
      raised: 70,
      lowered: 20,
      same: 10,
      alreadyAtPrice: 0,
      toRaise: 35,
      toLower: 10,
      noChangeNeeded: 60,
    });
    expect(progress).toMatchObject({ needsDecision: 4, blocked: 6, excluded: 1 });
  });

  it("does not count a price the store already showed as adjusted by this update", () => {
    const progress = buildProgress([row("price_update", "ready", "sent", 20, 9, 4, 5)]);
    expect(progress.prices).toMatchObject({
      done: 20,
      raised: 9,
      lowered: 4,
      alreadyAtPrice: 5,
      same: 2,
    });
  });

  it("a failed line waits to be retried: it is in waiting, and counted once in approved", () => {
    const progress = buildProgress([
      row("price_update", "ready", "failed", 5),
      row("price_update", "ready", null, 3),
      row("price_update", "ready", "sent", 2),
    ]);
    expect(progress.prices).toMatchObject({ approved: 10, waiting: 8, failed: 5, done: 2 });
  });

  it("counts new products added and listings archived on their own", () => {
    const progress = buildProgress([
      row("new_product", "ready", "sent", 12),
      row("new_product", "ready", null, 3),
      row("new_product", "needs_review", null, 50),
      row("not_on_list", "ready", "sent", 7),
      row("not_on_list", "ready", "rolled_back", 1),
      row("not_on_list", "excluded", null, 9),
    ]);
    expect(progress.newProducts).toMatchObject({ approved: 15, done: 12, waiting: 3 });
    expect(progress.archived).toMatchObject({ approved: 8, done: 7, undone: 1, waiting: 0 });
    expect(progress.prices.approved).toBe(0);
    expect(progress).toMatchObject({ needsDecision: 50, excluded: 9 });
  });
});

// --------------------------------------------------------- source guards ----

describe("the check and the page can only read a store", () => {
  const ROOT = join(__dirname, "../../../../..");
  const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");
  const stripComments = (source: string): string =>
    source.replace(/\/\*[\s\S]*?\*\//g, " ").replace(/(^|[^:])\/\/.*$/gm, "$1");

  const READER = "src/server/integrations/bigcommerce/listing-audit-read.ts";
  const DIR = "src/server/services/pricing/supplier-update-verify";
  const VERIFY = `${DIR}/verify.ts`;
  const LINES = `${DIR}/check-lines.ts`;
  const RULES = `${DIR}/rules.ts`;
  const PROGRESS = "src/server/services/pricing/supplier-update-progress/progress.ts";
  const APP = "src/app/(dashboard)/products/pricing/supplier-progress";
  const PAGE = `${APP}/[id]/page.tsx`;
  const ACTIONS = `${APP}/actions.ts`;
  const FORMS = `${APP}/forms.tsx`;

  const WRITERS =
    /regular-price-write|listing-visibility-write|product-create-write|price-writeback|catalog-publish|bigcommerce\/client/;

  it("the store reader makes one GET and nothing else", () => {
    const code = stripComments(read(READER));
    expect(code.match(/fetch\(/g)).toHaveLength(1);
    expect(new Set(code.match(/method:\s*"[A-Z]+"/g))).toEqual(new Set(['method: "GET"']));
    expect(code).not.toMatch(/"(POST|PUT|PATCH|DELETE)"|JSON\.stringify/);
  });

  it("the check imports the store's readers and no writer, and writes only its own record", () => {
    const code = stripComments(read(VERIFY));
    const integrations = [...code.matchAll(/from "@\/server\/integrations\/([^"]+)"/g)].map(
      (match) => match[1],
    );
    expect(integrations.sort()).toEqual([
      "bigcommerce/listing-audit-read",
      "bigcommerce/listing-read",
      "bigcommerce/store-credentials",
    ]);
    expect(code).not.toMatch(WRITERS);
    expect(code).not.toMatch(/\bfetch\(|@\/server\/inngest|getOpenAiClient/);
    expect(code).not.toMatch(/supplier-price-send\/send|supplier-listing-archive\/archive/);
    expect(code).not.toMatch(/supplier-product-create\/create/);
    const writes = [
      ...code.matchAll(
        /prisma\.(\w+)\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\b/g,
      ),
    ].map((match) => `${match[1]}.${match[2]}`);
    expect(new Set(writes)).toEqual(
      new Set([
        "supplierUpdateVerification.create",
        "supplierUpdateVerification.update",
        "supplierUpdateVerification.updateMany",
      ]),
    );
    expect(code).not.toMatch(/\$executeRaw|\$queryRawUnsafe|\$transaction/);
    expect(code).not.toMatch(/INSERT |UPDATE |DELETE |\bimport\(|\brequire\(/);
    // Every module it imports, by name: a new one is a deliberate edit here.
    const imports = [...code.matchAll(/from "([^"]+)"/g)].map((match) => match[1]);
    expect(imports.sort()).toEqual(
      [
        "@prisma/client",
        "@/lib/feature-flags",
        "@/server/audit",
        "@/server/db/client",
        "@/server/integrations/bigcommerce/listing-audit-read",
        "@/server/integrations/bigcommerce/listing-read",
        "@/server/integrations/bigcommerce/store-credentials",
        "@/server/services/feature-flags",
        "../supplier-price-send/run-state",
        "../supplier-price-update/cost-plus",
        "../validation",
        "./check-lines",
        "./rules",
      ].sort(),
    );
    // It waits for a price send, and closes a check that died with its request.
    expect(code).toContain("runIsLive(run, now)");
    expect(code).toContain("inNightlySyncWindow(now)");
    // It needs no write switch: the check's permission and the module's own flag.
    expect(code).toContain('export const VERIFY_PERMISSION = "pricing.run_checks";');
    expect(code).toContain("await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);");
    expect(code).not.toMatch(/EXTERNAL_WRITEBACKS|SUPPLIER_PRICE_WRITES|SUPPLIER_LISTING_ARCHIVE/);
  });

  it.each([LINES, RULES])("%s has no database, no request and no integration", (file) => {
    const code = stripComments(read(file));
    expect(code).not.toMatch(/@\/server\/db|@\/server\/integrations|@prisma\/client|\bfetch\(/);
  });

  it.each([PROGRESS, PAGE])("%s only reads", (file) => {
    const code = stripComments(read(file));
    expect(code).not.toMatch(/@\/server\/integrations\/|@\/server\/inngest|\bfetch\(/);
    expect(code).not.toMatch(
      /prisma\.\w+\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\b/,
    );
    expect(code).not.toMatch(/\$executeRaw|\$queryRawUnsafe|\$transaction/);
    expect(code).not.toMatch(/INSERT |UPDATE |DELETE /);
    expect(code).not.toMatch(/supplier-price-send\/(send|run)"|archive\/archive"|create\/create"/);
  });

  it("the page's only action is the check, behind its permission", () => {
    const actions = stripComments(read(ACTIONS));
    expect(actions.match(/export async function/g)).toHaveLength(1);
    expect(actions).toContain("await requirePermission(PERMISSIONS.PRICING_RUN_CHECKS);");
    const services = [...actions.matchAll(/from "@\/server\/services\/([^"]+)"/g)].map((m) => m[1]);
    expect(services.sort()).toEqual([
      "pricing/supplier-update-verify/verify",
      "pricing/validation",
    ]);
    expect(read(FORMS)).toContain("runSupplierUpdateVerificationAction");
    expect(read(PAGE)).toContain("await requirePermission(PERMISSIONS.PRICING_VIEW);");
  });
});
