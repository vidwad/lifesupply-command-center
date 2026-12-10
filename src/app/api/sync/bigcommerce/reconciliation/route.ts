/**
 * Run a BC ↔ Command Center reconciliation (Phase 3E) — fans out to all
 * configured + mapped BC stores. The body may name a calendar month
 * (`{ "month": "2026-09" }`, DAT-01e); without one the worker compares the
 * last 30 days.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { dispatchBigCommerceReconciliation } from "@/server/services/sync/bigcommerce-dispatch";
import { parseReconciliationRequest } from "@/server/services/sync/reconciliation-request";
import { requirePermission } from "@/server/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(req: Request): Promise<Response> {
  const actor = await requirePermission(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  let body: unknown = null;
  const raw = await req.text();
  if (raw.trim() !== "") {
    try {
      body = JSON.parse(raw);
    } catch {
      return Response.json({ error: "The request body must be JSON." }, { status: 400 });
    }
  }
  const parsed = parseReconciliationRequest(body, new Date());
  if ("error" in parsed) return Response.json({ error: parsed.error }, { status: 400 });
  const jobs = await dispatchBigCommerceReconciliation({
    actorUserId: actor.id,
    range: parsed.range,
  });
  return Response.json({ jobs, range: parsed.range ? parsed.range.label : "last 30 days" });
}
