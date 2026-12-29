import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { getArchiveApproval } from "@/server/services/pricing/supplier-listing-archive/approval";
import {
  flagsBlockingSupplierListingArchive,
  getSupplierListingArchiveSummary,
  listSupplierListingArchiveLogs,
  listSupplierListingArchiveProblems,
} from "@/server/services/pricing/supplier-listing-archive/archive-read";
import {
  ARCHIVE_BATCH_SIZES,
  ARCHIVE_NOTE_LABELS,
} from "@/server/services/pricing/supplier-listing-archive/rules";
import { getSupplierPriceUpdate } from "@/server/services/pricing/supplier-price-update/service";

import { ArchiveBatchForm, RequestArchiveApprovalForm, RestoreBatchForm } from "../forms";

export const metadata = { title: "Hide off-list listings" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

const REVIEW_BASE = "/products/pricing/supplier-updates";

const note = (value: string | null): string => (value ? (ARCHIVE_NOTE_LABELS[value] ?? value) : "");

const STATUS_LABELS: Record<string, string> = {
  queued: "Not settled",
  sent: "Hidden",
  skipped: "Skipped",
  refused: "Refused",
  failed: "Failed",
  rolled_back: "Put back",
};

export default async function SupplierListingArchivePage({
  params,
}: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const { id } = await params;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) notFound();
  const update = detail.update;
  const summary = await getSupplierListingArchiveSummary(id);
  const flagsOff = await flagsBlockingSupplierListingArchive();
  const approval = await getArchiveApproval(id);
  const archiveApproved = approval?.status === "approved";
  const problems = await listSupplierListingArchiveProblems(id);
  const logs = await listSupplierListingArchiveLogs(id);

  const canWrite = userHasPermission(user, PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const approved = update.status === "approved";
  const unavailable = flagsOff.length > 0 || !canWrite;
  const archiveBlocked = !approved || unavailable || !archiveApproved || summary.waiting === 0;
  // Listings already hidden can be put back after the update is cancelled.
  const restoreBlocked =
    !(approved || (update.status === "cancelled" && update.approvedAt != null)) ||
    unavailable ||
    summary.canRestore === 0;

  const tiles: { label: string; value: number }[] = [
    { label: "Marked to archive", value: summary.total },
    { label: "Waiting", value: summary.waiting },
    { label: "Hidden", value: summary.counts.sent },
    { label: "Skipped", value: summary.counts.skipped },
    { label: "Refused", value: summary.counts.refused },
    { label: "Failed", value: summary.counts.failed },
    { label: "Put back", value: summary.counts.rolled_back },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Hide off-list listings on ${update.store.name}`}
        description="This page hides listings the supplier no longer lists and stops them being bought, a batch at a time. Nothing is deleted: the listing, its address, its orders and its content stay, and each can be put back as it was."
        breadcrumb={
          <Link
            href={`${REVIEW_BASE}/${id}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> Back to the reviewed update
          </Link>
        }
        actions={<Badge variant={approved ? "success" : "secondary"}>{update.status}</Badge>}
      />

      {!approved ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            This update is {update.status}. Listings can be hidden only for an approved update.
            {update.status === "cancelled" && summary.canRestore > 0
              ? " Listings it already hid can still be put back below."
              : ""}
          </CardContent>
        </Card>
      ) : null}
      {flagsOff.length > 0 ? (
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <p className="font-medium">Hiding listings in a store is switched off.</p>
            <p className="text-muted-foreground">
              Off: {flagsOff.join(", ")}. These switches are the owner&apos;s, under Admin, Feature
              Flags. Nothing on this page can change a listing while any of them is off. The switch
              for sending prices is a different one and hides nothing.
            </p>
          </CardContent>
        </Card>
      ) : null}
      {!canWrite ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            You can see this page, but hiding listings needs the permission to write to BigCommerce.
            Approving an update does not grant it.
          </CardContent>
        </Card>
      ) : null}

      {approved ? (
        <Card>
          <CardHeader>
            <CardTitle>Approval to hide</CardTitle>
            <CardDescription>
              Approving the update recorded a review of its lines, and the approval to send prices
              covers prices only. Hiding listings needs an approval of its own, decided on the
              Approvals page. Putting listings back does not. It can be asked for only while hiding
              is switched on.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {approval == null || approval.status === "withdrawn" ? (
              <p>Approval to hide this update&apos;s listings has not been asked for.</p>
            ) : approval.status === "pending" ? (
              <p>
                Asked for by{" "}
                {approval.requestedBy?.name ?? approval.requestedBy?.email ?? "someone"} and waiting
                for a decision.{" "}
                <Link href={`/approvals/${approval.id}`} className="underline">
                  Open the approval
                </Link>
                .
              </p>
            ) : approval.status === "approved" ? (
              <p>
                Approved by {approval.approver?.name ?? approval.approver?.email ?? "someone"}
                {approval.decidedAt
                  ? ` on ${approval.decidedAt.toISOString().slice(0, 10)}`
                  : ""}.{" "}
                <Link href={`/approvals/${approval.id}`} className="underline">
                  Open the approval
                </Link>
                .
              </p>
            ) : (
              <p>
                The last request was {approval.status}
                {approval.decisionNotes ? `: ${approval.decisionNotes}` : ""}. Approval can be asked
                for again.
              </p>
            )}
            {approval == null ||
            approval.status === "rejected" ||
            approval.status === "withdrawn" ? (
              <>
                {detail.byKind.not_on_list.needs_review > 0 ? (
                  <p className="rounded-md border border-warning/40 bg-warning/10 p-2">
                    {detail.byKind.not_on_list.needs_review.toLocaleString("en-CA")} listing
                    {detail.byKind.not_on_list.needs_review === 1 ? " is" : "s are"} still to decide
                    on this update. Asking for approval covers only those already marked, and once
                    it is approved the rest can no longer be decided here.{" "}
                    <Link
                      href={`/products/pricing/supplier-updates/${id}?kind=not_on_list`}
                      className="underline"
                    >
                      Decide them on the No longer on the list tab
                    </Link>{" "}
                    first.
                  </p>
                ) : null}
                <RequestArchiveApprovalForm
                  updateId={id}
                  disabled={!canWrite || flagsOff.length > 0 || summary.total === 0}
                />
              </>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-4 lg:grid-cols-7">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border p-3">
            <div className="text-xs text-muted-foreground">{tile.label}</div>
            <div className="text-xl font-semibold tabular-nums">
              {tile.value.toLocaleString("en-CA")}
            </div>
          </div>
        ))}
      </div>

      <div className="grid gap-6 lg:grid-cols-2">
        <Card>
          <CardHeader>
            <CardTitle>Hide a batch</CardTitle>
            <CardDescription>
              Each listing is read from the store first. One whose SKU is no longer the one
              reviewed, or that is one option of a product with several, is left for a person. One
              the store already shows as hidden and not purchasable is skipped and stays as it is.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <ArchiveBatchForm
              updateId={id}
              sizes={ARCHIVE_BATCH_SIZES}
              storeName={update.store.name}
              disabled={archiveBlocked}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Put a batch back</CardTitle>
            <CardDescription>
              {summary.canRestore.toLocaleString("en-CA")} hidden by this update can be put back as
              the store showed them before. A listing someone has changed in the store since it was
              hidden is left as it is.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RestoreBatchForm
              updateId={id}
              sizes={ARCHIVE_BATCH_SIZES}
              storeName={update.store.name}
              disabled={restoreBlocked}
            />
          </CardContent>
        </Card>
      </div>

      {problems.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Listings left for a person</CardTitle>
            <CardDescription>The first fifty, by SKU.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4">SKU</th>
                  <th className="py-1 pr-4">Listing</th>
                  <th className="py-1 pr-4">State</th>
                  <th className="py-1">Why</th>
                </tr>
              </thead>
              <tbody>
                {problems.map((line) => (
                  <tr key={line.id} className="border-t">
                    <td className="py-1 pr-4 font-mono text-xs">{line.sku}</td>
                    <td className="py-1 pr-4">{line.productName ?? "—"}</td>
                    <td className="py-1 pr-4">
                      {STATUS_LABELS[line.sendStatus ?? ""] ?? line.sendStatus}
                    </td>
                    <td className="py-1">{note(line.sendNote)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle>Latest attempts</CardTitle>
          <CardDescription>
            The last twenty-five, newest first, with how the store showed each listing before.
          </CardDescription>
        </CardHeader>
        <CardContent className="overflow-x-auto">
          {logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has been tried yet.</p>
          ) : (
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4">When</th>
                  <th className="py-1 pr-4">SKU</th>
                  <th className="py-1 pr-4">Result</th>
                  <th className="py-1 pr-4">Before</th>
                  <th className="py-1">Note</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => (
                  <tr key={log.id} className="border-t">
                    <td className="whitespace-nowrap py-1 pr-4 text-xs">
                      {log.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                    </td>
                    <td className="py-1 pr-4 font-mono text-xs">{log.sku}</td>
                    <td className="py-1 pr-4">
                      {log.restoredAt ? "Put back" : (STATUS_LABELS[log.status] ?? log.status)}
                    </td>
                    <td className="py-1 pr-4">
                      {log.oldIsVisible ? "Shown" : "Hidden"}, {log.oldAvailability}
                    </td>
                    <td className="py-1">{note(log.restoreNote ?? log.reason)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
