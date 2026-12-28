/**
 * Feature flag keys used by the application. Keep in sync with the
 * `FeatureFlag` table seed in prisma/seed/feature-flags.ts.
 *
 * Per docs/14 §16 + docs/16 §16, every high-risk capability must gate on a
 * flag so it can be disabled without a redeploy. Flags listed here default
 * to OFF when the row is absent.
 */
export const FEATURE_FLAGS = {
  /** Run any supplier portal automation (login, scrape, prepare). */
  SUPPLIER_AUTOMATION: "supplier.automation",
  /** Submit prepared supplier orders to the supplier portal. */
  SUPPLIER_ORDER_SUBMIT: "supplier.order_submit",
  /** Allow BigCommerce write-backs (price, inventory, fulfillment). */
  EXTERNAL_WRITEBACKS: "external.writebacks",
  /** Allow QuickBooks write-backs (journal entries, adjustments). */
  QUICKBOOKS_WRITEBACKS: "quickbooks.writebacks",
  /** Allow AI to initiate any mutation. AI may always read + draft. */
  AI_ACTIONS: "ai.actions",
  /** Allow outbound Mailchimp sends (campaigns, segments). */
  MAILCHIMP_SEND: "mailchimp.send",
  /** Generate and distribute investor-facing materials. */
  INVESTOR_DISTRIBUTION: "investor.distribution",
  /** Use forecasting / scenario planning routes. */
  FORECASTING: "forecasting.enabled",
  /** Enable the Pricing Intelligence module (read-only workflows). */
  PRICING_INTELLIGENCE: "pricing.intelligence",
  /** Allow approval-gated BigCommerce sale-price writebacks. */
  PRICING_WRITEBACKS: "pricing.writebacks",
  /** Allow sending approved supplier price updates (regular prices) to BigCommerce. Default OFF; kill switch. */
  PRICING_SUPPLIER_PRICE_WRITES: "pricing.supplier_price_writes",
  /** Allow hiding listings a supplier no longer lists, from an approved supplier price update. Default OFF; kill switch. */
  PRICING_SUPPLIER_LISTING_ARCHIVE: "pricing.supplier_listing_archive",
  /** Allow creating a supplier's new products as hidden drafts, from an approved supplier price update. Default OFF; kill switch. */
  PRICING_SUPPLIER_PRODUCT_CREATE: "pricing.supplier_product_create",
  /** Enable the review-only product research and creative workspace. */
  PRODUCT_STUDIO: "product_studio.enabled",
  /** Allow Product Studio to spend image-generation credits. */
  PRODUCT_STUDIO_IMAGE_GENERATION: "product_studio.image_generation",
  /** Allow Product Studio to publish approved images and the description to BigCommerce. Default OFF; kill switch. */
  PRODUCT_STUDIO_PUBLISH: "product_studio.publish",
  /** Allow unattended Product Studio runs: research, generation, automatic QA review and, with the publish flags, publishing, for selected products. Default OFF; kill switch. */
  PRODUCT_STUDIO_AUTOPILOT: "product_studio.autopilot",
  /** Accept public website inquiries into the intake (Stage 7). Default OFF. */
  PUBLIC_INQUIRY_INTAKE: "public_inquiry.intake",
  /** Send inquiry acknowledgment and owner notification emails (Stage 7). Default OFF; kill switch. */
  PUBLIC_INQUIRY_SEND: "public_inquiry.send",
  /** Let the assistant drawer open live voice sessions, which spend GPT-Live minutes. Default OFF; kill switch. */
  AI_LIVE_VOICE: "ai.live_voice",
} as const;

export type FeatureFlagKey = (typeof FEATURE_FLAGS)[keyof typeof FEATURE_FLAGS];

export const ALL_FEATURE_FLAG_KEYS: FeatureFlagKey[] = Object.values(FEATURE_FLAGS);

/**
 * Human descriptions for the admin UI. Keep concise — the admin column has
 * limited width.
 */
export const FEATURE_FLAG_DESCRIPTIONS: Record<FeatureFlagKey, string> = {
  [FEATURE_FLAGS.SUPPLIER_AUTOMATION]:
    "Run supplier portal automation (login, scrape, prepare). Read-only checks.",
  [FEATURE_FLAGS.SUPPLIER_ORDER_SUBMIT]:
    "Submit prepared supplier orders. Requires supplier.automation also on.",
  [FEATURE_FLAGS.EXTERNAL_WRITEBACKS]:
    "Push updates back to BigCommerce (prices, inventory, fulfillment).",
  [FEATURE_FLAGS.QUICKBOOKS_WRITEBACKS]: "Push journal entries / adjustments to QuickBooks.",
  [FEATURE_FLAGS.AI_ACTIONS]: "Allow AI to initiate any mutation. AI can always read and draft.",
  [FEATURE_FLAGS.MAILCHIMP_SEND]: "Send Mailchimp campaigns and export segments.",
  [FEATURE_FLAGS.INVESTOR_DISTRIBUTION]: "Generate + distribute investor-facing materials.",
  [FEATURE_FLAGS.FORECASTING]: "Enable forecasting / scenario routes.",
  [FEATURE_FLAGS.PRICING_INTELLIGENCE]:
    "Enable Pricing Intelligence setup and read-only recommendation workflows.",
  [FEATURE_FLAGS.PRICING_WRITEBACKS]:
    "Allow approval-gated BigCommerce sale-price writebacks (also requires external.writebacks).",
  [FEATURE_FLAGS.PRICING_SUPPLIER_PRICE_WRITES]:
    "Send approved supplier price updates to BigCommerce as regular prices, in batches a person starts (also requires external.writebacks).",
  [FEATURE_FLAGS.PRICING_SUPPLIER_LISTING_ARCHIVE]:
    "Hide listings a supplier no longer lists and stop them being bought, in batches a person starts; nothing is deleted (also requires external.writebacks).",
  [FEATURE_FLAGS.PRICING_SUPPLIER_PRODUCT_CREATE]:
    "Create a supplier's new products in BigCommerce as hidden drafts that cannot be bought, in batches a person starts (also requires external.writebacks).",
  [FEATURE_FLAGS.PRODUCT_STUDIO]:
    "Enable Product Studio intake, retailer research, price observations, and draft review.",
  [FEATURE_FLAGS.PRODUCT_STUDIO_IMAGE_GENERATION]:
    "Generate review-only product images from authoritative user-uploaded references.",
  [FEATURE_FLAGS.PRODUCT_STUDIO_PUBLISH]:
    "Publish upload-approved Product Studio images and description to BigCommerce (also requires external.writebacks).",
  [FEATURE_FLAGS.PRODUCT_STUDIO_AUTOPILOT]:
    "Run Product Studio unattended for selected products: research, images, automatic QA review and regeneration (also requires product_studio.enabled and image_generation).",
  [FEATURE_FLAGS.PUBLIC_INQUIRY_INTAKE]:
    "Accept public website inquiries into the Command Center queue (requires the inquiry table).",
  [FEATURE_FLAGS.PUBLIC_INQUIRY_SEND]:
    "Send inquiry acknowledgment and owner notification emails (routes to the sink when configured).",
  [FEATURE_FLAGS.AI_LIVE_VOICE]:
    "Allow live voice dialog in the assistant drawer. Spends GPT-Live minutes and backend tokens within the daily voice budgets in AI Settings.",
};
