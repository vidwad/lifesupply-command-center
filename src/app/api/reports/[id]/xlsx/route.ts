/**
 * The commercial pack report as a spreadsheet (RPT-01c): one row per figure
 * with its unit, currency, basis, coverage and note, so a reader can filter
 * by basis and never meets a bare number. Only `commercial_pack` reports
 * have this shape; other report types answer 404. Audited like the PDF.
 */
import { notFound } from "next/navigation";

import { writeAudit } from "@/server/audit";
import { PERMISSIONS } from "@/lib/permissions";
import { buildXlsxWorkbook, xlsxResponse } from "@/server/services/exports/xlsx";
import { getReportById, isCommercialPackMetadata } from "@/server/services/reports";
import { packRows, type PackFigureRow } from "@/server/services/reports/commercial-pack/rows";
import { requirePermission } from "@/server/permissions";

export const dynamic = "force-dynamic";
export const runtime = "nodejs";

export async function GET(_req: Request, ctx: { params: Promise<{ id: string }> }) {
  const actor = await requirePermission(PERMISSIONS.REPORTS_EXPORT);
  const { id } = await ctx.params;
  const report = await getReportById(id);
  if (!report || !isCommercialPackMetadata(report.metadata)) notFound();

  const rows = packRows(report.metadata.pack);
  const buffer = await buildXlsxWorkbook<PackFigureRow>({
    sheetName: "Commercial pack",
    columns: [
      { header: "Store", key: "store", width: 22, get: (r) => r.store },
      { header: "Section", key: "section", width: 20, get: (r) => r.section },
      { header: "Figure", key: "figure", width: 44, get: (r) => r.figure },
      { header: "Value", key: "value", width: 16, get: (r) => r.value },
      { header: "Unit", key: "unit", width: 8, get: (r) => r.unit },
      { header: "Currency", key: "currency", width: 10, get: (r) => r.currency },
      { header: "Basis", key: "basis", width: 11, get: (r) => r.basis },
      { header: "Coverage", key: "coverage", width: 10, numFmt: "0%", get: (r) => r.coverage },
      { header: "Prior month", key: "priorMonth", width: 14, get: (r) => r.priorMonth },
      {
        header: "Same month last year",
        key: "sameMonthLastYear",
        width: 14,
        get: (r) => r.sameMonthLastYear,
      },
      { header: "Note", key: "note", width: 60, get: (r) => r.note },
    ],
    rows,
  });

  await writeAudit({
    actorUserId: actor.id,
    action: "export.report.xlsx",
    entityType: "report",
    entityId: report.id,
    afterData: { title: report.title, rows: rows.length, bytes: buffer.length },
  });

  const safeName = report.title.replace(/[^a-zA-Z0-9._-]+/g, "-").slice(0, 80);
  return xlsxResponse(`${safeName}.xlsx`, buffer);
}
