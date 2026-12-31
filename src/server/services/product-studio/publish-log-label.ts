/**
 * How a publish-log row reads on the project page and in the PDF report,
 * restore steps included (DAT-01n). Pure.
 */
export type LabelledLog = {
  kind: string;
  restoreStep: string | null;
  bigCommerceImageId: number | null;
  asset: { compositionSlot: number | null; revision: number; kind?: string } | null;
  /** Set when the row was written to a linked listing on another store. */
  otherListingStore?: string | null;
};

export function publishLogLabel(log: LabelledLog): string {
  const label = baseLabel(log);
  return log.otherListingStore ? `${log.otherListingStore}: ${label}` : label;
}

function baseLabel(log: LabelledLog): string {
  if (log.restoreStep != null) {
    if (log.restoreStep === "thumbnail")
      return `Restore: original thumbnail image #${log.bigCommerceImageId ?? "?"}`;
    if (log.restoreStep === "delete_image")
      return `Restore: removed Studio image #${log.bigCommerceImageId ?? "?"}`;
    if (log.restoreStep === "description") return "Restore: original description";
    return "Restore";
  }
  if (log.kind === "description") return "Full description";
  // A composition set aside when the project was started again (2026-12-31)
  // is still a composition; only a store photo has no slot.
  if (
    log.asset &&
    log.asset.kind &&
    log.asset.kind !== "generated" &&
    !(log.asset.kind === "superseded" && log.asset.compositionSlot != null)
  ) {
    return (
      "Store photo" + (log.bigCommerceImageId != null ? ` → image #${log.bigCommerceImageId}` : "")
    );
  }
  return (
    "Composition " +
    String(log.asset?.compositionSlot ?? "?") +
    (log.asset && log.asset.revision > 1 ? ` r${log.asset.revision}` : "") +
    (log.bigCommerceImageId != null ? ` → image #${log.bigCommerceImageId}` : "")
  );
}
