/**
 * Export of one supplier price update: every sheet line with its match, cost,
 * current and proposed price, status and reason.
 *
 * Read-only. Requires pricing.export. Like the pricing-run export it is not
 * gated on pricing.intelligence: the flag stops new activity, and an operator
 * may need the stored list out precisely because the flag was tripped.
 */
import { PERMISSIONS } from "@/lib/permissions";
import { writeAudit } from "@/server/audit";
import { requirePermission } from "@/server/permissions";
import { csvResponse, toCsv } from "@/server/services/exports/csv";
import { sheetDetailEntries } from "@/server/services/pricing/supplier-price-update/cost-plus";
import {
  exportSupplierPriceUpdateItems,
  getSupplierPriceUpdate,
} from "@/server/services/pricing/supplier-price-update/service";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

/** A new product's whole sheet line in one cell: "Heading: value | Heading: value". */
const sheetDetailsText = (value: unknown): string | null => {
  const entries = sheetDetailEntries(value);
  return entries.length ? entries.map(([key, text]) => `${key}: ${text}`).join(" | ") : null;
};

const money = (value: unknown): string => (value == null ? "" : Number(value).toFixed(2));

/**
 * The SKU and the name come from the supplier's sheet. A cell that starts
 * with =, +, - or @ is run as a formula when the export is opened in a
 * spreadsheet, so those are written with a leading apostrophe, which a
 * spreadsheet shows as plain text.
 */
const plainText = (value: string | null): string => {
  const text = value ?? "";
  return /^[=+\-@\t\r]/.test(text) ? `'${text}` : text;
};

export async function GET(
  _request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const user = await requirePermission(PERMISSIONS.PRICING_EXPORT);
  const { id } = await params;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) return Response.json({ error: "Not found" }, { status: 404 });
  const items = await exportSupplierPriceUpdateItems(id);
  // The export carries supplier costs, so who took it out is recorded.
  await writeAudit({
    actorUserId: user.id,
    action: "pricing.supplier_update_exported",
    entityType: "SupplierPriceUpdate",
    entityId: id,
    afterData: { lines: items.length },
  });

  const body = toCsv({
    headers: [
      { key: "kind", label: "kind", get: (r: (typeof items)[number]) => r.kind },
      { key: "sheet_row", label: "sheet_row", get: (r) => (r.uploadRow > 0 ? r.uploadRow : "") },
      { key: "sku", label: "sku", get: (r) => plainText(r.sku) },
      { key: "matched_sku", label: "matched_sku", get: (r) => plainText(r.matchedSku) },
      { key: "product_name", label: "product_name", get: (r) => plainText(r.productName) },
      { key: "manufacturer", label: "manufacturer", get: (r) => plainText(r.manufacturer) },
      { key: "category", label: "category", get: (r) => plainText(r.category) },
      { key: "upc", label: "upc", get: (r) => plainText(r.upc) },
      { key: "supplier_marker", label: "supplier_marker", get: (r) => plainText(r.supplierTag) },
      { key: "cost", label: "cost", get: (r) => money(r.costPrice) },
      { key: "heavy_fee", label: "heavy_fee", get: (r) => money(r.heavyFee) },
      { key: "previous_cost", label: "previous_cost", get: (r) => money(r.previousCost) },
      { key: "current_price", label: "current_price", get: (r) => money(r.currentRegularPrice) },
      {
        key: "current_sale_price",
        label: "current_sale_price",
        get: (r) => money(r.currentSalePrice),
      },
      { key: "proposed_price", label: "proposed_price", get: (r) => money(r.proposedPrice) },
      { key: "change_pct", label: "change_pct", get: (r) => money(r.changePct) },
      { key: "stock", label: "stock", get: (r) => r.stockLevel ?? "" },
      { key: "units_sold_90d", label: "units_sold_90d", get: (r) => r.unitsSold90d ?? "" },
      { key: "needs_images", label: "needs_images", get: (r) => (r.needsImages ? "yes" : "") },
      {
        key: "supplier_sheet_details",
        label: "supplier_sheet_details",
        get: (r) => plainText(sheetDetailsText(r.sheetDetails)),
      },
      { key: "status", label: "status", get: (r) => r.status },
      { key: "reason", label: "reason", get: (r) => r.reason ?? "" },
      { key: "product_id", label: "product_id", get: (r) => r.productId ?? "" },
      { key: "variant_id", label: "variant_id", get: (r) => r.productVariantId ?? "" },
    ],
    rows: items,
  });

  return csvResponse(`supplier-price-update-${detail.update.id}.csv`, body);
}
