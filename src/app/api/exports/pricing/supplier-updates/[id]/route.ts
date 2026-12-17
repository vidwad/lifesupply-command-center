/**
 * Export of one supplier price update: every sheet line with its match, cost,
 * current and proposed price, status and reason.
 *
 * Read-only. Requires pricing.export. Like the pricing-run export it is not
 * gated on pricing.intelligence: the flag stops new activity, and an operator
 * may need the stored list out precisely because the flag was tripped.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { csvResponse, toCsv } from "@/server/services/exports/csv";
import {
  exportSupplierPriceUpdateItems,
  getSupplierPriceUpdate,
} from "@/server/services/pricing/supplier-price-update/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

const money = (value: unknown): string => (value == null ? "" : Number(value).toFixed(2));

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  await requirePermission(PERMISSIONS.PRICING_EXPORT);
  const { id } = await params;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) return Response.json({ error: "Not found" }, { status: 404 });
  const items = await exportSupplierPriceUpdateItems(id);

  const body = toCsv({
    headers: [
      { key: "sheet_row", label: "sheet_row", get: (r: (typeof items)[number]) => r.uploadRow },
      { key: "sku", label: "sku", get: (r) => r.sku },
      { key: "matched_sku", label: "matched_sku", get: (r) => r.matchedSku ?? "" },
      { key: "product_name", label: "product_name", get: (r) => r.productName ?? "" },
      { key: "cost", label: "cost", get: (r) => money(r.costPrice) },
      { key: "current_price", label: "current_price", get: (r) => money(r.currentRegularPrice) },
      {
        key: "current_sale_price",
        label: "current_sale_price",
        get: (r) => money(r.currentSalePrice),
      },
      { key: "proposed_price", label: "proposed_price", get: (r) => money(r.proposedPrice) },
      { key: "change_pct", label: "change_pct", get: (r) => money(r.changePct) },
      { key: "status", label: "status", get: (r) => r.status },
      { key: "reason", label: "reason", get: (r) => r.reason ?? "" },
      { key: "product_id", label: "product_id", get: (r) => r.productId ?? "" },
      { key: "variant_id", label: "variant_id", get: (r) => r.productVariantId ?? "" },
    ],
    rows: items,
  });

  return csvResponse(`supplier-price-update-${detail.update.id}.csv`, body);
}
