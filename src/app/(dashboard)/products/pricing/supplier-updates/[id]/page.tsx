import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  REASON_LABELS,
  ROUNDING_LABELS,
  type ItemStatus,
  type RoundingMode,
} from "@/server/services/pricing/supplier-price-update/cost-plus";
import {
  getSupplierPriceUpdate,
  ITEM_STATUSES,
  listSupplierPriceUpdateItems,
} from "@/server/services/pricing/supplier-price-update/service";

import { ApproveForm, CancelForm, DecisionForm } from "../forms";

export const metadata = { title: "Supplier price update" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ status?: string; reason?: string; page?: string }>;
};

const BASE = "/products/pricing/supplier-updates";

const STATUS_LABELS: Record<ItemStatus, string> = {
  ready: "Ready",
  needs_review: "Needs review",
  unchanged: "No change",
  blocked: "Blocked",
  excluded: "Left out",
};

const STATUS_VARIANT = {
  ready: "success",
  needs_review: "warning",
  unchanged: "secondary",
  blocked: "destructive",
  excluded: "outline",
} as const;

const UPDATE_VARIANT = { draft: "outline", approved: "success", cancelled: "secondary" } as const;

const money = (value: unknown): string => (value == null ? "—" : `$${Number(value).toFixed(2)}`);

const reasonLabel = (reason: string | null): string =>
  reason ? ((REASON_LABELS as Record<string, string>)[reason] ?? reason) : "";

const stamp = (date: Date): string => `${date.toISOString().slice(0, 16).replace("T", " ")} UTC`;

function percent(value: unknown): string {
  if (value == null) return "—";
  const number = Number(value);
  return `${number > 0 ? "+" : ""}${number.toFixed(1)}%`;
}

export default async function SupplierPriceUpdatePage({ params, searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const canReview = userHasPermission(user, PERMISSIONS.PRICING_REVIEW_RECOMMENDATIONS);
  const canApprove = userHasPermission(user, PERMISSIONS.PRICING_APPROVE_RECOMMENDATIONS);
  const canCancel = userHasPermission(user, PERMISSIONS.PRICING_CREATE_RUNS);
  const canExport = userHasPermission(user, PERMISSIONS.PRICING_EXPORT);

  const { id } = await params;
  const query = await searchParams;
  const detail = await getSupplierPriceUpdate(id);
  if (!detail) notFound();
  const { update, counts, reasons, total } = detail;

  const status = (ITEM_STATUSES as readonly string[]).includes(query.status ?? "")
    ? (query.status as ItemStatus)
    : null;
  const reason = query.reason?.trim() || null;
  const listing = await listSupplierPriceUpdateItems({
    updateId: update.id,
    status,
    reason,
    page: Number.parseInt(query.page ?? "1", 10),
  });

  const isDraft = update.status === "draft";
  const showDecisions = isDraft && canReview;
  const meta = (update.metadata ?? {}) as {
    headerLine?: number;
    columns?: { sku?: string; cost?: string; name?: string | null };
  };
  const href = (next: { status?: string | null; reason?: string | null; page?: number }) => {
    const search = new URLSearchParams();
    const nextStatus = next.status === undefined ? status : next.status;
    const nextReason = next.reason === undefined ? reason : next.reason;
    if (nextStatus) search.set("status", nextStatus);
    if (nextReason) search.set("reason", nextReason);
    if (next.page && next.page > 1) search.set("page", String(next.page));
    const text = search.toString();
    return `${BASE}/${update.id}${text ? `?${text}` : ""}`;
  };
  const tileClass =
    "rounded-lg border p-3 hover:bg-muted aria-[current=true]:border-primary aria-[current=true]:bg-muted";

  return (
    <div>
      <PageHeader
        title={`${update.store.name}: ${Number(update.multiplier).toFixed(3)} × cost`}
        description="Proposed regular prices from a supplier's cost sheet. Nothing on this page changes a price in the store: approving records your decision, and sending approved prices to the store is a separate, later step."
        breadcrumb={
          <Link href={BASE} className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Supplier price updates
          </Link>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={UPDATE_VARIANT[update.status]}>{update.status}</Badge>
            {canExport ? (
              <Button asChild variant="outline">
                <a href={`/api/exports/pricing/supplier-updates/${update.id}`}>
                  <Download /> Export CSV
                </a>
              </Button>
            ) : null}
          </div>
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>What was read</CardTitle>
            <CardDescription>
              Check the two columns are the right ones before trusting any price below.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <dl className="grid gap-x-6 gap-y-3 text-sm sm:grid-cols-2 lg:grid-cols-4">
              <div>
                <dt className="text-xs text-muted-foreground">Sheet</dt>
                <dd className="break-all">{update.fileName}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Supplier</dt>
                <dd>{update.supplier?.name ?? "Not recorded"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">SKU column</dt>
                <dd>{meta.columns?.sku || "—"}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Cost column</dt>
                <dd>
                  {meta.columns?.cost || "—"}
                  {meta.headerLine ? ` (headings on row ${meta.headerLine})` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Rounding</dt>
                <dd>{ROUNDING_LABELS[update.rounding as RoundingMode] ?? update.rounding}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Held for review above</dt>
                <dd>{Number(update.reviewThresholdPct).toFixed(0)}% change, either way</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Uploaded</dt>
                <dd>
                  {stamp(update.createdAt)}
                  {update.createdBy ? ` by ${update.createdBy.name ?? update.createdBy.email}` : ""}
                </dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Approved</dt>
                <dd>
                  {update.approvedAt
                    ? `${stamp(update.approvedAt)}${
                        update.approvedBy
                          ? ` by ${update.approvedBy.name ?? update.approvedBy.email}`
                          : ""
                      }`
                    : "Not yet"}
                </dd>
              </div>
            </dl>
          </CardContent>
        </Card>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Link
            href={href({ status: null, reason: null })}
            aria-current={status == null && reason == null ? "true" : undefined}
            className={tileClass}
          >
            <div className="text-xs text-muted-foreground">All lines</div>
            <div className="text-xl font-semibold tabular-nums">
              {total.toLocaleString("en-CA")}
            </div>
          </Link>
          {ITEM_STATUSES.map((value) => (
            <Link
              key={value}
              href={href({ status: value, reason: null })}
              aria-current={status === value && reason == null ? "true" : undefined}
              className={tileClass}
            >
              <div className="text-xs text-muted-foreground">{STATUS_LABELS[value]}</div>
              <div className="text-xl font-semibold tabular-nums">
                {counts[value].toLocaleString("en-CA")}
              </div>
            </Link>
          ))}
        </div>

        {reasons.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Lines that need attention</CardTitle>
              <CardDescription>
                Blocked lines cannot be priced from this sheet. Lines needing review are priced and
                wait for you to include them or leave them out.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {reasons.map((row) => (
                  <li
                    key={`${row.status}:${row.reason}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={STATUS_VARIANT[row.status]}>
                        {STATUS_LABELS[row.status]}
                      </Badge>
                      <Link
                        href={href({ status: row.status, reason: row.reason })}
                        className="hover:underline"
                      >
                        {reasonLabel(row.reason)}
                      </Link>
                      <span className="tabular-nums text-muted-foreground">
                        {row.count.toLocaleString("en-CA")}
                      </span>
                    </div>
                    {showDecisions && row.status === "needs_review" ? (
                      <div className="flex flex-wrap gap-2">
                        <DecisionForm
                          updateId={update.id}
                          decision="include"
                          reason={row.reason}
                          label={`Include all ${row.count.toLocaleString("en-CA")}`}
                        />
                        <DecisionForm
                          updateId={update.id}
                          decision="exclude"
                          reason={row.reason}
                          label="Leave all out"
                          variant="ghost"
                        />
                      </div>
                    ) : null}
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        ) : null}

        <Card>
          <CardHeader>
            <CardTitle>
              {status ? STATUS_LABELS[status] : "All lines"}
              {reason ? `: ${reasonLabel(reason)}` : ""}
            </CardTitle>
            <CardDescription>
              {listing.matching.toLocaleString("en-CA")} line
              {listing.matching === 1 ? "" : "s"}, in the sheet&apos;s order. Current prices are as
              of the last catalogue sync before the upload.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {listing.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No lines here.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[60rem] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Row</th>
                      <th className="py-2 pr-3 font-medium">SKU</th>
                      <th className="py-2 pr-3 font-medium">Product</th>
                      <th className="py-2 pr-3 text-right font-medium">Cost</th>
                      <th className="py-2 pr-3 text-right font-medium">Current</th>
                      <th className="py-2 pr-3 text-right font-medium">Sale</th>
                      <th className="py-2 pr-3 text-right font-medium">Proposed</th>
                      <th className="py-2 pr-3 text-right font-medium">Change</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                      {showDecisions ? <th className="py-2 font-medium">Decision</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {listing.items.map((item) => (
                      <tr key={item.id} className="border-b align-top last:border-0">
                        <td className="py-2 pr-3 tabular-nums text-muted-foreground">
                          {item.uploadRow}
                        </td>
                        <td className="py-2 pr-3 font-mono text-xs">{item.sku || "—"}</td>
                        <td className="max-w-[18rem] py-2 pr-3">
                          {item.productId ? (
                            <Link href={`/products/${item.productId}`} className="hover:underline">
                              {item.productName ?? "Unnamed listing"}
                            </Link>
                          ) : (
                            (item.productName ?? "—")
                          )}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {money(item.costPrice)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {money(item.currentRegularPrice)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {money(item.currentSalePrice)}
                        </td>
                        <td className="py-2 pr-3 text-right font-medium tabular-nums">
                          {money(item.proposedPrice)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {percent(item.changePct)}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant={STATUS_VARIANT[item.status]}>
                            {STATUS_LABELS[item.status]}
                          </Badge>
                          {item.reason ? (
                            <div className="mt-1 text-xs text-muted-foreground">
                              {reasonLabel(item.reason)}
                            </div>
                          ) : null}
                        </td>
                        {showDecisions ? (
                          <td className="py-2">
                            <div className="flex flex-wrap gap-2">
                              {item.status === "needs_review" ? (
                                <DecisionForm
                                  updateId={update.id}
                                  decision="include"
                                  itemId={item.id}
                                  label="Include"
                                />
                              ) : null}
                              {item.status === "ready" || item.status === "needs_review" ? (
                                <DecisionForm
                                  updateId={update.id}
                                  decision="exclude"
                                  itemId={item.id}
                                  label="Leave out"
                                  variant="ghost"
                                />
                              ) : null}
                              {item.status === "excluded" ? (
                                <DecisionForm
                                  updateId={update.id}
                                  decision="restore"
                                  itemId={item.id}
                                  label="Restore"
                                />
                              ) : null}
                            </div>
                          </td>
                        ) : null}
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
            {listing.pages > 1 ? (
              <nav
                aria-label="Pages"
                className="mt-4 flex items-center justify-between gap-3 text-sm"
              >
                {listing.page > 1 ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={href({ page: listing.page - 1 })}>Previous</Link>
                  </Button>
                ) : (
                  <span />
                )}
                <span className="text-muted-foreground">
                  Page {listing.page} of {listing.pages}
                </span>
                {listing.page < listing.pages ? (
                  <Button asChild variant="outline" size="sm">
                    <Link href={href({ page: listing.page + 1 })}>Next</Link>
                  </Button>
                ) : (
                  <span />
                )}
              </nav>
            ) : null}
          </CardContent>
        </Card>

        {update.status !== "cancelled" && (canApprove || canCancel) ? (
          <Card>
            <CardHeader>
              <CardTitle>{isDraft ? "Approve or cancel" : "Approved"}</CardTitle>
              <CardDescription>
                {isDraft
                  ? "Approval covers the lines that are ready when you press the button. Lines still waiting for review, blocked or left out are not part of it. Approving does not change a price in the store."
                  : "This update is approved and its lines are fixed. No price has been changed in the store by this approval. Cancel it if it should not go further."}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-start gap-4">
              {isDraft && canApprove ? (
                <ApproveForm updateId={update.id} readyCount={counts.ready} />
              ) : null}
              {canCancel ? <CancelForm updateId={update.id} /> : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
