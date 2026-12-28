import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatDateTime } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { loadClinicActor } from "@/server/services/clinic/access";
import { getReorderDraft } from "@/server/services/clinic/drafts";
import {
  ClinicAccessError,
  DRAFT_KIND_LABELS,
  DRAFT_STATUS_LABELS,
  MAX_NOTES_CHARS,
  NOTES_EXCLUSION_LABEL,
  TYPED_TEXT_EXCLUSION_LABEL,
  priceSourceLabel,
  type DraftStatus,
} from "@/server/services/clinic/rules";

import {
  DraftLineForm,
  DraftNotesForm,
  ReviewDraftForm,
  SubmitDraftForm,
  WithdrawDraftForm,
} from "../../forms";

export const metadata = { title: "Clinic draft" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ draftId: string }> };

const STATUS_VARIANT: Record<string, "outline" | "warning" | "success" | "secondary"> = {
  draft: "outline",
  returned: "warning",
  submitted: "warning",
  approved: "success",
  cancelled: "secondary",
};

export default async function ClinicDraftPage({ params }: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.CLINIC_ACCESS);
  const actor = await loadClinicActor(user);
  const { draftId } = await params;
  const draft = await getReorderDraft(actor, draftId).catch((error: unknown) => {
    // A draft the actor cannot see answers as one that does not exist.
    if (error instanceof ClinicAccessError) return null;
    throw error;
  });
  if (!draft) notFound();

  const kind = DRAFT_KIND_LABELS[draft.kind];
  const units = draft.lines.reduce((sum, line) => sum + line.requestedQty, 0);

  return (
    <div className="space-y-6">
      <PageHeader
        title={`${kind}${draft.listName ? `: ${draft.listName}` : ""}`}
        description={`${draft.accountName}, ${draft.siteName}. A draft is a request for LifeSupply staff to review. It places no order.`}
        breadcrumb={
          <Link
            href={`/clinic/accounts/${draft.accountId}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> {draft.accountName}
          </Link>
        }
        actions={
          <Badge variant={STATUS_VARIANT[draft.status] ?? "outline"} data-testid="draft-status">
            {DRAFT_STATUS_LABELS[draft.status as DraftStatus] ?? draft.status}
          </Badge>
        }
      />
      <div className="space-y-4 px-4 pb-8 md:px-6">
        {draft.status === "returned" ? (
          <Card>
            <CardContent className="space-y-1 pt-6 text-sm">
              <p className="font-medium">Returned by the reviewer.</p>
              <p className="break-words text-muted-foreground">
                {draft.returnReason ?? "No reason was recorded."}
              </p>
              <p className="text-muted-foreground">Change the draft and submit it again.</p>
            </CardContent>
          </Card>
        ) : null}
        {draft.status === "submitted" ? (
          <Card>
            <CardContent className="space-y-1 pt-6 text-sm">
              <p className="font-medium">Waiting for review.</p>
              <p className="text-muted-foreground">
                Submitted by {draft.submittedByName ?? "someone"}
                {draft.submittedAt ? ` on ${formatDateTime(draft.submittedAt)}` : ""}. It cannot be
                changed while it waits. The reviewer is someone other than the person who submitted
                it.
              </p>
            </CardContent>
          </Card>
        ) : null}
        {draft.status === "approved" ? (
          <Card>
            <CardContent className="space-y-1 pt-6 text-sm">
              <p className="font-medium">Approved.</p>
              <p className="text-muted-foreground">
                Reviewed{draft.decidedAt ? ` on ${formatDateTime(draft.decidedAt)}` : ""}. This is a
                reviewed request, not an order: a person places the order on the storefront. No
                order has been placed from this page.
              </p>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>Lines</CardTitle>
            <CardDescription>
              {draft.lines.length} line{draft.lines.length === 1 ? "" : "s"}, {units} unit
              {units === 1 ? "" : "s"}. &ldquo;On the shelf&rdquo; is an optional count a person
              typed after looking; it changes no quantity.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {draft.lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">This draft has no lines.</p>
            ) : (
              <ul className="divide-y" data-testid="draft-lines">
                {draft.lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium">{line.productName}</p>
                      <p className="break-words text-xs text-muted-foreground">
                        SKU {line.sku}
                        {line.packDescription ? ` · ${line.packDescription}` : ""}
                      </p>
                      <p className="text-xs text-muted-foreground">
                        {formatCurrency(line.unitPrice)} each ·{" "}
                        <span data-testid="price-source">{priceSourceLabel(line.priceSource)}</span>
                      </p>
                      {!line.available ? (
                        <Badge variant="destructive" className="mt-1">
                          No longer in the catalogue
                        </Badge>
                      ) : null}
                    </div>
                    {draft.canEdit ? (
                      <DraftLineForm
                        lineId={line.id}
                        sku={line.sku}
                        requestedQty={line.requestedQty}
                        cabinetCount={line.cabinetCountEntered}
                      />
                    ) : (
                      <div className="text-sm tabular-nums">
                        <p>
                          Quantity {line.requestedQty} · {formatCurrency(line.lineTotal)}
                        </p>
                        <p className="text-xs text-muted-foreground">
                          {line.cabinetCountEntered == null
                            ? "Shelf not counted"
                            : `On the shelf, as entered: ${line.cabinetCountEntered}`}
                        </p>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
            )}
            <div className="flex flex-wrap items-baseline justify-between gap-2 border-t pt-3 text-sm">
              <span className="text-muted-foreground">
                Estimate at list prices, before tax and shipping. Not a quoted or agreed price.
              </span>
              <span className="text-base font-semibold tabular-nums" data-testid="draft-total">
                {formatCurrency(draft.total)}
              </span>
            </div>
          </CardContent>
        </Card>

        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Notes</CardTitle>
            </CardHeader>
            <CardContent>
              {draft.canEdit ? (
                <DraftNotesForm
                  draftId={draft.id}
                  notes={draft.notes}
                  label={NOTES_EXCLUSION_LABEL}
                  maxLength={MAX_NOTES_CHARS}
                />
              ) : (
                <p className="whitespace-pre-wrap break-words text-sm">
                  {draft.notes ?? <span className="text-muted-foreground">No notes.</span>}
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader>
              <CardTitle>
                {draft.canReview
                  ? "Review"
                  : draft.status === "submitted"
                    ? "Submission"
                    : "Submit"}
              </CardTitle>
              <CardDescription>
                Prepared by {draft.createdByName ?? "someone"}. Staff check products, quantities,
                site and prices before approving.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 text-sm">
              {draft.problems.length > 0 ? (
                <ul
                  className="list-disc space-y-1 pl-5 text-destructive"
                  data-testid="draft-problems"
                >
                  {draft.problems.map((problem) => (
                    <li key={problem}>{problem}</li>
                  ))}
                </ul>
              ) : null}
              {draft.canEdit ? (
                <>
                  {!draft.canSubmit ? (
                    <p className="text-muted-foreground">
                      The clinic&apos;s account admin submits a draft. You can prepare it and ask
                      them to submit.
                    </p>
                  ) : null}
                  <SubmitDraftForm
                    draftId={draft.id}
                    canSubmit={draft.canSubmit}
                    blocked={draft.problems.length > 0}
                  />
                </>
              ) : null}
              {draft.canReview && draft.approvalId ? (
                <ReviewDraftForm
                  draftId={draft.id}
                  approvalId={draft.approvalId}
                  label={TYPED_TEXT_EXCLUSION_LABEL}
                />
              ) : null}
              {draft.canWithdraw && draft.approvalId ? (
                <WithdrawDraftForm draftId={draft.id} approvalId={draft.approvalId} />
              ) : null}
              {draft.status === "submitted" && !draft.canReview && !draft.canWithdraw ? (
                <p className="text-muted-foreground">
                  Nothing for you to do here until it is reviewed.
                </p>
              ) : null}
              {draft.status === "cancelled" ? (
                <p className="text-muted-foreground">This draft was cancelled.</p>
              ) : null}
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}
