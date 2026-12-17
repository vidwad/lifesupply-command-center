/**
 * High-risk action chokepoint canaries (Phase 11C — row 11C-14).
 *
 * Source-level guard that each high-risk capability keeps its layered
 * controls wired: feature-flag gate (requireFeature / isFeatureOn), and —
 * where the control model demands it — approval and audit references.
 * These complement the live combined-control tests that run in staging;
 * their job is to make silently removing a gate a CI failure.
 */
import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const SRC = join(__dirname, "..", "..");
const read = (rel: string) => readFileSync(join(SRC, rel), "utf8");

type Chokepoint = {
  capability: string;
  file: string;
  mustContain: string[];
};

const CHOKEPOINTS: Chokepoint[] = [
  {
    capability: "Mailchimp campaign export/send",
    file: "server/services/marketing/campaigns.ts",
    // partitionSnapshotByCurrentConsent = export-time suppression re-check
    // (11D-08): suppression must win at the last egress point too.
    mustContain: [
      "FEATURE_FLAGS.MAILCHIMP_SEND",
      "writeAudit",
      "partitionSnapshotByCurrentConsent",
    ],
  },
  {
    capability: "Supplier order submission",
    file: "server/services/automation/runs.ts",
    mustContain: [
      "FEATURE_FLAGS.SUPPLIER_ORDER_SUBMIT",
      "FEATURE_FLAGS.SUPPLIER_AUTOMATION",
      'approval.status !== "approved"',
    ],
  },
  {
    capability: "Supplier portal checks",
    file: "server/services/automation/checks.ts",
    mustContain: ["requireFeature(FEATURE_FLAGS.SUPPLIER_AUTOMATION)", "writeAudit"],
  },
  {
    capability: "Investor material release",
    file: "server/services/strategic/investor-updates.ts",
    mustContain: ["FEATURE_FLAGS.INVESTOR_DISTRIBUTION", "writeAudit"],
  },
  {
    capability: "Forecast scenario generation",
    file: "server/services/financials/forecast-scenarios.ts",
    mustContain: ["requireFeature(FEATURE_FLAGS.FORECASTING)", "writeAudit"],
  },
  {
    capability: "AI-initiated mutations",
    file: "server/services/ai/actions.ts",
    mustContain: ["FEATURE_FLAGS.AI_ACTIONS"],
  },
  {
    capability: "Pricing BigCommerce sale-price writeback",
    file: "server/services/pricing/writeback.ts",
    // Three flags, not one: external.writebacks is the platform gate for any
    // BigCommerce write and pricing.writebacks is this feature's own. Both sit
    // in the kill set, so tripping the kill switch stops this path.
    // The flag list itself lives in writeback-eligibility.ts and is applied by
    // the read-only writeback-read.ts (DP-6A split); the write service calls
    // that shared checker rather than re-listing the flags.
    mustContain: [
      "flagsBlockingWriteback()",
      "pricing.writeback_bigcommerce",
      "writeAudit",
      "priceWritebackLog.create",
    ],
  },
  {
    capability: "Supplier price send: regular prices to BigCommerce, and their rollback",
    file: "server/services/pricing/supplier-price-send/send.ts",
    // Its own switch plus the module's and the platform's, applied through
    // the shared checker in send-read.ts; the permission; a log row holding
    // the old price before each request.
    mustContain: [
      "flagsBlockingSupplierPriceSend()",
      "SEND_PERMISSION",
      "writeAudit",
      "supplierPriceSendLog.create",
      "decideSend(",
      "decideRollback(",
    ],
  },
  {
    capability: "Pricing BigCommerce sale-price rollback",
    file: "server/services/pricing/rollback.ts",
    // A rollback is a live price change too, so it carries the same three
    // flags and the same permission as the forward write.
    mustContain: [
      "flagsBlockingWriteback()",
      "pricing.writeback_bigcommerce",
      "writeAudit",
      "canRollBackAfterRead",
    ],
  },
  {
    capability: "Product Studio image generation",
    file: "server/services/product-studio/index.ts",
    mustContain: ["FEATURE_FLAGS.PRODUCT_STUDIO_IMAGE_GENERATION", "requireFeature", "writeAudit"],
  },
  {
    capability: "Product Studio publish to BigCommerce",
    file: "server/services/product-studio/publish.ts",
    // The second external write-back (2026-10-22). Three flags through the
    // shared checker, the Super Admin-only permission re-asserted in the
    // service, an audit on every outcome, and a log row before each request.
    mustContain: [
      "flagsBlockingPublish()",
      "products.approve_bigcommerce_update",
      "writeAudit",
      "productStudioPublishLog.create",
    ],
  },
  {
    capability: "Product Studio unattended runs",
    file: "server/services/product-studio/autopilot.ts",
    // The first path that spends and approves without a person pressing a
    // button each time (2026-10-27): three flags through the shared checker
    // at creation, start and every step, the Super Admin-only permission
    // re-asserted in the service, an Approval row, and an audit on every
    // outcome. autopilot-canaries.test.ts holds the rest.
    mustContain: [
      "flagsBlockingAutopilot()",
      "PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE",
      'approvalType: "product_studio_autopilot"',
      "writeAudit",
    ],
  },
];

describe("high-risk chokepoints stay wired", () => {
  for (const point of CHOKEPOINTS) {
    it(point.capability, () => {
      const src = read(point.file);
      for (const needle of point.mustContain) {
        expect(src, `${point.file} must contain: ${needle}`).toContain(needle);
      }
    });
  }

  it("the Mailchimp export never auto-sends — campaigns land as drafts", () => {
    // Export creates the campaign in Mailchimp DRAFT state; the operator
    // sends from inside Mailchimp after final review (CLAUDE.md §13). An
    // actual `campaignsApi.send(...)` call appearing here is a CI failure.
    const src = read("server/services/marketing/campaigns.ts");
    expect(src).not.toContain("campaignsApi.send(");
    expect(src, "the deliberate no-send decision comment must stay").toContain(
      "deliberately do NOT",
    );
  });

  it("the kill switch covers every external-action flag", () => {
    const killSwitch = read("server/services/feature-flags/kill-switch.ts");
    for (const flag of [
      "SUPPLIER_AUTOMATION",
      "SUPPLIER_ORDER_SUBMIT",
      "EXTERNAL_WRITEBACKS",
      "QUICKBOOKS_WRITEBACKS",
      "AI_ACTIONS",
      "MAILCHIMP_SEND",
      "INVESTOR_DISTRIBUTION",
      "PRODUCT_STUDIO_IMAGE_GENERATION",
      "PRODUCT_STUDIO_PUBLISH",
      "PRODUCT_STUDIO_AUTOPILOT",
      "PRICING_WRITEBACKS",
    ]) {
      expect(killSwitch, `kill switch must include ${flag}`).toContain(flag);
    }
  });

  it("the pricing writeback declares all three required flags", () => {
    // That no bulk or scheduled path exists is asserted in
    // services/pricing/writeback-canaries.test.ts, which strips comments first.
    // Asserting it here against raw source would trip on the module's own
    // documentation of the guarantee.
    const rules = read("server/services/pricing/writeback-eligibility.ts");
    for (const flag of ["PRICING_INTELLIGENCE", "PRICING_WRITEBACKS", "EXTERNAL_WRITEBACKS"]) {
      expect(rules, flag).toContain(flag);
    }
  });

  it("feature flags default OFF when no row exists", () => {
    const service = read("server/services/feature-flags/index.ts");
    // The absent-row path must resolve to false — flags are opt-in.
    expect(service).toMatch(/\?\?\s*false|return false/);
  });
});
