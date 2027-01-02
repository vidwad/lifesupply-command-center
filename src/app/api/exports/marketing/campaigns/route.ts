/**
 * Marketing Intelligence campaigns export (MI-04c, docs/49 §13). The same
 * figures and classifications as the campaigns view, for one store and
 * period, as CSV. Reads only; writes an audit row.
 *
 * Needs `marketing.view` and `analytics.export` (docs/49 §5a D-9: the
 * marketing roles export; no new permission is needed).
 */
import { PERMISSIONS } from "@/lib/permissions";
import { writeAudit } from "@/server/audit";
import { requirePermission } from "@/server/permissions";
import { csvResponse, toCsv } from "@/server/services/exports/csv";
import { classifyStoreCampaigns } from "@/server/services/marketing-intelligence/classify-store";
import {
  CAMPAIGN_EXPORT_COLUMNS,
  campaignExportRows,
} from "@/server/services/marketing-intelligence/export";
import { resolvePeriod } from "@/server/services/marketing-intelligence/period";
import { storeAdPerformance } from "@/server/services/marketing-intelligence/reads";
import { listIntelligenceStores } from "@/server/services/product-intelligence";

export const dynamic = "force-dynamic";

export async function GET(req: Request) {
  const actor = await requirePermission(PERMISSIONS.ANALYTICS_EXPORT);
  if (!actor.permissions.includes(PERMISSIONS.MARKETING_VIEW)) {
    return new Response("Exporting the campaigns needs marketing.view.", { status: 403 });
  }
  const { searchParams } = new URL(req.url);
  const stores = await listIntelligenceStores();
  const requested = searchParams.get("store");
  // A named store must exist: a stale link never downloads another store's campaigns.
  const store = requested ? stores.find((s) => s.id === requested) : stores[0];
  if (!store) return new Response("That store was not found.", { status: 404 });
  const now = new Date();
  const period = resolvePeriod(
    {
      period: searchParams.get("period") ?? undefined,
      from: searchParams.get("from") ?? undefined,
      to: searchParams.get("to") ?? undefined,
    },
    now,
  );
  const accounts = await storeAdPerformance({
    storeId: store.id,
    from: period.from,
    to: period.to,
  });
  const classifications = await classifyStoreCampaigns(store.id, now, period, accounts);
  const rows = campaignExportRows(accounts, classifications);
  const csv = toCsv({ headers: CAMPAIGN_EXPORT_COLUMNS, rows });

  await writeAudit({
    actorUserId: actor.id,
    action: "marketing.campaigns_exported",
    entityType: "Store",
    entityId: store.id,
    afterData: { from: period.from, to: period.to, rows: rows.length },
  });

  const slug = store.name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/(^-|-$)/g, "");
  const incomplete = period.incomplete ? "-incomplete" : "";
  return csvResponse(
    `marketing-campaigns-${slug}-${period.from}-to-${period.to}${incomplete}.csv`,
    csv,
  );
}
