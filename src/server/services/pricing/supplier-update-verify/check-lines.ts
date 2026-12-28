/**
 * Works a sample of an update's lines through the store reader and the
 * rules (docs/46 §5.6). No database and no store client of its own: the
 * reader is handed in, so this can be run against a stand-in store in tests
 * and can never do more to a store than the reader it is given.
 */
import { resolveSendTarget } from "../supplier-price-send/rules";

import {
  checkArchived,
  checkCreated,
  checkPriceLeft,
  checkPriceSent,
  missingFromStore,
  outcomeOf,
  VERIFY_CONCURRENCY,
  type CatalogueCopy,
  type Check,
  type LineResult,
  type LiveState,
  type PriceLine,
  type PriceSettings,
  type VerifyKind,
} from "./rules";

export type StoreProduct = LiveState & { baseVariantId: string | null };
export type StoreVariant = { sku: string | null; price: number | null; salePrice: number | null };
type ReadFailure = { ok: false; status: number | "network" | "shape"; message: string };

/** What the check may ask a store: two reads, and nothing else. */
export type StoreReader = {
  product(productId: string): Promise<{ ok: true; product: StoreProduct } | ReadFailure>;
  variant(
    productId: string,
    variantId: string,
  ): Promise<{ ok: true; variant: StoreVariant } | ReadFailure>;
};

export type SampledLine = {
  itemId: string;
  kind: VerifyKind;
  sku: string;
  name: string;
  price: PriceLine;
  /** For a line left alone: true when it needed no change, false when the send skipped it. */
  neededNoChange: boolean;
  copy: CatalogueCopy | null;
  /** The store's ids the catalogue holds for the listing. */
  productSourceId: string | null;
  variantSourceId: string | null;
  /** The attempt of this update that set a price which still stands. */
  sent: {
    scope: string;
    productId: string;
    variantId: string | null;
    newPrice: number | null;
    oldSalePrice: number | null;
  } | null;
  /** What the create request asked for, and the product the store made. */
  created: {
    productId: string | null;
    name: string;
    price: number | null;
    binPickingNumber: string;
    description: string | null;
  } | null;
  /** The product an archive attempt of this update hid. */
  archivedProductId: string | null;
};

const own = (value: number | null) => (value != null && value > 0 ? value : null);

function unreadable(line: SampledLine, note: string): LineResult {
  return {
    itemId: line.itemId,
    sku: line.sku,
    name: line.name,
    kind: line.kind,
    outcome: "unreadable",
    note,
    checks: [],
  };
}

function settled(line: SampledLine, checks: Check[]): LineResult {
  return {
    itemId: line.itemId,
    sku: line.sku,
    name: line.name,
    kind: line.kind,
    outcome: outcomeOf(checks),
    note: null,
    checks,
  };
}

/** One line: read its listing, then hold it to its rules. */
export async function verifyLine(
  line: SampledLine,
  settings: PriceSettings,
  reader: StoreReader,
): Promise<LineResult> {
  const productId =
    line.kind === "created"
      ? (line.created?.productId ?? null)
      : line.kind === "archived"
        ? (line.archivedProductId ?? line.productSourceId)
        : (line.sent?.productId ?? line.productSourceId);
  if (!productId || !/^\d+$/.test(productId)) {
    return unreadable(line, "There is no store id on record for this line.");
  }

  const read = await reader.product(productId);
  if (!read.ok) {
    // The store saying it has no such listing is a finding, not a failed read.
    if (read.status === 404) return settled(line, missingFromStore(line.kind));
    return unreadable(line, read.message);
  }
  const product = read.product;

  if (line.kind === "created") {
    if (!line.created) return unreadable(line, "The record of the create request is missing.");
    return settled(
      line,
      checkCreated({
        asked: {
          sku: line.sku,
          name: line.created.name,
          price: line.created.price,
          binPickingNumber: line.created.binPickingNumber,
          description: line.created.description,
        },
        proposedPrice: line.price.proposedPrice,
        live: product,
      }),
    );
  }

  if (line.kind === "archived") {
    return settled(
      line,
      checkArchived({
        sku: line.price.matchedSku ?? line.sku,
        currentRegularPrice: line.price.currentRegularPrice,
        copy: line.copy,
        live: product,
      }),
    );
  }

  // A price line: the price is the product's, or one variant's own.
  let variantId: string | null = null;
  if (line.sent) {
    variantId = line.sent.scope === "variant" ? line.sent.variantId : null;
    if (line.sent.scope === "variant" && !variantId) {
      return unreadable(line, "The record of the price sent does not say which variant.");
    }
  } else {
    const target = resolveSendTarget({
      productSourceId: productId,
      variantSourceId: line.variantSourceId,
      liveBaseVariantId: product.baseVariantId,
    });
    if (!target) {
      return unreadable(line, "The ids on record do not say which listing holds this price.");
    }
    variantId = target.scope === "variant" ? target.variantId : null;
  }

  let live: LiveState = product;
  if (variantId) {
    const variant = await reader.variant(productId, variantId);
    if (!variant.ok) {
      if (variant.status === 404) return settled(line, missingFromStore(line.kind));
      return unreadable(line, variant.message);
    }
    live = {
      ...product,
      sku: variant.variant.sku,
      price: own(variant.variant.price) ?? product.price,
      salePrice: own(variant.variant.salePrice) ?? own(product.salePrice),
    };
  }

  return settled(
    line,
    line.kind === "price_sent"
      ? checkPriceSent({
          line: line.price,
          settings,
          sent: line.sent
            ? { newPrice: line.sent.newPrice, oldSalePrice: line.sent.oldSalePrice }
            : null,
          copy: line.copy,
          live,
        })
      : checkPriceLeft({
          line: line.price,
          expectReviewedPrice: line.neededNoChange,
          hasStandingSend: line.sent != null,
          copy: line.copy,
          live,
        }),
  );
}

/**
 * The whole sample, a few reads at a time, in the order given. Lines not
 * reached before the deadline are left out, and the caller says so. The
 * first time the store asks for fewer requests (429) no further line is
 * started: a check must not crowd out a price send using the same store.
 */
export async function verifyLines(args: {
  lines: readonly SampledLine[];
  settings: PriceSettings;
  reader: StoreReader;
  deadline: number;
  now?: () => number;
}): Promise<{ results: LineResult[]; rateLimited: boolean }> {
  const now = args.now ?? Date.now;
  const results: (LineResult | undefined)[] = new Array(args.lines.length);
  let next = 0;
  let rateLimited = false;
  const reader: StoreReader = {
    product: async (productId) => {
      const read = await args.reader.product(productId);
      if (!read.ok && read.status === 429) rateLimited = true;
      return read;
    },
    variant: async (productId, variantId) => {
      const read = await args.reader.variant(productId, variantId);
      if (!read.ok && read.status === 429) rateLimited = true;
      return read;
    },
  };
  const worker = async () => {
    for (;;) {
      const index = next;
      next += 1;
      if (index >= args.lines.length || rateLimited || now() >= args.deadline) return;
      const line = args.lines[index]!;
      try {
        results[index] = await verifyLine(line, args.settings, reader);
      } catch (error) {
        results[index] = unreadable(
          line,
          error instanceof Error ? error.message : "The line could not be checked.",
        );
      }
    }
  };
  await Promise.all(Array.from({ length: VERIFY_CONCURRENCY }, worker));
  return {
    results: results.filter((result): result is LineResult => result != null),
    rateLimited,
  };
}
