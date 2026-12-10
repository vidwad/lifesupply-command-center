/**
 * How a publish-log row reads on the project page and in the PDF report,
 * restore steps included (DAT-01n). Pure.
 */
export type LabelledLog = {
  kind: string;
  restoreStep: string | null;
  bigCommerceImageId: number | null;
  asset: { compositionSlot: number | null; revision: number } | null;
};

export function publishLogLabel(log: LabelledLog): string {
  if (log.restoreStep != null) {
    if (log.restoreStep === "thumbnail")
      return `Restore: original thumbnail image #${log.bigCommerceImageId ?? "?"}`;
    if (log.restoreStep === "delete_image")
      return `Restore: removed Studio image #${log.bigCommerceImageId ?? "?"}`;
    if (log.restoreStep === "description") return "Restore: original description";
    return "Restore";
  }
  if (log.kind === "description") return "Full description";
  return (
    "Composition " +
    String(log.asset?.compositionSlot ?? "?") +
    (log.asset && log.asset.revision > 1 ? ` r${log.asset.revision}` : "") +
    (log.bigCommerceImageId != null ? ` → image #${log.bigCommerceImageId}` : "")
  );
}
