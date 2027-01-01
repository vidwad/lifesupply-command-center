/**
 * A seller's image as the reference when a project has no photograph
 * (product owner, 2026-10-28).
 *
 * Research and every generated draft are grounded in the project's
 * authoritative photographs, so a product the store has no image of could
 * not start. The owner asked for a way out: search other sellers of the same
 * product for their listing image, show one thumbnail per seller, and let the
 * operator choose one as the replacement authoritative image.
 *
 * How it stays honest:
 * - The search is the same OpenAI web-search call research uses, and a seller
 *   is kept only when its listing domain appears in the web-search evidence;
 *   a seller the model named from memory is dropped before anything is
 *   fetched. The operator's own stores are never candidates.
 * - Each candidate image is fetched once, bounded in host, type, size and
 *   time, hashed, and kept only as a small thumbnail for choosing. The full
 *   image is fetched again when the operator selects it, and is accepted only
 *   if its hash still matches what was shown, so what was chosen is what is
 *   stored.
 * - The chosen image becomes an ordinary source asset, with the candidate
 *   linked to it, so the page can say which seller it came from and research
 *   is told it is a listing image rather than a photograph of the operator's
 *   stock (jobs.ts).
 * - Nothing here publishes, generates or writes to a store, and every step is
 *   refused while an unattended run owns the project or once research has
 *   locked the photographs.
 */
import { createHash } from "node:crypto";
import { lookup } from "node:dns/promises";
import { isIP } from "node:net";

import { Prisma } from "@prisma/client";
import sharp from "sharp";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { isOwnStoreHost } from "@/lib/own-stores";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { inngest } from "@/server/inngest/client";
import { requireFeature } from "@/server/services/feature-flags";

import { assertNotUnderAutopilot, ProductStudioInputError } from "./index";
import {
  allowedDomainsOf,
  listedSiteFor,
  loadListedSites,
  MAX_ALLOWED_DOMAINS,
  type ListedSite,
} from "./listed-sites";
import { isNothingFound, searchSellerProductImages, UnverifiableResearchError } from "./openai";
import { shrinkForReport } from "./report-images";
import { reportThumbnailFor } from "./report-thumbnails";
import { MAX_SOURCE_PHOTOS, sourcePhotosLocked } from "./source-photos";
import type { SellerImageCandidate } from "./types";

/** At most this many sellers are kept and fetched per search. */
export const MAX_IMAGE_CANDIDATES = 8;
const ALLOWED_IMAGE_TYPES = new Set(["image/jpeg", "image/png", "image/webp"]);
const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;

export { isOwnStoreHost, OWN_STORE_HOSTS } from "@/lib/own-stores";

/** The registrable host of a URL, www-insensitive; "" when it does not parse. */
export function hostOf(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, "").toLowerCase();
  } catch {
    return "";
  }
}

const SOURCE_RANK: Record<SellerImageCandidate["sourceType"], number> = {
  manufacturer: 0,
  distributor: 1,
  retailer: 2,
  marketplace: 3,
};

export type CandidateReconciliation = {
  kept: SellerImageCandidate[];
  /** Why each dropped candidate was dropped, by listing host. */
  dropped: { host: string; reason: string }[];
};

/**
 * Keeps the candidates the evidence supports, one per seller, the
 * manufacturer first. Pure.
 *
 * - A listing whose domain is not in the web-search evidence is dropped: the
 *   model may have named the seller from memory.
 * - The operator's own stores are dropped.
 * - A listing or image URL this module would refuse to fetch is dropped.
 * - One candidate per listing host, the most confident; then ordered by
 *   source type (manufacturer, distributor, retailer, marketplace) and
 *   confidence, capped at MAX_IMAGE_CANDIDATES.
 */
export function reconcileCandidatesWithEvidence(
  candidates: readonly SellerImageCandidate[],
  evidenceUrls: readonly string[],
): CandidateReconciliation {
  // A malformed evidence string (the tool has emitted a bare "https://")
  // vouches for nothing; it must not become the empty host.
  const verified = new Set(evidenceUrls.map(hostOf).filter((host) => host !== ""));
  const dropped: CandidateReconciliation["dropped"] = [];
  const byHost = new Map<string, SellerImageCandidate>();
  for (const candidate of candidates) {
    const host = hostOf(candidate.pageUrl);
    if (host === "") {
      dropped.push({ host: candidate.pageUrl, reason: "not a valid URL" });
      continue;
    }
    if (isOwnStoreHost(host)) {
      dropped.push({ host, reason: "the operator's own store" });
      continue;
    }
    if (!verified.has(host)) {
      dropped.push({ host, reason: "not in the web-search evidence" });
      continue;
    }
    const problem = imageUrlProblem(candidate.imageUrl) ?? imageUrlProblem(candidate.pageUrl);
    if (problem) {
      dropped.push({ host, reason: problem });
      continue;
    }
    const current = byHost.get(host);
    if (!current || candidate.matchConfidence > current.matchConfidence) {
      byHost.set(host, candidate);
    }
  }
  const kept = [...byHost.values()]
    .sort(
      (a, b) =>
        SOURCE_RANK[a.sourceType] - SOURCE_RANK[b.sourceType] ||
        b.matchConfidence - a.matchConfidence,
    )
    .slice(0, MAX_IMAGE_CANDIDATES);
  return { kept, dropped };
}

/**
 * Why a URL must not be fetched, or null when it may be. The URLs come from
 * a model reading the web, so the fetch is bounded to public HTTP(S) hosts by
 * name: no credentials, no odd ports, no IP literals, no local names.
 */
export function imageUrlProblem(url: string): string | null {
  let parsed: URL;
  try {
    parsed = new URL(url);
  } catch {
    return "not a valid URL";
  }
  if (parsed.protocol !== "https:" && parsed.protocol !== "http:") return "not an HTTP(S) URL";
  if (parsed.username || parsed.password) return "URL carries credentials";
  if (parsed.port && parsed.port !== "80" && parsed.port !== "443") return "non-standard port";
  const host = parsed.hostname.replace(/^\[|\]$/g, "").toLowerCase();
  if (isIP(host)) return "IP address rather than a host name";
  if (!host.includes(".")) return "not a public host name";
  if (/\.(local|localhost|internal|lan|home|arpa)$/.test(host) || host === "localhost") {
    return "local host name";
  }
  return null;
}

/** Loopback, link-local, private and unspecified ranges, v4 and v6. */
export function isPrivateAddress(address: string): boolean {
  const ip = address.toLowerCase();
  if (ip.startsWith("::ffff:")) return isPrivateAddress(ip.slice(7));
  if (isIP(ip) === 6) {
    return (
      ip === "::" ||
      ip === "::1" ||
      ip.startsWith("fe80:") ||
      ip.startsWith("fc") ||
      ip.startsWith("fd") ||
      ip.startsWith("fec0:")
    );
  }
  const parts = ip.split(".").map(Number);
  if (parts.length !== 4 || parts.some((n) => !Number.isInteger(n) || n < 0 || n > 255)) {
    return true;
  }
  const [a, b] = parts as [number, number, number, number];
  return (
    a === 0 ||
    a === 10 ||
    a === 127 ||
    (a === 169 && b === 254) ||
    (a === 172 && b >= 16 && b <= 31) ||
    (a === 192 && b === 168) ||
    (a === 100 && b >= 64 && b <= 127) ||
    a >= 224
  );
}

async function resolvesPublicly(host: string): Promise<boolean> {
  try {
    const addresses = await lookup(host, { all: true, verbatim: true });
    return addresses.length > 0 && addresses.every((entry) => !isPrivateAddress(entry.address));
  } catch {
    return false;
  }
}

export type FetchedImage = {
  contentType: string;
  data: Buffer<ArrayBuffer>;
  bytes: number;
  width: number | null;
  height: number | null;
  contentHash: string;
};

export type FetchOutcome = { ok: true; image: FetchedImage } | { ok: false; reason: string };

function extensionFor(contentType: string): string {
  return contentType === "image/png" ? "png" : contentType === "image/webp" ? "webp" : "jpg";
}

/**
 * Fetches one candidate image, bounded in host, type, size and time. The
 * host is checked by name and by the addresses it resolves to, and again by
 * name after redirects. The bytes must decode as a JPEG, PNG or WebP
 * whatever the server said they were.
 */
export async function fetchCandidateImage(url: string): Promise<FetchOutcome> {
  const problem = imageUrlProblem(url);
  if (problem) return { ok: false, reason: "Image URL refused: " + problem + "." };
  if (!(await resolvesPublicly(new URL(url).hostname))) {
    return { ok: false, reason: "Image host does not resolve to a public address." };
  }
  let response: Response;
  try {
    response = await fetch(url, {
      signal: AbortSignal.timeout(FETCH_TIMEOUT_MS),
      redirect: "follow",
      cache: "no-store",
      headers: { Accept: "image/jpeg,image/png,image/webp,image/*;q=0.8" },
    });
  } catch (error) {
    return { ok: false, reason: error instanceof Error ? error.message : "Image fetch failed." };
  }
  if (response.url && imageUrlProblem(response.url)) {
    return { ok: false, reason: "Image redirected to a host that is not fetched." };
  }
  if (!response.ok) return { ok: false, reason: "Image fetch returned HTTP " + response.status };
  const declaredLength = Number(response.headers.get("content-length") ?? 0);
  if (declaredLength > MAX_IMAGE_BYTES) return { ok: false, reason: "Image exceeds 8 MiB." };
  const buffer = Buffer.from(await response.arrayBuffer()) as Buffer<ArrayBuffer>;
  if (buffer.byteLength === 0) return { ok: false, reason: "Image is empty." };
  if (buffer.byteLength > MAX_IMAGE_BYTES) return { ok: false, reason: "Image exceeds 8 MiB." };
  let metadata: sharp.Metadata;
  try {
    metadata = await sharp(buffer, { limitInputPixels: 64_000_000 }).metadata();
  } catch {
    return { ok: false, reason: "The bytes are not an image this tool can read." };
  }
  const contentType =
    metadata.format === "jpeg"
      ? "image/jpeg"
      : metadata.format === "png"
        ? "image/png"
        : metadata.format === "webp"
          ? "image/webp"
          : null;
  if (!contentType || !ALLOWED_IMAGE_TYPES.has(contentType)) {
    return { ok: false, reason: "Image is " + (metadata.format ?? "an unknown format") + "." };
  }
  return {
    ok: true,
    image: {
      contentType,
      data: buffer,
      bytes: buffer.byteLength,
      width: metadata.width ?? null,
      height: metadata.height ?? null,
      contentHash: createHash("sha256").update(buffer).digest("hex"),
    },
  };
}

export type ChoosableCandidate = {
  id: string;
  sellerName: string;
  /** The listing page; used to leave out an image set aside on a restart. */
  pageUrl?: string | null;
  sourceType: string | null;
  imageKind: string | null;
  matchConfidence: number | null;
  width: number | null;
  height: number | null;
  contentHash: string | null;
  fetchError: string | null;
};

const CHOICE_SOURCE_RANK: Record<string, number> = {
  manufacturer: 0,
  distributor: 1,
  retailer: 2,
  marketplace: 3,
};
const CHOICE_KIND_RANK: Record<string, number> = {
  packshot: 0,
  packaging: 1,
  other: 2,
  lifestyle: 3,
};

function rankCandidate(a: ChoosableCandidate, b: ChoosableCandidate): number {
  return (
    (CHOICE_SOURCE_RANK[a.sourceType ?? ""] ?? 9) - (CHOICE_SOURCE_RANK[b.sourceType ?? ""] ?? 9) ||
    (CHOICE_KIND_RANK[a.imageKind ?? ""] ?? 9) - (CHOICE_KIND_RANK[b.imageKind ?? ""] ?? 9) ||
    (b.matchConfidence ?? 0) - (a.matchConfidence ?? 0) ||
    (b.width ?? 0) * (b.height ?? 0) - (a.width ?? 0) * (a.height ?? 0)
  );
}

/**
 * The seller image an unattended run takes as a product's reference
 * (product owner, 2026-10-28). The image most sellers share wins: identical
 * bytes (the same content hash) at two or more sellers is the product's
 * stock image, usually the manufacturer's. When no image is shared, the best
 * single one: manufacturer before distributor, retailer and marketplace;
 * packshot before packaging and styled photography; then the model's match
 * confidence; then resolution. Pure. Null when nothing was fetched.
 *
 * After a project is started again (2026-12-31), the image it was started
 * again from is excluded, by its bytes and by its listing page, so a run does
 * not take the same wrong image a second time.
 */
export function chooseSellerImage(
  candidates: readonly ChoosableCandidate[],
  exclude: { hashes?: ReadonlySet<string>; pageUrls?: ReadonlySet<string> } = {},
  /** The sites ticked for photos (2026-12-31): one of theirs is preferred. */
  listedSites: readonly ListedSite[] = [],
): { candidateId: string; reason: string } | null {
  const allUsable = candidates.filter(
    (item) =>
      item.contentHash &&
      !item.fetchError &&
      !exclude.hashes?.has(item.contentHash) &&
      !(item.pageUrl != null && exclude.pageUrls?.has(item.pageUrl)),
  );
  // A usable image from a listed site is taken before any other.
  const fromList = allUsable.filter((item) => listedSiteFor(item.pageUrl, listedSites) != null);
  const usable = fromList.length > 0 ? fromList : allUsable;
  if (usable.length === 0) return null;
  const byHash = new Map<string, ChoosableCandidate[]>();
  for (const item of usable) {
    const list = byHash.get(item.contentHash!) ?? [];
    list.push(item);
    byHash.set(item.contentHash!, list);
  }
  const groups = [...byHash.values()].sort(
    (a, b) => b.length - a.length || rankCandidate(a[0]!, b[0]!),
  );
  const top = groups[0]!;
  if (top.length >= 2) {
    const chosen = [...top].sort(rankCandidate)[0]!;
    return {
      candidateId: chosen.id,
      reason:
        "the same image is used by " +
        String(top.length) +
        " sellers (" +
        top.map((item) => item.sellerName).join(", ") +
        ")",
    };
  }
  const best = [...usable].sort(rankCandidate)[0]!;
  return {
    candidateId: best.id,
    reason:
      "no image is shared between sellers; the best single one is " +
      (best.sourceType ?? "a seller") +
      " " +
      (best.imageKind ?? "image") +
      " from " +
      best.sellerName,
  };
}

type SearchableProject = {
  id: string;
  status: string;
  autopilotRunId: string | null;
  _count: { compositions: number };
};

async function loadSearchableProject(projectId: string): Promise<SearchableProject> {
  const project = await prisma.productStudioProject.findUnique({
    where: { id: projectId },
    select: {
      id: true,
      status: true,
      autopilotRunId: true,
      _count: { select: { compositions: true } },
    },
  });
  if (!project) throw new ProductStudioInputError("Project not found.");
  return project;
}

function assertPhotosChangeable(project: SearchableProject): void {
  if (
    sourcePhotosLocked({ status: project.status, compositionCount: project._count.compositions })
  ) {
    throw new ProductStudioInputError(
      "Photographs are locked once research has run, because the identity analysis and every " +
        'prompt were derived from them. Use "Start again" on the project page to choose a ' +
        "different image.",
    );
  }
}

/**
 * Queues a seller-image search for a project whose photographs may still
 * change. One search at a time per project; the worker runs it.
 */
export async function queueCompetitorImageSearch(args: {
  projectId: string;
  actorUserId: string;
}): Promise<string> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const project = await loadSearchableProject(args.projectId);
  await assertNotUnderAutopilot(project, "Searching sellers");
  assertPhotosChangeable(project);
  const live = await prisma.productStudioImageSearch.count({
    where: { projectId: project.id, status: { in: ["queued", "running"] } },
  });
  if (live > 0) throw new ProductStudioInputError("A seller-image search is already running.");
  const { identifiers, search } = await createSearchRow(project.id, args.actorUserId);
  await inngest.send({
    id: `product-studio-image-search-${search.id}`,
    name: "product-studio/image-search.requested",
    data: { searchId: search.id, projectId: project.id, actorUserId: args.actorUserId },
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.image_search_queued",
    entityType: "ProductStudioProject",
    entityId: project.id,
    afterData: { searchId: search.id, identifiers },
  });
  return search.id;
}

/** The search row and the identifiers it was given, for the queue and for a run. */
async function createSearchRow(projectId: string, actorUserId: string) {
  const detail = await prisma.productStudioProject.findUniqueOrThrow({
    where: { id: projectId },
    select: {
      title: true,
      shortDescription: true,
      product: { select: { name: true, sku: true, brand: true } },
    },
  });
  const identifiers = [
    detail.product?.brand ? "Brand: " + detail.product.brand : null,
    detail.product?.sku ? "SKU: " + detail.product.sku : null,
    detail.product?.name && detail.product.name !== detail.title
      ? "Catalogue name: " + detail.product.name
      : null,
  ].filter((item): item is string => item != null);
  const search = await prisma.productStudioImageSearch.create({
    data: {
      projectId,
      requestedById: actorUserId,
      status: "queued",
      query: [detail.title, detail.shortDescription, ...identifiers].join("\n"),
    },
    select: { id: true },
  });
  return { identifiers, search };
}

export type RunSellerImageOutcome = {
  searchId: string;
  candidates: number;
  chosen: { assetId: string; sellerName: string; pageUrl: string; reason: string } | null;
};

/**
 * The unattended run's path (product owner, 2026-10-28): search, choose
 * the image most sellers share or else the best single one, and make it
 * the product's photograph, all in one worker step while the run holds the
 * project. The search is one bounded web-search call; the choice spends
 * nothing. Returns what was chosen, or null when nothing usable was found,
 * in which case the policy stops the product for a person.
 */
export async function sourceSellerImageForRun(args: {
  projectId: string;
  actorUserId: string;
  runId: string;
}): Promise<RunSellerImageOutcome> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  // What the project was started again from (2026-12-31) is not taken again,
  // and does not count as a usable image when deciding whether the listed
  // sites were enough.
  const setAside = await prisma.productStudioAsset.findMany({
    where: { projectId: args.projectId, kind: "superseded", compositionSlot: null },
    select: { contentHash: true, sellerCandidate: { select: { pageUrl: true } } },
  });
  const exclude = {
    hashes: new Set(setAside.map((asset) => asset.contentHash)),
    pageUrls: new Set(
      setAside.flatMap((asset) => (asset.sellerCandidate ? [asset.sellerCandidate.pageUrl] : [])),
    ),
  };
  const { search } = await createSearchRow(args.projectId, args.actorUserId);
  const result = await runCompetitorImageSearch({
    searchId: search.id,
    actorUserId: args.actorUserId,
    exclude,
  });
  const candidates = await prisma.productStudioImageCandidate.findMany({
    where: { searchId: search.id },
    select: {
      id: true,
      sellerName: true,
      pageUrl: true,
      sourceType: true,
      imageKind: true,
      matchConfidence: true,
      width: true,
      height: true,
      contentHash: true,
      fetchError: true,
    },
  });
  const choice = chooseSellerImage(candidates, exclude, await loadListedSites("photos"));
  if (!choice) return { searchId: search.id, candidates: result.candidates, chosen: null };
  const chosen = candidates.find((item) => item.id === choice.candidateId)!;
  const assetId = await selectCompetitorImage({
    projectId: args.projectId,
    candidateId: choice.candidateId,
    actorUserId: args.actorUserId,
    automatic: { runId: args.runId, reason: choice.reason },
  });
  return {
    searchId: search.id,
    candidates: result.candidates,
    chosen: {
      assetId,
      sellerName: chosen.sellerName,
      pageUrl: chosen.pageUrl,
      reason: choice.reason,
    },
  };
}

export type ImageSearchJobResult = {
  searchId: string;
  candidates: number;
  fetched: number;
};

type SearchPass = {
  scope: "listed" | "open_web";
  call: Awaited<ReturnType<typeof searchSellerProductImages>>;
  kept: SellerImageCandidate[];
  dropped: { host: string; reason: string }[];
  dropWarnings: string[];
  rows: Prisma.ProductStudioImageCandidateCreateManyInput[];
  fetched: number;
};

/** Fetched images of a search that are not excluded (set aside after a restart). Pure. */
export function usableCount(
  pass: Pick<SearchPass, "rows">,
  exclude: { hashes?: ReadonlySet<string>; pageUrls?: ReadonlySet<string> } = {},
): number {
  return pass.rows.filter(
    (row) =>
      row.contentHash != null &&
      !row.fetchError &&
      !exclude.hashes?.has(row.contentHash) &&
      !exclude.pageUrls?.has(row.pageUrl),
  ).length;
}

/** Checks one search's listings against its evidence and fetches their images. */
async function gatherPass(
  scope: SearchPass["scope"],
  call: SearchPass["call"],
  searchId: string,
  projectId: string,
): Promise<SearchPass> {
  const { kept, dropped } = reconcileCandidatesWithEvidence(
    call.result.candidates,
    call.evidenceUrls,
  );
  const dropWarnings =
    dropped.length > 0
      ? [
          "Dropped " +
            String(dropped.length) +
            " listing" +
            (dropped.length === 1 ? "" : "s") +
            ": " +
            dropped.map((item) => item.host + " (" + item.reason + ")").join(", ") +
            ".",
        ]
      : [];
  // One fetch at a time: each image is up to 8 MiB and the thumbnail is
  // made before the next is read, so the worker holds one image at once.
  const rows: Prisma.ProductStudioImageCandidateCreateManyInput[] = [];
  let fetched = 0;
  for (const [index, candidate] of kept.entries()) {
    const outcome = await fetchCandidateImage(candidate.imageUrl);
    const base = {
      searchId,
      projectId,
      sellerName: candidate.sellerName,
      pageTitle: candidate.pageTitle,
      pageUrl: candidate.pageUrl,
      imageUrl: candidate.imageUrl,
      sourceType: candidate.sourceType,
      imageKind: candidate.imageKind,
      notes: candidate.whyMatch,
      matchConfidence: candidate.matchConfidence,
      sortOrder: index,
    };
    if (!outcome.ok) {
      rows.push({ ...base, fetchError: outcome.reason });
      continue;
    }
    const thumbnail = await shrinkForReport({
      contentType: outcome.image.contentType,
      data: outcome.image.data,
    });
    if (!thumbnail) {
      rows.push({ ...base, fetchError: "The image could not be decoded for a thumbnail." });
      continue;
    }
    fetched += 1;
    rows.push({
      ...base,
      contentType: outcome.image.contentType,
      bytes: outcome.image.bytes,
      width: outcome.image.width,
      height: outcome.image.height,
      contentHash: outcome.image.contentHash,
      thumbnail: Buffer.from(thumbnail.data),
    });
  }
  return { scope, call, kept, dropped, dropWarnings, rows, fetched };
}

/**
 * Runs one queued search on the worker: the web-search call, the evidence
 * check, then one bounded fetch per kept seller, sequentially so memory
 * stays flat. Records the AI output, the candidates with their thumbnails
 * and the outcome; throws after recording a failure.
 */
export async function runCompetitorImageSearch(args: {
  searchId: string;
  actorUserId: string;
  /**
   * Images that do not count as usable (a run's set-aside photographs after a
   * restart, 2026-12-31): a listed search that finds only these goes on to
   * the open web.
   */
  exclude?: { hashes?: ReadonlySet<string>; pageUrls?: ReadonlySet<string> };
}): Promise<ImageSearchJobResult> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const search = await prisma.productStudioImageSearch.update({
    where: { id: args.searchId },
    data: { status: "running", startedAt: new Date(), errorMessage: null },
    include: {
      project: {
        select: {
          id: true,
          title: true,
          shortDescription: true,
          product: { select: { name: true, sku: true, brand: true } },
        },
      },
    },
  });
  const project = search.project;
  try {
    const identifiers = [
      project.product?.brand ? "Brand: " + project.product.brand : null,
      project.product?.sku ? "SKU: " + project.product.sku : null,
      project.product?.name ? "Catalogue name: " + project.product.name : null,
    ].filter((item): item is string => item != null);
    // Listed sites first (owner decisions, 2026-12-31): a search limited to
    // the sites ticked for photos, and the open web only when none of them
    // gave a usable image. Each search is logged as its own AI output.
    const sites = await loadListedSites("photos");
    const sent = sites.slice(0, MAX_ALLOWED_DOMAINS);
    const passes: SearchPass[] = [];
    const scopeWarnings: string[] = [];
    // Each search is logged as soon as it returns, so a later failure cannot
    // lose the record of one already made (and billed).
    const logPass = async (
      scope: SearchPass["scope"],
      made: {
        prompt: string;
        rawOutput: string;
        modelName: string;
        usage: unknown;
        evidenceUrls: string[];
      },
      details: {
        structured: unknown;
        kept: string[];
        dropped: unknown;
        fetched: number;
        warnings: string[];
        used: boolean;
      },
    ) => {
      // Best effort: a failed log must never stop the search going on to the
      // open web (the call is still in the usage ledger).
      try {
        await prisma.aiOutput.create({
          data: {
            userId: args.actorUserId,
            modelProvider: "openai",
            modelName: made.modelName,
            module: "product_studio_image_search",
            prompt: made.prompt,
            output: made.rawOutput,
            // A JSON column takes Prisma.JsonNull, never a plain null.
            structuredOutput:
              details.structured == null
                ? Prisma.JsonNull
                : (details.structured as Prisma.InputJsonValue),
            sourceReferences: {
              projectId: project.id,
              searchId: search.id,
              searchScope: scope,
              usedForCandidates: details.used,
              listedSites: sent.map((site) => site.host),
              keptListingUrls: details.kept,
              droppedListings: details.dropped as Prisma.InputJsonValue,
              verifiedWebSearchUrls: made.evidenceUrls,
              fetchedImages: details.fetched,
              observedAt: new Date().toISOString(),
            },
            tokenUsage: made.usage as Prisma.InputJsonValue,
            status: "generated",
            assumptions: [],
            warnings: details.warnings,
            confidence: null,
          },
        });
      } catch (error) {
        logger.error(
          {
            projectId: project.id,
            message: error instanceof Error ? error.message : String(error),
          },
          "product studio: could not log a listed-sites search",
        );
      }
    };
    let listedOutcome: "not_tried" | "used" | "no_usable_image" | "nothing_checkable" | "refused" =
      "not_tried";
    if (sent.length > 0) {
      try {
        const call = await searchSellerProductImages({
          title: project.title,
          shortDescription: project.shortDescription,
          identifiers,
          // The restricted prompt names only the sites the tool is given.
          listedSites: sent,
          allowedDomains: allowedDomainsOf(sent),
        });
        passes.push(await gatherPass("listed", call, search.id, project.id));
      } catch (error) {
        if (!isNothingFound(error)) throw error;
        listedOutcome =
          error instanceof UnverifiableResearchError ? "nothing_checkable" : "refused";
        if (error instanceof UnverifiableResearchError && error.call) {
          await logPass("listed", error.call, {
            structured: null,
            kept: [],
            dropped: [],
            fetched: 0,
            warnings: [error.message],
            used: false,
          });
        }
        scopeWarnings.push(
          "The listed sites gave nothing that could be checked: " +
            (error instanceof Error ? error.message : String(error)),
        );
      }
    }
    let chosen = passes.find((pass) => usableCount(pass, args.exclude) > 0);
    if (passes.length > 0) {
      const listed = passes[0]!;
      if (!chosen) listedOutcome = "no_usable_image";
      else listedOutcome = "used";
      if (!chosen) {
        await logPass("listed", listed.call, {
          structured: listed.call.result,
          kept: listed.kept.map((item) => item.pageUrl),
          dropped: listed.dropped,
          fetched: listed.fetched,
          warnings: [...listed.call.result.warnings, ...listed.dropWarnings],
          used: false,
        });
      }
    }
    if (!chosen) {
      const call = await searchSellerProductImages({
        title: project.title,
        shortDescription: project.shortDescription,
        identifiers,
        listedSites: sites,
      });
      chosen = await gatherPass("open_web", call, search.id, project.id);
      passes.push(chosen);
      if (sites.length > 0) {
        scopeWarnings.push(
          "None of the listed sites had a usable image of this product, so the open web was searched. These images are from sites outside the list.",
        );
      }
    }
    const { call, kept, dropped, rows, fetched } = chosen;
    const warnings = [...call.result.warnings, ...chosen.dropWarnings, ...scopeWarnings];
    await logPass(chosen.scope, call, {
      structured: call.result,
      kept: kept.map((item) => item.pageUrl),
      dropped,
      fetched,
      warnings,
      used: true,
    });

    await prisma.$transaction(async (tx) => {
      if (rows.length > 0) {
        await tx.productStudioImageCandidate.createMany({ data: rows });
      }
      await tx.productStudioImageSearch.update({
        where: { id: search.id },
        data: {
          status: "succeeded",
          modelName: call.modelName,
          warnings,
          completedAt: new Date(),
        },
      });
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.image_search_completed",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: {
        searchId: search.id,
        model: call.modelName,
        productIdentified: call.result.productIdentified,
        searchScope: chosen.scope,
        listedOutcome,
        candidates: rows.length,
        fetched,
        listingUrls: kept.map((item) => item.pageUrl),
        droppedListings: dropped,
      },
    });
    return { searchId: search.id, candidates: rows.length, fetched };
  } catch (error) {
    const message = error instanceof Error ? error.message : String(error);
    await prisma.productStudioImageSearch.update({
      where: { id: search.id },
      data: { status: "failed", errorMessage: message, completedAt: new Date() },
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.image_search_failed",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: { searchId: search.id, error: message },
    });
    throw error;
  }
}

/**
 * Makes a found seller image the project's authoritative photograph. The
 * image is fetched again and kept only if its hash matches the one shown.
 */
export async function selectCompetitorImage(args: {
  projectId: string;
  candidateId: string;
  actorUserId: string;
  /** Set when an unattended run chose the image (sourceSellerImageForRun). */
  automatic?: { runId: string; reason: string };
}): Promise<string> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const project = await loadSearchableProject(args.projectId);
  // The run holds the project while it chooses; a person is refused then.
  if (!args.automatic) await assertNotUnderAutopilot(project, "Choosing a seller image");
  assertPhotosChangeable(project);
  const sourceCount = await prisma.productStudioAsset.count({
    where: { projectId: project.id, kind: "source" },
  });
  if (sourceCount >= MAX_SOURCE_PHOTOS) {
    throw new ProductStudioInputError(
      "A project holds at most " + String(MAX_SOURCE_PHOTOS) + " photographs; this one is full.",
    );
  }
  const candidate = await prisma.productStudioImageCandidate.findFirst({
    where: { id: args.candidateId, projectId: project.id },
    select: {
      id: true,
      sellerName: true,
      pageUrl: true,
      imageUrl: true,
      contentHash: true,
      fetchError: true,
      selectedAt: true,
      assetId: true,
      asset: { select: { kind: true } },
    },
  });
  if (!candidate) throw new ProductStudioInputError("That seller image is not on this project.");
  if (candidate.asset?.kind === "superseded") {
    throw new ProductStudioInputError(
      "That image was set aside when the project was started again. Choose another, or upload a photograph.",
    );
  }
  if (candidate.fetchError || !candidate.contentHash) {
    throw new ProductStudioInputError(
      "That seller image could not be fetched when it was found, so it cannot be chosen.",
    );
  }
  if (candidate.assetId) {
    throw new ProductStudioInputError("That seller image is already this project's photograph.");
  }
  const outcome = await fetchCandidateImage(candidate.imageUrl);
  if (!outcome.ok) {
    throw new ProductStudioInputError(
      "The image at " + hostOf(candidate.imageUrl) + " could not be fetched now: " + outcome.reason,
    );
  }
  if (outcome.image.contentHash !== candidate.contentHash) {
    throw new ProductStudioInputError(
      "The image at " +
        hostOf(candidate.imageUrl) +
        " has changed since it was found. Search again before choosing it.",
    );
  }
  const host = hostOf(candidate.pageUrl).replace(/[^a-z0-9.-]/g, "_");
  const fileName = ("seller-image-" + host + "." + extensionFor(outcome.image.contentType)).slice(
    0,
    120,
  );
  const assetId = await prisma.$transaction(async (tx) => {
    const asset = await tx.productStudioAsset.create({
      data: {
        projectId: project.id,
        kind: "source",
        status: "uploaded",
        fileName,
        contentType: outcome.image.contentType,
        bytes: outcome.image.bytes,
        data: outcome.image.data,
        width: outcome.image.width,
        height: outcome.image.height,
        contentHash: outcome.image.contentHash,
        reportThumbnail: await reportThumbnailFor(outcome.image.data, outcome.image.contentType),
      },
      select: { id: true },
    });
    await tx.productStudioImageCandidate.update({
      where: { id: candidate.id },
      data: { selectedAt: new Date(), assetId: asset.id },
    });
    return asset.id;
  });
  await writeAudit({
    actorUserId: args.actorUserId,
    action: "product_studio.seller_image_selected",
    entityType: "ProductStudioProject",
    entityId: project.id,
    beforeData: { sourceImageCount: sourceCount },
    afterData: {
      sourceImageCount: sourceCount + 1,
      assetId,
      candidateId: candidate.id,
      sellerName: candidate.sellerName,
      pageUrl: candidate.pageUrl,
      imageUrl: candidate.imageUrl,
      contentHash: outcome.image.contentHash,
      automatic: args.automatic ?? null,
    },
  });
  return assetId;
}

/** The latest search on a project with its candidates, thumbnails excluded. */
export async function latestImageSearch(projectId: string) {
  return prisma.productStudioImageSearch.findFirst({
    where: { projectId },
    orderBy: { createdAt: "desc" },
    select: {
      id: true,
      status: true,
      errorMessage: true,
      warnings: true,
      createdAt: true,
      completedAt: true,
      candidates: {
        orderBy: { sortOrder: "asc" },
        select: {
          id: true,
          sellerName: true,
          pageTitle: true,
          pageUrl: true,
          imageUrl: true,
          sourceType: true,
          imageKind: true,
          notes: true,
          matchConfidence: true,
          contentType: true,
          bytes: true,
          width: true,
          height: true,
          fetchError: true,
          selectedAt: true,
          assetId: true,
          asset: { select: { kind: true } },
        },
      },
    },
  });
}

export type SellerProvenance = { sellerName: string; pageUrl: string; imageUrl: string };

/** Which of a project's photographs came from a seller's listing, by asset id. */
export async function sellerProvenanceByAsset(
  projectId: string,
): Promise<Map<string, SellerProvenance>> {
  const rows = await prisma.productStudioImageCandidate.findMany({
    where: { projectId, assetId: { not: null } },
    select: { assetId: true, sellerName: true, pageUrl: true, imageUrl: true },
  });
  const map = new Map<string, SellerProvenance>();
  for (const row of rows) {
    if (row.assetId) {
      map.set(row.assetId, {
        sellerName: row.sellerName,
        pageUrl: row.pageUrl,
        imageUrl: row.imageUrl,
      });
    }
  }
  return map;
}

/** A candidate's thumbnail for the page, or null. */
export async function getImageCandidateThumbnail(id: string) {
  return prisma.productStudioImageCandidate.findUnique({
    where: { id },
    select: { id: true, thumbnail: true, contentHash: true },
  });
}
