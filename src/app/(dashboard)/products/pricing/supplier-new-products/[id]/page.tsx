import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { getCreateApproval } from "@/server/services/pricing/supplier-product-create/approval";
import {
  flagsBlockingSupplierProductCreate,
  getSupplierProductCategoryPlan,
  getSupplierProductCreateSummary,
  listSupplierProductCreateLogs,
  listSupplierProductCreateProblems,
  supplierMarkerToWrite,
} from "@/server/services/pricing/supplier-product-create/create-read";
import {
  CREATE_BATCH_SIZES,
  CREATE_NOTE_LABELS,
  storeMessage,
} from "@/server/services/pricing/supplier-product-create/rules";
import { getSupplierPriceUpdate } from "@/server/services/pricing/supplier-price-update/service";
import {
  FILING_BATCH_SIZES,
  FILING_NOTE_LABELS,
  getSupplierProductFilingSummary,
  listSupplierProductFilingProblems,
} from "@/server/services/pricing/supplier-product-filing/file-read";

import { CreateBatchForm, FileBatchForm, RequestCreateApprovalForm } from "../forms";

export const metadata = { title: "Create new products" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

const REVIEW_BASE = "/products/pricing/supplier-updates";

const note = (value: string | null): string => (value ? (CREATE_NOTE_LABELS[value] ?? value) : "");

const STATUS_LABELS: Record<string, string> = {
  queued: "Not settled",
  sent: "Created",
  skipped: "Skipped",
  refused: "Refused",
  failed: "Failed",
  rolled_back: "Put back",
};

export default async function SupplierProductCreatePage({
  params,
}: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const { id } = await params;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) notFound();
  const update = detail.update;
  const summary = await getSupplierProductCreateSummary(id);
  const categoryPlan = await getSupplierProductCategoryPlan({
    id: update.id,
    storeId: update.storeId,
  });
  const flagsOff = await flagsBlockingSupplierProductCreate();
  const filing = await getSupplierProductFilingSummary(id);
  const filingProblems = await listSupplierProductFilingProblems(id);
  const approval = await getCreateApproval(id);
  const createApproved = approval?.status === "approved";
  const problems = await listSupplierProductCreateProblems(id);
  const logs = await listSupplierProductCreateLogs(id);

  const canWrite = userHasPermission(user, PERMISSIONS.PRICING_WRITEBACK_BIGCOMMERCE);
  const approved = update.status === "approved";
  // The marker is one read of the store's catalogue: only when it can matter.
  const marker = approved && summary.total > 0 ? await supplierMarkerToWrite(update) : null;
  const unavailable = flagsOff.length > 0 || !canWrite;
  const createBlocked =
    !approved || unavailable || !createApproved || summary.waiting === 0 || marker == null;
  // Filing needs what creating needs, but not that anything is left to create.
  const filingBlocked = !approved || unavailable || !createApproved;

  const tiles: { label: string; value: number }[] = [
    { label: "Marked to add", value: summary.total },
    { label: "Waiting", value: summary.waiting },
    { label: "Created", value: summary.counts.sent },
    { label: "Refused", value: summary.counts.refused },
    { label: "Failed", value: summary.counts.failed },
  ];

  return (
    <div className="space-y-6">
      <PageHeader
        title={`Create new products on ${update.store.name}`}
        description="This page creates the supplier's new products in the store as hidden drafts, a batch at a time. A draft cannot be seen or bought by shoppers. It carries the supplier's own description and no image, category or weight yet: Product Studio lists each one under New from a supplier's sheet, to be given images and a full description before a person shows it."
        breadcrumb={
          <Link
            href={`${REVIEW_BASE}/${id}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> Back to the reviewed update
          </Link>
        }
        actions={<Badge variant={approved ? "success" : "outline"}>{update.status}</Badge>}
      />

      {!approved ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            This update is {update.status}. Products can be created only for an approved update.
          </CardContent>
        </Card>
      ) : null}
      {flagsOff.length > 0 ? (
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <p className="font-medium">Creating products in a store is switched off.</p>
            <p className="text-muted-foreground">
              Off: {flagsOff.join(", ")}. These switches are the owner&apos;s, under Admin, Feature
              Flags. Nothing on this page can create a product while any of them is off. The
              switches for sending prices and for hiding listings are different ones and create
              nothing.
            </p>
          </CardContent>
        </Card>
      ) : null}
      {!canWrite ? (
        <Card>
          <CardContent className="pt-6 text-sm">
            You can see this page, but creating products needs the permission to write to
            BigCommerce. Approving an update does not grant it.
          </CardContent>
        </Card>
      ) : null}

      {approved ? (
        <Card>
          <CardHeader>
            <CardTitle>Approval to create</CardTitle>
            <CardDescription>
              Approving the update recorded a review of its lines. Creating products needs an
              approval of its own, decided on the Approvals page; the approvals to send prices and
              to hide listings do not cover it. It can be asked for only while creating is switched
              on.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            {approval == null || approval.status === "withdrawn" ? (
              <p>Approval to create this update&apos;s new products has not been asked for.</p>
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
                {detail.byKind.new_product.needs_review > 0 ? (
                  <p className="rounded-md border border-warning/40 bg-warning/10 p-2">
                    {detail.byKind.new_product.needs_review.toLocaleString("en-CA")} new product
                    {detail.byKind.new_product.needs_review === 1 ? " is" : "s are"} still to decide
                    on this update. Asking for approval covers only those already marked, and once
                    it is approved the rest can no longer be decided here.{" "}
                    <Link
                      href={`/products/pricing/supplier-updates/${id}?kind=new_product`}
                      className="underline"
                    >
                      Decide them on the New products tab
                    </Link>{" "}
                    first.
                  </p>
                ) : null}
                <RequestCreateApprovalForm
                  updateId={id}
                  disabled={!canWrite || flagsOff.length > 0 || summary.total === 0}
                />
              </>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {categoryPlan.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Where each product is filed</CardTitle>
            <CardDescription>
              For the products still to be created: the supplier&apos;s category on each line, and
              the {update.store.name} category the product would be created under. A category with
              no match in the store goes to &quot;Unassigned&quot;, to be filed properly in Product
              Studio.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[32rem] text-sm">
                <thead>
                  <tr className="border-b text-left text-xs text-muted-foreground">
                    <th className="py-2 pr-3 font-medium">Supplier&apos;s category</th>
                    <th className="py-2 pr-3 text-right font-medium">Products</th>
                    <th className="py-2 pr-3 font-medium">Store category</th>
                    <th className="py-2 font-medium">Match</th>
                  </tr>
                </thead>
                <tbody>
                  {categoryPlan.map((row) => (
                    <tr key={row.supplierCategory ?? ""} className="border-b last:border-0">
                      <td className="py-2 pr-3">{row.supplierCategory ?? "None on the sheet"}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {row.products.toLocaleString("en-CA")}
                      </td>
                      <td className="py-2 pr-3">{row.choice?.name ?? "None sent"}</td>
                      <td className="py-2 text-muted-foreground">
                        {row.choice == null
                          ? "The store has no \u201cUnassigned\u201d category"
                          : row.choice.how === "exact"
                            ? "Same name"
                            : row.choice.how === "close"
                              ? "Closest name"
                              : "No match"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </CardContent>
        </Card>
      ) : null}

      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-5">
        {tiles.map((tile) => (
          <div key={tile.label} className="rounded-lg border bg-card p-3">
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
            <CardTitle>What each product is created with</CardTitle>
            <CardDescription>
              The same for every line. Everything else on the supplier&apos;s line stays on the
              reviewed update, under the line.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-sm">
              <dt className="text-muted-foreground">Name and SKU</dt>
              <dd>As on the supplier&apos;s sheet. A name over 250 characters is refused.</dd>
              <dt className="text-muted-foreground">Regular price</dt>
              <dd>The price the reviewed update proposed.</dd>
              <dt className="text-muted-foreground">Cost</dt>
              <dd>The supplier&apos;s cost with the heavy-item fee added, where given.</dd>
              <dt className="text-muted-foreground">Barcode</dt>
              <dd>The sheet&apos;s, where it fits the store&apos;s field.</dd>
              <dt className="text-muted-foreground">Supplier marker</dt>
              <dd>
                {marker ? (
                  <span className="font-mono text-xs">{marker}</span>
                ) : approved && summary.total > 0 ? (
                  "None on this update: nothing can be created."
                ) : (
                  "Shown once the update is approved."
                )}
              </dd>
              <dt className="text-muted-foreground">Shown to shoppers</dt>
              <dd>No. Hidden, and not purchasable.</dd>
              <dt className="text-muted-foreground">Category</dt>
              <dd>
                The store category that best matches the supplier&apos;s, or &quot;Unassigned&quot;.
              </dd>
              <dt className="text-muted-foreground">Left empty</dt>
              <dd>
                Images, brand and weight (set to 0). Set the weight before a product is shown, or
                shipping by weight will be wrong for it.
              </dd>
            </dl>
          </CardContent>
        </Card>
        <Card>
          <CardHeader>
            <CardTitle>Create a batch</CardTitle>
            <CardDescription>
              For each line the store is asked first whether it already has the SKU. If it does,
              nothing is created and that listing is left exactly as it is. A product the store
              rejects is left for a person, with what the store said.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <CreateBatchForm
              updateId={id}
              sizes={CREATE_BATCH_SIZES}
              storeName={update.store.name}
              disabled={createBlocked}
            />
          </CardContent>
        </Card>
      </div>

      {filing.waiting > 0 || filingProblems.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>File created products under a category</CardTitle>
            <CardDescription>
              Products this update created before a category was sent with them have none in the
              store. This gives each the category it would be created with today: the best match for
              the supplier&apos;s, or &quot;Unassigned&quot;. Each product is read from the store
              first and left alone if it already has a category, or is no longer the hidden draft
              that was created. Only the category is changed.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            <dl className="grid grid-cols-2 gap-3 text-sm sm:grid-cols-5">
              {[
                ["Created", filing.created],
                ["To file", filing.waiting],
                ["Filed", filing.filed],
                ["Already in a category", filing.alreadyFiled],
                ["Left alone", filing.skipped],
              ].map(([label, value]) => (
                <div key={String(label)} className="rounded-lg border bg-card p-3">
                  <dt className="text-xs text-muted-foreground">{label}</dt>
                  <dd className="text-xl font-semibold tabular-nums">
                    {Number(value).toLocaleString("en-CA")}
                  </dd>
                </div>
              ))}
            </dl>
            {filing.waiting > 0 ? (
              <FileBatchForm
                updateId={id}
                sizes={FILING_BATCH_SIZES}
                storeName={update.store.name}
                disabled={filingBlocked}
              />
            ) : null}
            {filingProblems.length > 0 ? (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[32rem] text-sm">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-1 pr-4">SKU</th>
                      <th className="py-1 pr-4">Product</th>
                      <th className="py-1 pr-4">Store id</th>
                      <th className="py-1">Why it was not filed</th>
                    </tr>
                  </thead>
                  <tbody>
                    {filingProblems.map((row) => (
                      <tr key={row.id} className="border-t align-top">
                        <td className="py-1 pr-4 font-mono text-xs">{row.sku}</td>
                        <td className="py-1 pr-4">{row.name}</td>
                        <td className="py-1 pr-4 tabular-nums">{row.bigcommerceProductId}</td>
                        <td className="py-1">
                          {FILING_NOTE_LABELS[row.categoryNote ?? ""] ??
                            (row.categoryState === "queued"
                              ? "A request is out; read again on the next press"
                              : "To be tried again")}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      {problems.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle>Lines left for a person</CardTitle>
            <CardDescription>The first fifty, by SKU.</CardDescription>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <table className="w-full text-sm">
              <thead className="text-left text-xs text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4">SKU</th>
                  <th className="py-1 pr-4">Product</th>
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
            The last twenty-five, newest first, with the store&apos;s id for each product created
            and what the store said when it refused one.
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
                  <th className="py-1 pr-4">Product</th>
                  <th className="py-1 pr-4">Result</th>
                  <th className="py-1 pr-4">Store id</th>
                  <th className="py-1">Note</th>
                </tr>
              </thead>
              <tbody>
                {logs.map((log) => {
                  const said = log.status !== "sent" ? storeMessage(log.responseBody) : "";
                  return (
                    <tr key={log.id} className="border-t align-top">
                      <td className="whitespace-nowrap py-1 pr-4 text-xs">
                        {log.createdAt.toISOString().slice(0, 16).replace("T", " ")}
                      </td>
                      <td className="py-1 pr-4 font-mono text-xs">{log.sku}</td>
                      <td className="py-1 pr-4">{log.name}</td>
                      <td className="py-1 pr-4">{STATUS_LABELS[log.status] ?? log.status}</td>
                      <td className="py-1 pr-4 font-mono text-xs">
                        {log.bigcommerceProductId ?? "—"}
                      </td>
                      <td className="py-1">
                        {note(log.reason)}
                        {said ? (
                          <span className="block text-xs text-muted-foreground">
                            The store said: {said}
                          </span>
                        ) : null}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
