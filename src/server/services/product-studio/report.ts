/**
 * Product Studio summary report (product owner, 2026-10-26): one page per
 * selected project with everything material the detail page shows, as a
 * PDF for review away from the screen.
 *
 * `summarizeProject` is pure and builds a plain snapshot from the loaded
 * rows; `buildProductStudioReport` loads the projects and attaches the
 * stored report thumbnail of the latest draft of each composition and of
 * the first source photographs (report-thumbnails.ts). An asset from before
 * thumbnails were stored is shrunk on the spot, up to a few per report so
 * one request stays small; past that the image is reported as pending and
 * the worker's backfill has it ready for the next run. Nothing here writes
 * business data; the only write is that thumbnail cache.
 */
import { conversionNote, toCad, type UsdCadRate } from "@/server/services/fx/convert";
import { getLatestUsdCadRate } from "@/server/services/fx/rate-read";

import { getProductStudioProject, summarizeProjectAssets } from "./index";
import { stripListingLinks } from "./listing-copy";
import { parseListingBlocks, type ListingBlock } from "./listing-format";
import { latestGeneratedBySlot } from "./publish-eligibility";
import { publishLogLabel } from "./publish-log-label";
import { listPublishLogs } from "./publish-read";
import type { ReportImage } from "./report-images";
import { reportImageForAsset } from "./report-thumbnails";
import {
  cadMarket,
  storePriceContext,
  type CadMarket,
  type StorePriceContext,
} from "./store-price";

export const MAX_REPORT_PROJECTS = 50;

type Loaded = NonNullable<Awaited<ReturnType<typeof getProductStudioProject>>>;
type Logs = Awaited<ReturnType<typeof listPublishLogs>>;

export type { ReportImage } from "./report-images";

/**
 * How many images one report will shrink from full size when their
 * thumbnails are not stored yet. Each costs a full read and a decode on the
 * web service; the rest are left pending for the worker's backfill.
 */
export const MAX_LAZY_THUMBNAILS_PER_REPORT = 12;

export type ReportComposition = {
  slot: number;
  name: string;
  purpose: string | null;
  reviewStatus: string;
  revision: number | null;
  qaVerdict: string | null;
  qaConfidence: number | null;
  requiredCorrections: string[];
  uploadApproved: boolean;
  publishedAt: Date | null;
  bigCommerceImageId: number | null;
  isMainImage: boolean;
  image: ReportImage | null;
  /** True when a draft exists but its report thumbnail is not stored yet. */
  imagePending: boolean;
};

export type ProjectReport = {
  id: string;
  title: string;
  shortDescription: string;
  status: string;
  createdAt: Date;
  updatedAt: Date;
  createdBy: string | null;
  batchId: string | null;
  product: {
    name: string;
    sku: string | null;
    store: string | null;
    bigCommerceId: string | null;
  } | null;
  identity: {
    brand: string | null;
    model: string | null;
    confidence: number | null;
    mode: string | null;
    identifiers: string[];
    conditionNotes: string[];
  };
  description: ListingBlock[];
  keyDetails: string[];
  market: {
    currency: string;
    low: number | null;
    high: number | null;
    median: number | null;
    basis: string | null;
    observationCount: number;
    observations: {
      seller: string;
      price: number;
      currency: string;
      condition: string | null;
      /** The price in CAD; null when its currency is not converted (2026-12-31). */
      cad: number | null;
    }[];
    /** The range in CAD (2026-12-31). */
    cad: CadMarket;
    /** The rate's small print, shown wherever a conversion was made. */
    conversionNote: string | null;
    /** The store's own listed price against the range; null when unlinked or unpriced. */
    store: StorePriceContext | null;
  };
  sources: { seller: string; title: string | null; url: string }[];
  sourcePhotos: ReportImage[];
  sourcePhotoCount: number;
  /** Photographs left out because their thumbnails are not stored yet. */
  sourcePhotosPending: number;
  compositions: ReportComposition[];
  publishing: {
    descriptionUploadApproved: boolean;
    descriptionPublishedAt: Date | null;
    history: { at: Date; label: string; status: string; error: string | null }[];
  };
  warnings: string[];
  counts: { sourceCount: number; approvedSlots: number; publishedSlots: number };
};

export type ProductStudioReport = {
  generatedAt: Date;
  preparedBy: string;
  projects: ProjectReport[];
  /** Ids that were requested but not found. */
  missing: string[];
};

const record = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
const str = (value: unknown): string | null => (typeof value === "string" ? value : null);
const num = (value: unknown): number | null => {
  const parsed = Number(value);
  return value != null && Number.isFinite(parsed) ? parsed : null;
};
const strings = (value: unknown): string[] =>
  Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];

/**
 * The store's listed price and cost from the linked product, as the products
 * list reads them, against this project's researched range.
 */
export function storePriceFor(
  project: Loaded,
  /** The latest USD/CAD rate on record (2026-12-31); US-dollar prices are converted. */
  rate: UsdCadRate | null,
): StorePriceContext | null {
  const product = project.product;
  if (!product) return null;
  const variant = product.variants[0];
  // A zero variant cost means "not known", so the preferred supplier's cost
  // is the fallback, as on the products list.
  const variantCost = num(variant?.costPrice);
  return storePriceContext({
    storeName: product.store?.name ?? null,
    rate,
    price: variant ? num(variant.price) : null,
    cost:
      variantCost != null && variantCost > 0 ? variantCost : num(product.supplierProducts[0]?.cost),
    market: {
      currency: project.currency,
      low: num(project.marketLow),
      high: num(project.marketHigh),
      median: num(project.marketMedian),
      observations: project.priceObservations.map((item) => ({
        price: Number(item.price),
        currency: item.currency,
      })),
    },
  });
}

/**
 * The project's researched market in CAD, for the page (2026-12-31): the
 * range and observations converted with the rate, and whether any price is
 * in US dollars. Callers show it only to pricing readers.
 */
export function cadMarketFor(
  project: Loaded,
  rate: UsdCadRate | null,
): CadMarket & {
  hasUsdPrices: boolean;
  /** The range as researched, in its own currency. */
  researched: { currency: string; low: number | null; high: number | null };
} {
  const market = cadMarket(
    {
      currency: project.currency,
      low: num(project.marketLow),
      high: num(project.marketHigh),
      median: num(project.marketMedian),
      observations: project.priceObservations.map((item) => ({
        price: Number(item.price),
        currency: item.currency,
      })),
    },
    rate,
  );
  return {
    ...market,
    researched: {
      currency: project.currency,
      low: num(project.marketLow),
      high: num(project.marketHigh),
    },
    hasUsdPrices:
      project.currency.toUpperCase() === "USD" ||
      project.priceObservations.some((item) => item.currency.toUpperCase() === "USD"),
  };
}

/** The plain snapshot of one project, without image bytes. */
export function summarizeProject(
  project: Loaded,
  logs: Logs,
  /** The latest USD/CAD rate on record (2026-12-31). */
  rate: UsdCadRate | null = null,
): Omit<ProjectReport, "sourcePhotos" | "sourcePhotosPending"> {
  const summary = record(project.researchSummary);
  const identity = record(summary?.identifiedProduct);
  const latest = latestGeneratedBySlot(project.assets);
  const compositions: ReportComposition[] = project.compositions.map((composition) => {
    const asset = latest.find((item) => item.compositionSlot === composition.slot) ?? null;
    const qa = record(asset?.qaResult);
    const attributes = record(composition.attributes);
    return {
      slot: composition.slot,
      name: composition.name,
      purpose: str(attributes?.purpose),
      reviewStatus: asset?.status ?? composition.status,
      revision: asset?.revision ?? null,
      qaVerdict: str(qa?.verdict),
      qaConfidence: num(qa?.confidence),
      requiredCorrections: strings(qa?.requiredCorrections),
      uploadApproved: asset?.uploadApprovedAt != null,
      publishedAt: asset?.publishedAt ?? null,
      bigCommerceImageId: asset?.bigCommerceImageId ?? null,
      isMainImage: asset != null && asset.id === project.mainImageAssetId,
      image: null,
      imagePending: false,
    };
  });
  const sorted = [...project.priceObservations].sort((a, b) => Number(a.price) - Number(b.price));
  return {
    id: project.id,
    title: stripListingLinks(project.confirmedTitle ?? project.title),
    shortDescription: stripListingLinks(project.finalDescription ?? project.shortDescription),
    status: project.status,
    createdAt: project.createdAt,
    updatedAt: project.updatedAt,
    createdBy: project.createdBy?.name ?? project.createdBy?.email ?? null,
    batchId: project.batchId,
    product: project.product
      ? {
          name: project.product.name,
          sku: project.product.sku,
          store: project.product.store?.name ?? null,
          bigCommerceId:
            project.product.sourceSystem?.toLowerCase() === "bigcommerce"
              ? (project.product.sourceId ?? null)
              : null,
        }
      : null,
    identity: {
      brand: str(identity?.brand),
      model: str(identity?.model),
      confidence: num(identity?.confidence),
      mode: str(identity?.productMode),
      identifiers: strings(identity?.modelIdentifiers),
      conditionNotes: strings(identity?.conditionNotes),
    },
    description: parseListingBlocks(stripListingLinks(project.longDescription ?? "")),
    keyDetails: strings(summary?.keyDetails).map(stripListingLinks),
    market: {
      currency: project.currency,
      low: num(project.marketLow),
      high: num(project.marketHigh),
      median: num(project.marketMedian),
      basis: str(summary?.marketBasis),
      observationCount: project.priceObservations.length,
      observations: sorted.slice(0, 8).map((item) => ({
        seller: item.sellerName,
        price: Number(item.price),
        currency: item.currency,
        condition: item.condition,
        cad: toCad(Number(item.price), item.currency, rate)?.cad ?? null,
      })),
      cad: cadMarket(
        {
          currency: project.currency,
          low: num(project.marketLow),
          high: num(project.marketHigh),
          median: num(project.marketMedian),
          observations: [],
        },
        rate,
      ),
      conversionNote: rate ? conversionNote(rate) : null,
      store: storePriceFor(project, rate),
    },
    sources: project.researchSources.map((source) => ({
      seller: source.sellerName,
      title: source.pageTitle,
      url: source.url,
    })),
    sourcePhotoCount: project.assets.filter((asset) => asset.kind === "source").length,
    compositions,
    publishing: {
      descriptionUploadApproved: project.descriptionUploadApprovedAt != null,
      descriptionPublishedAt: project.descriptionPublishedAt,
      history: logs.slice(0, 12).map((log) => ({
        at: log.writtenAt ?? log.createdAt,
        label: publishLogLabel(log),
        status: log.status,
        error: log.errorMessage,
      })),
    },
    warnings: project.warnings,
    counts: summarizeProjectAssets(project.assets),
  };
}

export async function buildProductStudioReport(args: {
  ids: string[];
  preparedBy: string;
  now?: Date;
}): Promise<ProductStudioReport> {
  const ids = [...new Set(args.ids.map((id) => id.trim()).filter(Boolean))].slice(
    0,
    MAX_REPORT_PROJECTS,
  );
  const projects: ProjectReport[] = [];
  const missing: string[] = [];
  const budget = { remaining: MAX_LAZY_THUMBNAILS_PER_REPORT };
  // One rate for the whole report, named in its small print (2026-12-31).
  const rate = await getLatestUsdCadRate().catch(() => null);
  for (const id of ids) {
    const project = await getProductStudioProject(id);
    if (!project) {
      missing.push(id);
      continue;
    }
    const logs = await listPublishLogs(id);
    const snapshot = summarizeProject(project, logs, rate);
    const latest = latestGeneratedBySlot(project.assets);
    for (const composition of snapshot.compositions) {
      const asset = latest.find((item) => item.compositionSlot === composition.slot);
      if (!asset) continue;
      const found = await reportImageForAsset(asset.id, budget);
      composition.image = found.image;
      composition.imagePending = found.pending;
    }
    const sourcePhotos: ReportImage[] = [];
    let sourcePhotosPending = 0;
    for (const asset of project.assets.filter((item) => item.kind === "source").slice(0, 4)) {
      const found = await reportImageForAsset(asset.id, budget);
      if (found.image) sourcePhotos.push(found.image);
      else if (found.pending) sourcePhotosPending += 1;
    }
    projects.push({ ...snapshot, sourcePhotos, sourcePhotosPending });
  }
  return { generatedAt: args.now ?? new Date(), preparedBy: args.preparedBy, projects, missing };
}
