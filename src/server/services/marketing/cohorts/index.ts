/**
 * Lifecycle cohorts and the replenishment worklist (MKT-01). Read-only;
 * see lifecycle-cohorts.ts for the definitions and the consent gate.
 */
export {
  ACTIVE_REPEAT_MAX_DAYS,
  COHORT_DEFINITIONS,
  COHORT_LABELS,
  COHORT_WINDOW_MONTHS,
  COHORTS_TTL_MS,
  getStoreLifecycleCohorts,
  LAPSING_MAX_DAYS,
  LIFECYCLE_COHORT_KEYS,
  listCohortStores,
  WORKLIST_LIMIT,
  WORKLIST_WINDOW_DAYS,
  type LifecycleCohort,
  type LifecycleCohortKey,
  type ReplenishmentWorklist,
  type ReplenishmentWorklistEntry,
  type StoreLifecycleCohorts,
} from "./lifecycle-cohorts";
