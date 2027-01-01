/**
 * The two provider-spending jobs of Product Studio, as plain services.
 *
 * Research and single-image generation used to live inside their Inngest
 * functions. Unattended runs (2026-10-27) need the same work without the
 * event hop, so the bodies live here and both callers share them: the
 * Inngest functions in `inngest/functions/product-studio/process.ts` wrap
 * them one to one, and the autopilot item processor calls them directly
 * while it holds the project's run lock.
 *
 * Both re-check their feature flags at the start of every call, so flags
 * turned off after a job was queued still stop it. Both write the same
 * records they always did: project state, compositions, assets, AiOutput
 * rows and audit events. Neither sends an event or chains to further work;
 * sequencing is the caller's business.
 */
import { createHash } from "node:crypto";

import { Prisma } from "@prisma/client";

import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { writeAudit } from "@/server/audit";
import { prisma } from "@/server/db/client";
import { logger } from "@/server/logger";
import { requireFeature } from "@/server/services/feature-flags";

import { buildDepictionRules, parseDepictableSpec, parseProductMode } from "./depiction";
import { compositionAttributes } from "./index";
import { stripListingCopyLinks } from "./listing-copy";
import { allowedDomainsOf, loadListedSites, MAX_ALLOWED_DOMAINS } from "./listed-sites";
import {
  generateProductImage,
  isNothingFound,
  qaProductImage,
  researchProduct,
  UnverifiableResearchError,
  type UnverifiableCall,
} from "./openai";
import { buildEffectivePrompt, detectAspect } from "./prompt-controls";
import { compileProductImagePrompt } from "./prompts";
import { reportThumbnailFor } from "./report-thumbnails";
import { planGenerationRevision } from "./revisions";
import type { ProductStudioQa } from "./types";

/** Below this, research warns that the exact product may not be the one identified. */
export const IDENTITY_CONFIDENCE_WARNING = 0.8;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message.slice(0, 4000) : "Unknown Product Studio error";
}

type QaIdentity = {
  brand: string;
  model: string;
  modelIdentifiers: string[];
  conditionNotes: string[];
};

/** Defensive read of the stored identifiedProduct summary for the QA call. */
function identityFromSummary(summary: unknown): QaIdentity | null {
  if (!summary || typeof summary !== "object" || Array.isArray(summary)) return null;
  const identified = (summary as Record<string, unknown>).identifiedProduct;
  if (!identified || typeof identified !== "object" || Array.isArray(identified)) return null;
  const record = identified as Record<string, unknown>;
  if (typeof record.brand !== "string" || typeof record.model !== "string") return null;
  const strings = (value: unknown): string[] =>
    Array.isArray(value) ? value.filter((item): item is string => typeof item === "string") : [];
  return {
    brand: record.brand,
    model: record.model,
    modelIdentifiers: strings(record.modelIdentifiers),
    conditionNotes: strings(record.conditionNotes),
  };
}

/** Narrow stored research JSON to a plain record. */
function asSummaryRecord(value: unknown): Record<string, unknown> | null {
  return value && typeof value === "object" && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

/** Pulls requiredCorrections out of a stored QA result, defensively. */
function requiredCorrectionsFrom(qaResult: unknown): string[] {
  if (!qaResult || typeof qaResult !== "object" || Array.isArray(qaResult)) return [];
  const value = (qaResult as Record<string, unknown>).requiredCorrections;
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string");
}

/** Render the stored composition attributes JSON as QA brief lines. */
function briefLinesFromAttributes(attributes: unknown): string[] {
  if (!attributes || typeof attributes !== "object" || Array.isArray(attributes)) return [];
  const lines: string[] = [];
  for (const [key, value] of Object.entries(attributes as Record<string, unknown>)) {
    if (typeof value === "string" && value.trim()) {
      lines.push(`${key}: ${value}`);
    } else if (Array.isArray(value) && value.length > 0) {
      lines.push(`${key}: ${value.filter((item) => typeof item === "string").join("; ")}`);
    }
  }
  return lines;
}

export type ResearchJobResult = {
  projectId: string;
  status: "ready_to_generate";
  /** The research model's confidence that it identified the exact product. */
  identityConfidence: number;
};

/**
 * Research limited to the listed sites is used when its checkable sources
 * come from at least this many different websites; otherwise the open web is
 * searched as well.
 */
export const MIN_LISTED_SOURCES = 2;

/** How many different websites a set of sources comes from. Pure. */
export function distinctSourceSites(sources: readonly { url: string }[]): number {
  const hosts = new Set<string>();
  for (const source of sources) {
    try {
      hosts.add(
        new URL(source.url).hostname
          .toLowerCase()
          .replace(/^www\./, "")
          .replace(/\.$/, ""),
      );
    } catch {
      // An unparseable address is not a site.
    }
  }
  return hosts.size;
}

/**
 * Researches one project: identifies the product, collects seller and price
 * evidence, derives four composition briefs and the listing copy. Replaces
 * any earlier research on the project. Throws after recording the failure
 * on the project and in the audit log.
 */
export async function runProductStudioResearch(args: {
  projectId: string;
  actorUserId: string;
}): Promise<ResearchJobResult> {
  await requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO);
  const project = await prisma.productStudioProject.update({
    where: { id: args.projectId },
    data: { status: "researching", errorMessage: null },
    include: {
      assets: {
        where: { kind: "source" },
        select: { id: true, fileName: true, contentType: true, data: true },
        orderBy: { createdAt: "asc" },
      },
    },
  });

  try {
    // A photograph chosen from a seller's listing (competitor-images.ts) is
    // identity evidence, not a photograph of the operator's stock; research
    // is told which ones those are so it does not read condition from them.
    const sellerImages = await prisma.productStudioImageCandidate.findMany({
      where: { assetId: { in: project.assets.map((asset) => asset.id) } },
      select: { assetId: true, sellerName: true, pageUrl: true, imageUrl: true },
    });
    const referenceNotes = project.assets.flatMap((asset, index) => {
      const seller = sellerImages.find((item) => item.assetId === asset.id);
      return seller
        ? [
            "Photograph " +
              String(index + 1) +
              " is a seller's listing image from " +
              new URL(seller.pageUrl).hostname.replace(/^www\./i, "") +
              " (" +
              seller.sellerName +
              "), chosen by the operator because no photograph of the operator's own stock exists.",
          ]
        : [];
    });
    // Listed sites first (owner decisions, 2026-12-31): research limited to
    // the sites ticked for comparisons, and the open web as well only when
    // they gave fewer than MIN_LISTED_SOURCES checkable sources.
    const sites = await loadListedSites("comparisons");
    const sent = sites.slice(0, MAX_ALLOWED_DOMAINS);
    const base = {
      title: project.title,
      shortDescription: project.shortDescription,
      references: project.assets,
      referenceNotes,
      listedSites: sites,
    };
    // A listed attempt that is not used is logged at once, before the open
    // web is searched, so a later failure cannot lose its record.
    const logUnusedListed = async (made: UnverifiableCall, structured: unknown, note: string) => {
      // Best effort: a failed log must never stop the search going on to the
      // open web (the call is still in the usage ledger).
      try {
        await prisma.aiOutput.create({
          data: {
            userId: args.actorUserId,
            modelProvider: "openai",
            modelName: made.modelName,
            module: "product_studio_research",
            prompt: made.prompt,
            output: made.rawOutput,
            // A JSON column takes Prisma.JsonNull, never a plain null.
            structuredOutput:
              structured == null ? Prisma.JsonNull : (structured as Prisma.InputJsonValue),
            sourceReferences: {
              projectId: project.id,
              searchScope: "listed",
              usedForResearch: false,
              listedSites: sent.map((site) => site.host),
              verifiedWebSearchUrls: made.evidenceUrls,
              observedAt: new Date().toISOString(),
            },
            tokenUsage: made.usage as Prisma.InputJsonValue,
            status: "generated",
            assumptions: [],
            warnings: [note],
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
    let listedAttempt: Awaited<ReturnType<typeof researchProduct>> | null = null;
    let listedNote: string | null = null;
    if (sent.length > 0) {
      try {
        listedAttempt = await researchProduct({
          ...base,
          // The restricted prompt names only the sites the tool is given.
          listedSites: sent,
          allowedDomains: allowedDomainsOf(sent),
        });
        const siteCount = distinctSourceSites(listedAttempt.result.sources);
        if (siteCount < MIN_LISTED_SOURCES) {
          listedNote = `The listed sites gave checkable sources from ${String(siteCount)} site${siteCount === 1 ? "" : "s"}, so the open web was searched as well.`;
          await logUnusedListed(
            {
              prompt: listedAttempt.prompt,
              rawOutput: listedAttempt.rawOutput,
              modelName: listedAttempt.modelName,
              usage: listedAttempt.usage,
              evidenceUrls: listedAttempt.verifiedSourceUrls,
            },
            listedAttempt.result,
            listedNote,
          );
        }
      } catch (error) {
        if (!isNothingFound(error)) throw error;
        listedNote =
          "The listed sites gave nothing checkable, so the open web was searched as well.";
        if (error instanceof UnverifiableResearchError && error.call) {
          await logUnusedListed(error.call, null, listedNote + " " + error.message);
        }
      }
    }
    const usedListed = listedAttempt != null && listedNote == null;
    const call = usedListed ? listedAttempt! : await researchProduct(base);
    const research = call.result;
    const warnings = [...research.warnings];
    if (listedNote) warnings.push(listedNote);
    if (research.identifiedProduct.confidence < IDENTITY_CONFIDENCE_WARNING) {
      warnings.push(
        "Exact product identity confidence is below 80%; confirm the model before generating.",
      );
    }

    await prisma.$transaction(async (tx) => {
      await Promise.all([
        tx.productStudioResearchSource.deleteMany({ where: { projectId: project.id } }),
        tx.productStudioPriceObservation.deleteMany({ where: { projectId: project.id } }),
        tx.productStudioComposition.deleteMany({ where: { projectId: project.id } }),
      ]);
      await tx.productStudioResearchSource.createMany({
        data: research.sources.map((source) => ({
          projectId: project.id,
          sellerName: source.sellerName,
          pageTitle: source.pageTitle,
          url: source.url,
          heroImageUrl: source.heroImageUrl,
          sourceType: source.sourceType,
          notes: source.notes,
        })),
        skipDuplicates: true,
      });
      await tx.productStudioPriceObservation.createMany({
        data: research.market.observations.map((observation) => ({
          projectId: project.id,
          sellerName: observation.sellerName,
          url: observation.url,
          price: observation.price,
          currency: observation.currency.toUpperCase(),
          condition: observation.condition,
          includedAccessories: observation.includedAccessories,
          notes: observation.notes,
        })),
      });
      await tx.productStudioComposition.createMany({
        data: research.compositions.map((composition) => ({
          projectId: project.id,
          slot: composition.slot,
          name: composition.name,
          sourceSeller: composition.sourceSeller,
          sourceUrl: composition.sourceUrl,
          referenceImageUrl: composition.referenceImageUrl,
          rationale: composition.whyEffective,
          attributes: compositionAttributes(composition),
          prompt: compileProductImagePrompt({
            title: research.optimizedListing.title,
            shortDescription: research.optimizedListing.shortDescription,
            identity: research.identifiedProduct,
            composition,
            mode: research.identifiedProduct.productMode,
            depictableSpec: research.identifiedProduct.depictableSpec,
          }),
        })),
      });
      // Buyer-facing copy carries no links or citations (2026-10-26): the
      // model is told not to write them, and they are stripped here in case
      // it does. Sources stay in the research sources and observations.
      const listing = stripListingCopyLinks(research.optimizedListing);
      await tx.productStudioProject.update({
        where: { id: project.id },
        data: {
          confirmedTitle: listing.title,
          finalDescription: listing.shortDescription,
          longDescription: listing.longDescription,
          // New text must be chosen for the store afresh (2026-12-31).
          descriptionUploadApprovedAt: null,
          descriptionUploadApprovedById: null,
          currency: research.market.currency.toUpperCase(),
          marketLow: research.market.low,
          marketHigh: research.market.high,
          marketMedian: research.market.median,
          researchSummary: {
            identifiedProduct: research.identifiedProduct,
            benchmarkListing: research.benchmarkListing,
            keyDetails: listing.keyDetails,
            searchScope: usedListed ? "listed" : "open_web",
            methodology: research.methodology,
            marketBasis: research.market.basis,
            priceObservationCount: research.market.observations.length,
          } as Prisma.InputJsonValue,
          warnings,
          status: "ready_to_generate",
          errorMessage: null,
        },
      });
      await tx.aiOutput.create({
        data: {
          userId: args.actorUserId,
          modelProvider: "openai",
          modelName: call.modelName,
          module: "product_studio_research",
          prompt: call.prompt,
          output: call.rawOutput,
          structuredOutput: research as Prisma.InputJsonValue,
          sourceReferences: {
            projectId: project.id,
            sourceImageCount: project.assets.length,
            sellerReferenceImages: sellerImages.map((item) => ({
              sellerName: item.sellerName,
              pageUrl: item.pageUrl,
              imageUrl: item.imageUrl,
            })),
            retailerUrls: research.sources.map((source) => source.url),
            verifiedWebSearchUrls: call.verifiedSourceUrls,
            droppedSourceDomains: call.droppedSourceDomains,
            searchScope: usedListed ? "listed" : "open_web",
            listedSites: sites.map((site) => site.host),
            observedAt: new Date().toISOString(),
          },
          tokenUsage: call.usage,
          status: "generated",
          assumptions: [],
          warnings,
          confidence: research.identifiedProduct.confidence,
        },
      });
    });

    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.research_completed",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: {
        model: call.modelName,
        identifiedProduct: research.identifiedProduct.canonicalTitle,
        priceObservationCount: research.market.observations.length,
        compositionCount: research.compositions.length,
        sourceUrls: research.sources.map((source) => source.url),
      },
    });
    return {
      projectId: project.id,
      status: "ready_to_generate",
      identityConfidence: research.identifiedProduct.confidence,
    };
  } catch (error) {
    const message = errorMessage(error);
    await prisma.productStudioProject.update({
      where: { id: project.id },
      data: { status: "failed", errorMessage: message },
    });
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.research_failed",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: { error: message },
    });
    throw error;
  }
}

export type GenerationJobResult =
  | { reused: true; assetId: string | undefined; status: string | undefined }
  | { reused: false; assetId: string; status: "needs_review" | "rejected"; qa: ProductStudioQa };

/**
 * Generates and QA-checks one image for one composition slot. The revision
 * policy decides whether a new revision is due; when it is not, the latest
 * asset is returned unchanged and nothing is spent. Throws after recording
 * the failure on the composition, the project and the audit log.
 */
export async function runProductStudioGeneration(args: {
  projectId: string;
  slot: number;
  actorUserId: string;
  operatorInstructions?: string | null;
  /** The operator asked to revise an approved image (2026-10-26). */
  revise?: boolean;
}): Promise<GenerationJobResult> {
  await Promise.all([
    requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO),
    requireFeature(FEATURE_FLAGS.PRODUCT_STUDIO_IMAGE_GENERATION),
  ]);
  const project = await prisma.productStudioProject.findUniqueOrThrow({
    where: { id: args.projectId },
    include: {
      assets: {
        where: { kind: "source" },
        select: { fileName: true, contentType: true, data: true },
        orderBy: { createdAt: "asc" },
      },
      compositions: { where: { slot: args.slot } },
    },
  });
  const composition = project.compositions[0];
  if (!composition) throw new Error(`Composition ${args.slot} was not found.`);
  const existing = await prisma.productStudioAsset.findFirst({
    where: { projectId: project.id, kind: "generated", compositionSlot: args.slot },
    orderBy: { revision: "desc" },
  });
  // Drafts set aside when the project was started again (2026-12-31) are not
  // the slot's latest, but the next revision continues after them.
  const setAside = existing
    ? null
    : await prisma.productStudioAsset.findFirst({
        where: { projectId: project.id, kind: "superseded", compositionSlot: args.slot },
        orderBy: { revision: "desc" },
        select: { revision: true },
      });
  const plan = planGenerationRevision(existing, {
    revise: args.revise === true,
    floor: setAside?.revision ?? 0,
  });
  if (plan.action === "reuse") {
    // Nothing to generate. Put back what the request marked, so the image is
    // never left "queued" with no job behind it, and record the skip
    // (2026-12-29). The request path refuses such requests; this is the net.
    await prisma.productStudioComposition.updateMany({
      where: { id: composition.id, status: { in: ["queued", "generating"] } },
      data: { status: existing ? "generated" : "planned" },
    });
    const stillBusy = await prisma.productStudioComposition.count({
      where: { projectId: project.id, status: { in: ["queued", "generating"] } },
    });
    if (stillBusy === 0 && project.status === "generating") {
      const generatedSlots = await prisma.productStudioAsset.findMany({
        where: { projectId: project.id, kind: "generated" },
        distinct: ["compositionSlot"],
        select: { compositionSlot: true },
      });
      await prisma.productStudioProject.updateMany({
        where: { id: project.id, status: "generating" },
        data: { status: generatedSlots.length === 4 ? "needs_review" : "ready_to_generate" },
      });
    }
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.image_request_skipped",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: {
        slot: args.slot,
        latestRevision: existing?.revision ?? null,
        latestStatus: existing?.status ?? null,
        operatorInstructions: args.operatorInstructions ?? null,
      },
    });
    return { assetId: existing?.id, status: existing?.status, reused: true };
  }
  const revision = plan.revision;

  await prisma.productStudioComposition.update({
    where: { id: composition.id },
    data: { status: "generating", errorMessage: null },
  });

  try {
    // The researched prompt is compiled and stored at research time; operator
    // guidance is layered on here so each revision records the exact prompt
    // that produced it.
    const attributes = (composition.attributes ?? {}) as Record<string, unknown>;
    // Close the QA loop: the corrections the QA model wrote for the rejected
    // revision are fed back in rather than displayed and discarded.
    // Projects researched before productMode existed fall back to "used",
    // the conservative mode in which nothing may be added to the photograph.
    const summary = asSummaryRecord(project.researchSummary);
    const identityRecord = asSummaryRecord(summary?.identifiedProduct);
    const mode = parseProductMode(identityRecord?.productMode);
    const depictableSpec = parseDepictableSpec(identityRecord?.depictableSpec);
    const effectivePrompt = buildEffectivePrompt({
      basePrompt: composition.prompt,
      depictionRules: buildDepictionRules({ mode, depictableSpec }),
      qaCorrections: requiredCorrectionsFrom(existing?.qaResult),
      operatorInstructions: args.operatorInstructions,
    });
    const generated = await generateProductImage({
      prompt: effectivePrompt,
      references: project.assets,
      aspect: detectAspect(
        typeof attributes.layout === "string" ? attributes.layout : null,
        typeof attributes.cropAndNegativeSpace === "string"
          ? attributes.cropAndNegativeSpace
          : null,
      ),
    });
    const qa = await qaProductImage({
      title: project.confirmedTitle ?? project.title,
      mode,
      depictableSpec,
      compositionName: composition.name,
      compositionBrief: briefLinesFromAttributes(composition.attributes),
      identity: identityFromSummary(project.researchSummary),
      references: project.assets,
      generated,
    });
    const contentHash = createHash("sha256").update(generated.data).digest("hex");
    const reportThumbnail = await reportThumbnailFor(generated.data, generated.contentType);
    const generatedSlots = await prisma.productStudioAsset.findMany({
      where: { projectId: project.id, kind: "generated" },
      distinct: ["compositionSlot"],
      select: { compositionSlot: true },
    });
    const completedSlots = new Set(generatedSlots.map((item) => item.compositionSlot));
    completedSlots.add(args.slot);
    const assetStatus = qa.result.verdict === "reject" ? "rejected" : "needs_review";

    const asset = await prisma.$transaction(async (tx) => {
      const created = await tx.productStudioAsset.create({
        data: {
          projectId: project.id,
          kind: "generated",
          compositionSlot: args.slot,
          revision,
          fileName: `composition-${args.slot}-r${revision}.jpg`,
          contentType: generated.contentType,
          bytes: generated.data.byteLength,
          data: new Uint8Array(generated.data),
          reportThumbnail,
          contentHash,
          width: generated.width,
          height: generated.height,
          prompt: effectivePrompt,
          modelName: generated.modelName,
          status: assetStatus,
          qaResult: qa.result as Prisma.InputJsonValue,
        },
      });
      await tx.productStudioComposition.update({
        where: { id: composition.id },
        data: { status: "generated", errorMessage: null },
      });
      await tx.productStudioProject.update({
        where: { id: project.id },
        data: {
          status: completedSlots.size === 4 ? "needs_review" : "ready_to_generate",
          errorMessage: null,
        },
      });
      await tx.aiOutput.create({
        data: {
          userId: args.actorUserId,
          modelProvider: "openai",
          modelName: generated.modelName,
          module: "product_studio_image",
          prompt: effectivePrompt,
          output: qa.rawOutput,
          structuredOutput: qa.result as Prisma.InputJsonValue,
          sourceReferences: {
            projectId: project.id,
            compositionId: composition.id,
            compositionSlot: args.slot,
            sourceImageCount: project.assets.length,
            competitorSourceUrl: composition.sourceUrl,
            generatedAssetHash: contentHash,
          },
          tokenUsage: qa.usage,
          status: "generated",
          assumptions: [],
          warnings: qa.result.warnings,
          confidence: qa.result.identityScore,
        },
      });
      return created;
    });

    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.image_generated",
      entityType: "ProductStudioAsset",
      entityId: asset.id,
      afterData: {
        projectId: project.id,
        slot: args.slot,
        model: generated.modelName,
        contentHash,
        qa: qa.result,
      },
    });
    return { assetId: asset.id, status: assetStatus, reused: false, qa: qa.result };
  } catch (error) {
    const message = errorMessage(error);
    await prisma.$transaction([
      prisma.productStudioComposition.update({
        where: { id: composition.id },
        data: { status: "failed", errorMessage: message },
      }),
      prisma.productStudioProject.update({
        where: { id: project.id },
        data: { status: "failed", errorMessage: message },
      }),
    ]);
    await writeAudit({
      actorUserId: args.actorUserId,
      action: "product_studio.image_failed",
      entityType: "ProductStudioProject",
      entityId: project.id,
      afterData: { slot: args.slot, error: message },
    });
    throw error;
  }
}
