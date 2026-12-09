/**
 * Incremental BC customer sync — fans out to all configured BC stores
 * but only processes customers/orders changed since that store's last
 * successful customers run (sync-watermark.ts).
 */
import { PERMISSIONS } from "@/lib/permissions";
import { dispatchBigCommerceCustomerSync } from "@/server/services/sync/bigcommerce-dispatch";
import { requirePermission } from "@/server/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function POST(request: Request): Promise<Response> {
  const actor = await requirePermission(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  // Mirrors the shell's Division selector (`?division=`). Absent = all divisions.
  const divisionId = new URL(request.url).searchParams.get("division");
  const jobs = await dispatchBigCommerceCustomerSync({
    mode: "incremental",
    actorUserId: actor.id,
    divisionId,
  });
  return Response.json({ jobs });
}
