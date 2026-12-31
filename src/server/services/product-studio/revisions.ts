/**
 * Generation revision policy (pure). A composition slot's latest generated
 * asset controls whether a new generation may run:
 *
 * - no asset yet          → create revision 1
 * - latest is rejected    → create the next revision (regeneration)
 * - latest is approved    → create the next revision ONLY when the operator
 *                           explicitly asked to revise it (2026-10-26); the
 *                           approved image stays on record and the revision
 *                           goes through review again
 * - anything else         → reuse: the image is still under review, and
 *                           generating again would silently duplicate spend
 *                           and bypass the review trail
 *
 * Prior revisions are never overwritten — each regeneration is a new row.
 *
 * A project started again with a new photograph (2026-12-31) sets its drafts
 * aside as "superseded"; the slot then has no latest draft, and its next
 * revision continues after the highest set-aside one (`floor`), so revision
 * numbers never repeat within a slot and the history reads in order.
 */
export type RevisionPlan = { action: "reuse" } | { action: "create"; revision: number };

export function planGenerationRevision(
  latest: { revision: number; status: string } | null,
  options: { revise?: boolean; floor?: number } = {},
): RevisionPlan {
  if (!latest) return { action: "create", revision: Math.max(0, options.floor ?? 0) + 1 };
  if (latest.status === "rejected") return { action: "create", revision: latest.revision + 1 };
  if (latest.status === "approved" && options.revise === true) {
    return { action: "create", revision: latest.revision + 1 };
  }
  return { action: "reuse" };
}
