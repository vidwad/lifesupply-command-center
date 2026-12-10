/**
 * Replenishment reminder drafts and their offline preview (MKT-02a). Pure
 * templates over MKT-01's worklist, the consent verdict re-checked per
 * entry, and the proposed control-group split; read-only, nothing delivered,
 * exported or synced. See templates.ts and preview.ts.
 */
export {
  assignControlGroup,
  CONTROL_GROUP_BUCKETS,
  CONTROL_GROUP_SHARE,
  type ControlGroupAssignment,
} from "./control-group";
export {
  buildStoreReplenishmentDraftPreview,
  loadStoreReplenishmentDraftPreview,
  PREVIEW_LIMIT_PER_VARIANT,
  type DraftEligibility,
  type DraftEligibilityCode,
  type DraftVariantGroup,
  type ReplenishmentDraftPreviewEntry,
  type StoreReplenishmentDraftPreview,
} from "./preview";
export {
  chooseDraftVariant,
  DRAFT_VARIANT_DEFINITIONS,
  DRAFT_VARIANT_LABELS,
  DRAFT_VARIANTS,
  draftReplenishmentReminder,
  DUE_NOW_TOLERANCE_DAYS,
  findForbiddenTerms,
  FORBIDDEN_HEALTH_TERMS,
  formatUtcDate,
  type ReplenishmentDraft,
  type ReplenishmentDraftFacts,
  type ReplenishmentDraftReviewFlag,
  type ReplenishmentDraftVariant,
} from "./templates";
