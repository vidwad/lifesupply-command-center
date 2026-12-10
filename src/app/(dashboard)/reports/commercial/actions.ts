"use server";

import { redirect } from "next/navigation";

import { PERMISSIONS } from "@/lib/permissions";
import { generateCommercialPackReport } from "@/server/services/reports";
import { requirePermission } from "@/server/permissions";

export type FilePackState = { error?: string } | undefined;

/**
 * Files the pack shown on the page as a Report row (RPT-01c). Needs
 * REPORTS_GENERATE; the row starts `generated` and follows the existing
 * approval workflow. Nothing is sent anywhere.
 */
export async function filePackAction(
  _prev: FilePackState,
  formData: FormData,
): Promise<FilePackState> {
  const user = await requirePermission(PERMISSIONS.REPORTS_GENERATE);
  const month = String(formData.get("month") ?? "");
  const storeId = String(formData.get("store") ?? "") || undefined;
  const note = String(formData.get("note") ?? "");
  if (!/^\d{4}-(0[1-9]|1[0-2])$/.test(month)) return { error: "Month is required as YYYY-MM." };

  let report;
  try {
    report = await generateCommercialPackReport({
      month,
      storeId,
      note,
      preparedById: user.id,
      preparedByName: user.name ?? user.email ?? "unknown",
    });
  } catch (err) {
    return { error: err instanceof Error ? err.message : "Failed to file the pack." };
  }
  redirect(`/reports/${report.id}`);
}
