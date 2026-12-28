import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { getSendApproval } from "@/server/services/pricing/supplier-price-send/approval";
import { runIsLive } from "@/server/services/pricing/supplier-price-send/run-state";
import {
  BATCH_SIZES,
  SEND_REASON_LABELS,
} from "@/server/services/pricing/supplier-price-send/rules";
import {
  flagsBlockingSupplierPriceSend,
  getSupplierPriceSendSummary,
  listSupplierPriceSendLogs,
  listSupplierPriceSendProblems,
  listSupplierPriceSendRuns,
} from "@/server/services/pricing/supplier-price-send/send-read";
import { getSupplierPriceUpdate } from "@/server/services/pricing/supplier-price-update/service";

import {
  RequestApprovalForm,
  RollbackBatchForm,
  RunRefresher,
  SendBatchForm,
  StartRunForm,
  StopRunForm,
} from "../forms";

export const metadata = { title: "Send prices to the store" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

const REVIEW_BASE = "/products/pricing/supplier-updates";

const money = (value: unknown): string => (value == null ? "—" : `$${Number(value).toFixed(2)}`);

const NOTE_LABELS: Record<string, string> = {
  ...SEND_REASON_LABELS,
  no_store_listing: "The listing has no usable link to the store on record",
  listing_not_found_in_store: "The store no longer has this listing",
  read_failed: "The store could not be read",
  write_failed: "The store would not take the price",
  store_error: "The store had an error, so it is not known whether the price was taken",
  did_not_land: "An earlier attempt was found not to have reached the store",
  store_rejected_price:
    "The store rejected this price for this listing; it is tried again after the other lines",
  retry_after_store_rejection:
    "Putting this price back did not go through; it is tried again after the others",
  confirmed_on_rollback: "Found in the store when it was put back",
  no_answer_from_store: "The store did not answer, so it is not known whether the price was taken",
  confirmed_on_retry: "An earlier attempt was found to have landed",
  store_did_not_confirm_price: "The store did not confirm the price",
  not_confirmed: "An earlier attempt was never confirmed",
  already_at_price: "The store already showed this price",
};

const note = (value: string | null): string => (value ? (NOTE_LABELS[value] ?? value) : "");

export default async function SupplierPriceSendPage({ params }: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const { id } = await params;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) notFound();
  const update = detail.update;
  const summary = await getSupplierPriceSendSummary(id);
  if (!summary) notFound();
  const flagsOff = await flagsBlockingSupplierPriceSend();
  const sendApproval = await getSendApproval(id);
  const sendApproved = sendApproval?.status === "approved";
  const problems = await listSupplierPriceSendProblems(id);
  const logs = await listSupplierPriceSendLogs(id);
  const runs = await listSupplierPriceSendRuns(id);
  const liveRun = runs.find((run) => runIsLive(run)) ?? null;

  const canSend = userHasPermission(user, PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const approved = update.status === "approved";
  const unavailable = flagsOff.length > 0 || !canSend || summary.batchRunning || liveRun != null;
  const sendBlocked = !approved || unavailable || !sendApproved;
  // Prices already sent can be put back after the update is cancelled.
  const rollbackBlocked =
    !(approved || (update.status === "cancelled" && update.approvedAt != null)) || unavailable;

  const tiles: { label: string; value: number }[] = [
    { label: "Approved price lines", value: summary.total },
    { label: "Waiting to be sent", value: summary.waiting },
    { label: "Sent", value: summary.counts.sent },
    { label: "Skipped", value: summary.counts.skipped },
    { label: "Refused", value: summary.counts.refused },
    { label: "Failed", value: summary.counts.failed },
    { label: "Put back", value: summary.counts.rolled_back },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Send prices to ${update.store.name}`}
        description="This page changes live regular prices in the store, a batch at a time. Only the regular price of a listing the store already has is written: nothing else on a listing is touched."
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
            This update is {update.status}. Only an approved update can be sent to a store.
            {update.status === "cancelled" && summary.canRollBack > 0
              ? " Prices it already sent can still be put back below."
              : ""}
          </CardContent>
        </Card>
      ) : null}
      {flagsOff.length > 0 ? (
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <p className="font-medium">Sending prices to a store is switched off.</p>
            <p className="text-muted-foreground">
              Off: {flagsOff.join(", ")}. These switches are the owner&apos;s, under Admin, Feature
              Flags. Nothing on this page can change a price while any of them is off.
            </p>
          </CardContent>
        </Card>
      ) : null}
      {!canSend ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            You can see this page, but sending prices needs the permission to write prices to
            BigCommerce. Approving an update does not grant it.
          </CardContent>
        </Card>
      ) : null}
      {summary.batchRunning ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            A batch for this update is running. Reload this page in a minute to see its result.
          </CardContent>
        </Card>
      ) : null}

      {approved ? (
        <Card>
          <CardHeader>
            <CardTitle>Approval to send</CardTitle>
            <CardDescription>
              Approving the update recorded a review of its lines. Changing live prices needs an
              approval of its own, decided on the Approvals page. Putting prices back does not. It
              can be asked for only while sending is switched on, and once given it cannot be taken
              back: to stop a send for good, cancel the update.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {sendApproval == null || sendApproval.status === "withdrawn" ? (
              <p>Approval to send this update has not been asked for.</p>
            ) : sendApproval.status === "pending" ? (
              <p>
                Asked for by{" "}
                {sendApproval.requestedBy?.name ?? sendApproval.requestedBy?.email ?? "someone"} and
                waiting for a decision.{" "}
                <Link href={`/approvals/${sendApproval.id}`} className="underline">
                  Open the approval
                </Link>
                .
              </p>
            ) : sendApproval.status === "approved" ? (
              <p>
                Approved by{" "}
                {sendApproval.approver?.name ?? sendApproval.approver?.email ?? "someone"}
                {sendApproval.decidedAt
                  ? ` on ${sendApproval.decidedAt.toISOString().slice(0, 10)}`
                  : ""}
                .{" "}
                <Link href={`/approvals/${sendApproval.id}`} className="underline">
                  Open the approval
                </Link>
                .
              </p>
            ) : (
              <p>
                The last request was {sendApproval.status}
                {sendApproval.decisionNotes ? `: ${sendApproval.decisionNotes}` : ""}. Approval can
                be asked for again.
              </p>
            )}
            {sendApproval == null ||
            sendApproval.status === "rejected" ||
            sendApproval.status === "withdrawn" ? (
              <RequestApprovalForm updateId={id} disabled={!canSend || flagsOff.length > 0} />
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
            <CardTitle>Send</CardTitle>
            <CardDescription>
              Each line is read from the store first. A line is written only when the store&apos;s
              listing has the SKU that was reviewed and still shows the price that was reviewed. A
              listing that is on sale is skipped. The batch stops at the first answer from the store
              it does not expect. Start with a small batch and check those listings in the store
              before sending more.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SendBatchForm
              updateId={id}
              sizes={BATCH_SIZES}
              storeName={update.store.name}
              disabled={sendBlocked || summary.waiting === 0}
            />
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Put prices back</CardTitle>
            <CardDescription>
              {summary.canRollBack.toLocaleString("en-CA")} attempt
              {summary.canRollBack === 1 ? " holds" : "s hold"} the price the store had before,
              counting those whose answer from the store was unclear. A price is put back only where
              the store still shows the price that was sent; if someone has changed it since, it is
              left alone and listed below. A line the store already showed at the new price when it
              was read was not written by this update and has nothing to put back.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <RollbackBatchForm
              updateId={id}
              sizes={BATCH_SIZES}
              storeName={update.store.name}
              disabled={rollbackBlocked || summary.canRollBack === 0}
            />
          </CardContent>
        </Card>
      </div>

      <RunRefresher active={liveRun != null} />
      <Card>
        <CardHeader>
          <CardTitle>Run in the background</CardTitle>
          <CardDescription>
            A run works through the update a batch at a time on the server, so this page need not
            stay open. It makes the same checks on every listing as a batch pressed here, keeps to
            the store&apos;s request limits, and stops by itself at the first thing that needs a
            person. It is started by a person and never by a schedule. Do it only after a small
            batch has been sent by hand and checked in the store.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {liveRun ? (
            <div className="space-y-3 text-sm">
              <p>
                A run {liveRun.kind === "send" ? "sending prices" : "putting prices back"} is going,
                started by {liveRun.startedBy?.name ?? liveRun.startedBy?.email ?? "someone"}. So
                far: {liveRun.written.toLocaleString("en-CA")} written,{" "}
                {liveRun.alreadyThere.toLocaleString("en-CA")} already there,{" "}
                {liveRun.skipped.toLocaleString("en-CA")} skipped,{" "}
                {liveRun.refused.toLocaleString("en-CA")} refused,{" "}
                {liveRun.failed.toLocaleString("en-CA")} failed, in{" "}
                {liveRun.batches.toLocaleString("en-CA")} batches.
                {liveRun.stopRequestedAt ? " It has been asked to stop." : ""}
              </p>
              {canSend && !liveRun.stopRequestedAt ? (
                <StopRunForm updateId={id} runId={liveRun.id} />
              ) : null}
            </div>
          ) : (
            <div className="grid gap-6 lg:grid-cols-2">
              <StartRunForm
                updateId={id}
                kind="send"
                storeName={update.store.name}
                disabled={sendBlocked || summary.waiting === 0}
              />
              <StartRunForm
                updateId={id}
                kind="rollback"
                storeName={update.store.name}
                disabled={rollbackBlocked || summary.canRollBack === 0}
              />
            </div>
          )}
          {runs.filter((run) => run.id !== liveRun?.id).length > 0 ? (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">Earlier run</th>
                    <th className="py-2 pr-4">Ended</th>
                    <th className="py-2 pr-4">Written</th>
                    <th className="py-2 pr-4">Skipped</th>
                    <th className="py-2 pr-4">Refused</th>
                    <th className="py-2 pr-4">Failed</th>
                    <th className="py-2">Why it ended</th>
                  </tr>
                </thead>
                <tbody>
                  {runs
                    .filter((run) => run.id !== liveRun?.id)
                    .map((run) => (
                      <tr key={run.id} className="border-t align-top">
                        <td className="py-2 pr-4">
                          {run.kind === "send" ? "Send" : "Put back"},{" "}
                          {run.startedAt.toISOString().slice(0, 16).replace("T", " ")} UTC
                        </td>
                        <td className="py-2 pr-4">
                          {run.status === "completed"
                            ? "Finished"
                            : run.status === "stopped"
                              ? "Stopped"
                              : "Not heard from again"}
                        </td>
                        <td className="py-2 pr-4 tabular-nums">
                          {run.written.toLocaleString("en-CA")}
                        </td>
                        <td className="py-2 pr-4 tabular-nums">
                          {run.skipped.toLocaleString("en-CA")}
                        </td>
                        <td className="py-2 pr-4 tabular-nums">
                          {run.refused.toLocaleString("en-CA")}
                        </td>
                        <td className="py-2 pr-4 tabular-nums">
                          {run.failed.toLocaleString("en-CA")}
                        </td>
                        <td className="py-2">{run.message ?? ""}</td>
                      </tr>
                    ))}
                </tbody>
              </table>
            </div>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Lines left for a person</CardTitle>
          <CardDescription>
            Skipped, refused and failed lines, up to 200. A failed line is tried again by a later
            batch; skipped and refused lines are not. A line the store could not be read for keeps
            its place at the front until it can be.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {problems.length === 0 ? (
            <p className="text-sm text-muted-foreground">None.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">SKU</th>
                    <th className="py-2 pr-4">Listing</th>
                    <th className="py-2 pr-4">Reviewed price</th>
                    <th className="py-2 pr-4">Proposed</th>
                    <th className="py-2 pr-4">Outcome</th>
                    <th className="py-2">Why</th>
                  </tr>
                </thead>
                <tbody>
                  {problems.map((line) => (
                    <tr key={line.id} className="border-t align-top">
                      <td className="py-2 pr-4 font-mono text-xs">{line.sku}</td>
                      <td className="py-2 pr-4">
                        {line.productId ? (
                          <Link href={`/products/${line.productId}`} className="hover:underline">
                            {line.productName ?? "Unnamed listing"}
                          </Link>
                        ) : (
                          (line.productName ?? "—")
                        )}
                      </td>
                      <td className="py-2 pr-4 tabular-nums">{money(line.currentRegularPrice)}</td>
                      <td className="py-2 pr-4 tabular-nums">{money(line.proposedPrice)}</td>
                      <td className="py-2 pr-4">{line.sendStatus}</td>
                      <td className="py-2">{note(line.sendNote)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle>Latest attempts</CardTitle>
          <CardDescription>
            The fifty most recent attempts to write a price, whatever their outcome. An attempt
            marked failed for want of a clear answer may still have reached the store: the next
            batch reads that listing before anything else and corrects the record, and such a price
            can be put back in the meantime.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {logs.length === 0 ? (
            <p className="text-sm text-muted-foreground">Nothing has been sent.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-4">SKU</th>
                    <th className="py-2 pr-4">Price before</th>
                    <th className="py-2 pr-4">Price sent</th>
                    <th className="py-2 pr-4">Outcome</th>
                    <th className="py-2">Note</th>
                  </tr>
                </thead>
                <tbody>
                  {logs.map((log) => (
                    <tr key={log.id} className="border-t align-top">
                      <td className="py-2 pr-4 font-mono text-xs">{log.sku}</td>
                      <td className="py-2 pr-4 tabular-nums">{money(log.oldPrice)}</td>
                      <td className="py-2 pr-4 tabular-nums">{money(log.newPrice)}</td>
                      <td className="py-2 pr-4">{log.status.replace("_", " ")}</td>
                      <td className="py-2">
                        {note(
                          log.status === "rolled_back" ? null : (log.rollbackNote ?? log.reason),
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
