/**
 * Who may read stored AI output (owner decision, 2026-12-29).
 *
 * An agent run, an analyst answer or an assistant reply is written with the
 * permissions of the person who asked, so one produced for a pricing.view
 * holder can carry costs and margins. Stored output is therefore readable by
 * its own author, and by others only with pricing.view: the agent run list
 * and detail, the AI Analyst's recent outputs, AI output review and turning
 * another person's recommendation into a task all apply this.
 *
 * The shared dashboard briefing is read by everyone with dashboard.view. It
 * has carried no per-product margins since PR #397; whether a stored one did
 * is read from its own prompt, which holds the low-margin section heading
 * exactly when the margins were sent. Such a briefing is shown only to
 * pricing.view holders.
 *
 * Pure: no database, so it is tested directly.
 */
import { PERMISSIONS } from "@/lib/permissions";

type Viewer = { id: string; permissions: readonly string[] };

/** True when the viewer may read AI output other people produced. */
export function maySeeOthersAiOutput(viewer: Viewer): boolean {
  return viewer.permissions.includes(PERMISSIONS.PRICING_VIEW);
}

/** True when the viewer may read output produced by `authorId`. */
export function mayReadAiOutput(viewer: Viewer, authorId: string | null | undefined): boolean {
  return maySeeOthersAiOutput(viewer) || (authorId != null && authorId === viewer.id);
}

/** Restricts an AiOutput query to what the viewer may read. */
export function aiOutputReaderWhere(viewer: Viewer): { userId?: string } {
  return maySeeOthersAiOutput(viewer) ? {} : { userId: viewer.id };
}

/** Restricts an AgentRun query to what the viewer may read. */
export function agentRunReaderWhere(viewer: Viewer): { triggeredById?: string } {
  return maySeeOthersAiOutput(viewer) ? {} : { triggeredById: viewer.id };
}

/** The heading the briefing context gives the low-margin products (ai/index.ts). */
export const LOW_MARGIN_BRIEFING_HEADING = "## Low-margin products";

/** True when a stored briefing prompt carried per-product margins. */
export function briefingIncludesProductMargins(prompt: string): boolean {
  return prompt.includes(LOW_MARGIN_BRIEFING_HEADING);
}

/** True when the viewer may read the shared dashboard briefing. */
export function mayReadSharedBriefing(
  viewer: Viewer,
  briefing: { includesProductMargins: boolean },
): boolean {
  return maySeeOthersAiOutput(viewer) || !briefing.includesProductMargins;
}
