import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";

export const dynamic = "force-dynamic";

/**
 * The competitor list moved to Admin → Competitors (owner decision,
 * 2026-12-31): one list for price checks, comparisons and photo searches.
 */
export default async function PricingCompetitorsPage() {
  await requirePermission(PERMISSIONS.PRICING_VIEW);
  redirect("/admin/competitors");
}
