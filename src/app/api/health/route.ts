/**
 * Public health endpoint. Returns:
 *   - status: ok | degraded | failing
 *   - timestamp + uptime
 *   - DB reachability (raw SELECT 1)
 *   - OpenAI credential present
 *   - High-risk feature-flag posture (any kill-switch on?)
 *
 * NEVER exposes secrets or row counts. Designed for uptime probes + the
 * disaster-recovery runbook (docs/16 §12, §19).
 *
 * Returns 200 on ok, 503 on failing. degraded returns 200 so probes that
 * gate on HTTP status don't trip on optional integrations being missing.
 */

import { prisma } from "@/server/db/client";
import { ALL_FEATURE_FLAG_KEYS, FEATURE_FLAGS } from "@/lib/feature-flags";
import { resolveCredential } from "@/server/services/integrations";
import { getFeatureFlags } from "@/server/services/feature-flags";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

type CheckStatus = "ok" | "degraded" | "failing" | "skipped";

type Check = {
  name: string;
  status: CheckStatus;
  /** Optional human-readable note. NEVER include secrets. */
  detail?: string;
};

const STARTED_AT = Date.now();

async function checkDatabase(): Promise<Check> {
  try {
    // Lightweight ping that returns one row regardless of schema state.
    await prisma.$queryRaw`SELECT 1`;
    return { name: "database", status: "ok" };
  } catch (err) {
    return {
      name: "database",
      status: "failing",
      detail: err instanceof Error ? err.name : "unknown",
    };
  }
}

async function checkOpenAi(): Promise<Check> {
  try {
    const key = await resolveCredential("openai", "apiKey");
    return key
      ? { name: "openai", status: "ok" }
      : { name: "openai", status: "skipped", detail: "no credential" };
  } catch {
    // resolveCredential should not throw; defensive.
    return { name: "openai", status: "skipped", detail: "credential resolution failed" };
  }
}

async function checkFeatureFlags(): Promise<Check> {
  // Surface high-risk flag posture so probes can alert if something risky
  // is enabled in a deployment that should not have it on.
  const flags = await getFeatureFlags(ALL_FEATURE_FLAG_KEYS);
  const risky: string[] = [];
  for (const key of [
    FEATURE_FLAGS.SUPPLIER_ORDER_SUBMIT,
    FEATURE_FLAGS.EXTERNAL_WRITEBACKS,
    FEATURE_FLAGS.QUICKBOOKS_WRITEBACKS,
    FEATURE_FLAGS.AI_ACTIONS,
    FEATURE_FLAGS.MAILCHIMP_SEND,
    // External-action flag that was missing from this probe list until
    // Phase 11E — the staging smoke test alerts on any of these being ON.
    FEATURE_FLAGS.INVESTOR_DISTRIBUTION,
    // Spends OpenAI image-generation credits; kill-switch covered, so the
    // health probe must observe it like the other kill-set flags.
    FEATURE_FLAGS.PRODUCT_STUDIO_IMAGE_GENERATION,
    // Writes Product Studio images and descriptions to a BigCommerce product
    // (2026-10-22); kill-switch covered, so the probe observes it.
    FEATURE_FLAGS.PRODUCT_STUDIO_PUBLISH,
    // Lets a run spend on research and images and approve drafts without a
    // person (2026-10-27); kill-switch covered, so the probe observes it.
    FEATURE_FLAGS.PRODUCT_STUDIO_AUTOPILOT,
    // Future BigCommerce sale-price writebacks (DP-1 ships no write path);
    // kill-switch covered, so the probe observes it from day one.
    FEATURE_FLAGS.PRICING_WRITEBACKS,
    // Regular prices from approved supplier price updates (docs/46 §5).
    FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES,
    // Hiding listings a supplier no longer lists (docs/46 §5.4).
    FEATURE_FLAGS.PRICING_SUPPLIER_LISTING_ARCHIVE,
    // Creating a supplier's new products as hidden drafts (docs/46 §5.5).
    FEATURE_FLAGS.PRICING_SUPPLIER_PRODUCT_CREATE,
  ]) {
    if (flags[key]) risky.push(key);
  }
  return {
    name: "feature_flags",
    status: "ok",
    detail: risky.length > 0 ? `high-risk ON: ${risky.join(", ")}` : "no high-risk flags on",
  };
}

/**
 * The public surface (Vercel, `PUBLIC_SITE_MODE=true`, no `DATABASE_URL`) has no
 * database by design (D-02). Its probe reports that surface as ok without
 * touching Prisma; the Command Center surface keeps the full checks.
 */
function isPublicSurface() {
  return process.env.PUBLIC_SITE_MODE === "true" || !process.env.DATABASE_URL;
}

export async function GET() {
  if (isPublicSurface()) {
    return new Response(
      JSON.stringify(
        {
          status: "ok",
          surface: "public-web",
          environment: process.env.DEPLOY_ENV ?? "unknown",
          timestamp: new Date().toISOString(),
          uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
          checks: [
            { name: "database", status: "skipped", detail: "public surface has no database" },
          ],
        },
        null,
        2,
      ),
      {
        status: 200,
        headers: { "Content-Type": "application/json; charset=utf-8", "Cache-Control": "no-store" },
      },
    );
  }
  const checks = await Promise.all([checkDatabase(), checkOpenAi(), checkFeatureFlags()]);
  const failing = checks.some((c) => c.status === "failing");
  const degraded = checks.some((c) => c.status === "degraded");
  const status: CheckStatus = failing ? "failing" : degraded ? "degraded" : "ok";

  const body = {
    status,
    // Which stack answered (staging/production). Non-sensitive; set via the
    // DEPLOY_ENV env var in the Render blueprints (Phase 11B).
    environment: process.env.DEPLOY_ENV ?? "unknown",
    timestamp: new Date().toISOString(),
    uptimeSeconds: Math.floor((Date.now() - STARTED_AT) / 1000),
    checks,
  };

  return new Response(JSON.stringify(body, null, 2), {
    status: failing ? 503 : 200,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
    },
  });
}
