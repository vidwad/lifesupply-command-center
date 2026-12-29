import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Download, ImageOff } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  ITEM_KINDS,
  REASON_LABELS,
  ROUNDING_LABELS,
  sheetDetailEntries,
  type ItemKind,
  type ItemStatus,
  type RoundingMode,
} from "@/server/services/pricing/supplier-price-update/cost-plus";
import {
  getSupplierPriceUpdate,
  ITEM_STATUSES,
  lateDecisionKindsOpen,
  listSupplierPriceUpdateItems,
} from "@/server/services/pricing/supplier-price-update/service";

import { BULK_FORM_ID } from "../bulk-form";
import { ApproveForm, BulkDecisionBar, CancelForm, DecisionForm } from "../forms";

export const metadata = { title: "Supplier price update" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ id: string }>;
  searchParams: Promise<{
    kind?: string;
    status?: string;
    reason?: string;
    images?: string;
    page?: string;
  }>;
};

const BASE = "/products/pricing/supplier-updates";

/**
 * The words for each kind of line. The statuses and decisions are the same
 * underneath; what including a line means is not, and the page must say it.
 */
const KIND_COPY: Record<
  ItemKind,
  {
    tab: string;
    intro: string;
    status: Record<ItemStatus, string>;
    include: string;
    exclude: string;
    restore: string;
  }
> = {
  price_update: {
    tab: "Price changes",
    intro:
      "Products on the sheet that this store lists. Only the regular price would change: nothing else on a listing is part of this.",
    status: {
      ready: "Ready",
      needs_review: "Needs review",
      unchanged: "No change",
      blocked: "Blocked",
      excluded: "Left out",
    },
    include: "Include",
    exclude: "Leave out",
    restore: "Restore",
  },
  new_product: {
    tab: "New products",
    intro:
      "Products on the supplier's list that this store does not have. Choose which to add; the price shown is what the markup would give.",
    status: {
      ready: "To add",
      needs_review: "To decide",
      unchanged: "No change",
      blocked: "Blocked",
      excluded: "Ignored",
    },
    include: "Add",
    exclude: "Ignore",
    restore: "Reconsider",
  },
  not_on_list: {
    tab: "No longer on the list",
    intro:
      "Listings marked as this supplier's that the sheet no longer has. Listings marked for another supplier, or not marked, are not shown. Archiving hides a listing; it is never deleted.",
    status: {
      ready: "To archive",
      needs_review: "To decide",
      unchanged: "No change",
      blocked: "Blocked",
      excluded: "Kept",
    },
    include: "Archive",
    exclude: "Keep",
    restore: "Reconsider",
  },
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

const count = (value: number): string => value.toLocaleString("en-CA");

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
  const { update, byKind, kindTotals, reasons, needsImages, ready } = detail;

  const kind = (ITEM_KINDS as readonly string[]).includes(query.kind ?? "")
    ? (query.kind as ItemKind)
    : "price_update";
  const status = (ITEM_STATUSES as readonly string[]).includes(query.status ?? "")
    ? (query.status as ItemStatus)
    : null;
  const reason = query.reason?.trim() || null;
  const imagesOnly = query.images === "1";
  const listing = await listSupplierPriceUpdateItems({
    updateId: update.id,
    kind,
    status,
    reason,
    needsImages: imagesOnly,
    page: Number.parseInt(query.page ?? "1", 10),
  });

  const copy = KIND_COPY[kind];
  const counts = byKind[kind];
  const kindReasons = reasons.filter((row) => row.kind === kind);
  const isDraft = update.status === "draft";
  // An approved update's price lines are fixed. Its new products and off-list
  // listings left "to decide" can still be decided, by a person who may also
  // approve, until approval to create or hide them has been asked for.
  const lateKinds =
    update.status === "approved" && canReview && canApprove
      ? await lateDecisionKindsOpen(update.id)
      : [];
  const late = lateKinds.includes(kind);
  const showDecisions = (isDraft && canReview) || late;
  const meta = (update.metadata ?? {}) as {
    headerLine?: number;
    columns?: { sku?: string; cost?: string; heavyFee?: string | null };
    storeListings?: number;
    listingsWithAnyMarker?: number;
    listingsMarkedForSupplier?: number;
  };
  // The marker comes from the product sync. Until a sync has read the
  // listings since the field was added, the "no longer on the list" check
  // has nothing to go on, and silence there would read as "nothing missing".
  const markersUnfilled =
    update.fullCatalogue &&
    meta.storeListings != null &&
    meta.storeListings > 0 &&
    (meta.listingsWithAnyMarker ?? 0) < meta.storeListings / 2;

  const href = (next: {
    kind?: ItemKind;
    status?: string | null;
    reason?: string | null;
    images?: boolean;
    page?: number;
  }) => {
    const search = new URLSearchParams();
    const nextKind = next.kind ?? kind;
    const sameKind = nextKind === kind;
    const nextStatus = next.status === undefined ? (sameKind ? status : null) : next.status;
    const nextReason = next.reason === undefined ? (sameKind ? reason : null) : next.reason;
    const nextImages = next.images === undefined ? sameKind && imagesOnly : next.images;
    if (nextKind !== "price_update") search.set("kind", nextKind);
    if (nextStatus) search.set("status", nextStatus);
    if (nextReason) search.set("reason", nextReason);
    if (nextImages) search.set("images", "1");
    if (next.page && next.page > 1) search.set("page", String(next.page));
    const text = search.toString();
    return `${BASE}/${update.id}${text ? `?${text}` : ""}`;
  };
  const tileClass =
    "rounded-lg border p-3 hover:bg-muted aria-[current=true]:border-primary aria-[current=true]:bg-muted";
  const isPrice = kind === "price_update";
  const isNew = kind === "new_product";
  const isMissing = kind === "not_on_list";
  const shownStatuses = ITEM_STATUSES.filter(
    (value) => isPrice || (value !== "unchanged" && (isNew || value !== "blocked")),
  );

  return (
    <div>
      <PageHeader
        title={`${update.store.name}: ${Number(update.multiplier).toFixed(3)} × cost`}
        description="A draft from a supplier's cost sheet. Nothing on this page changes anything in the store: approving records your decisions, and sending them to the store is a separate, later step."
        breadcrumb={
          <Link href={BASE} className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Supplier price updates
          </Link>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={UPDATE_VARIANT[update.status]}>{update.status}</Badge>
            {update.status === "approved" ||
            (update.status === "cancelled" && update.approvedAt != null) ? (
              <Button asChild variant="outline">
                <Link href={`/products/pricing/supplier-sends/${update.id}`}>
                  {update.status === "approved"
                    ? "Send prices to the store"
                    : "Prices sent to the store"}
                </Link>
              </Button>
            ) : null}
            {byKind.not_on_list.ready > 0 &&
            (update.status === "approved" ||
              (update.status === "cancelled" && update.approvedAt != null)) ? (
              <Button asChild variant="outline">
                <Link href={`/products/pricing/supplier-archives/${update.id}`}>
                  {update.status === "approved" ? "Hide off-list listings" : "Listings hidden"}
                </Link>
              </Button>
            ) : null}
            {byKind.new_product.ready > 0 &&
            (update.status === "approved" ||
              (update.status === "cancelled" && update.approvedAt != null)) ? (
              <Button asChild variant="outline">
                <Link href={`/products/pricing/supplier-new-products/${update.id}`}>
                  {update.status === "approved" ? "Create new products" : "Products created"}
                </Link>
              </Button>
            ) : null}
            {update.approvedAt != null ? (
              <Button asChild variant="outline">
                <Link href={`/products/pricing/supplier-progress/${update.id}`}>
                  Progress and verification
                </Link>
              </Button>
            ) : null}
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
              Check the columns are the right ones before trusting any price below.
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
                <dt className="text-xs text-muted-foreground">Heavy-item fee column</dt>
                <dd>
                  {meta.columns?.heavyFee
                    ? `${meta.columns.heavyFee}, added to cost before the markup`
                    : "None found"}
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
                <dt className="text-xs text-muted-foreground">Full catalogue</dt>
                <dd>
                  {update.fullCatalogue
                    ? `Yes. Supplier marker: ${update.supplierMarkers ?? "—"}. ${count(
                        meta.listingsMarkedForSupplier ?? 0,
                      )} of this store's ${count(meta.storeListings ?? 0)} listings carried it; ${count(
                        meta.listingsWithAnyMarker ?? 0,
                      )} carried any marker.`
                    : `No, prices only. ${
                        update.supplierMarkers
                          ? `Supplier marker: ${update.supplierMarkers}`
                          : "No supplier marker was given or known, so listings the store marks for another supplier were not looked for"
                      }.`}
                </dd>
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

        {markersUnfilled ? (
          <Card className="border-warning">
            <CardContent className="py-4 text-sm">
              <p className="font-medium">
                The supplier marker is not filled in for most of this store&apos;s listings yet.
              </p>
              <p className="mt-1 text-muted-foreground">
                {count(meta.listingsWithAnyMarker ?? 0)} of {count(meta.storeListings ?? 0)}{" "}
                listings carried a marker when this draft was built, and{" "}
                {count(meta.listingsMarkedForSupplier ?? 0)} carried this supplier&apos;s. The
                marker is read by the product sync. Run a full catalogue sync from the Products
                page, then upload the sheet again: until then the &quot;No longer on the list&quot;
                tab cannot be relied on.
              </p>
            </CardContent>
          </Card>
        ) : null}

        <nav aria-label="Kinds of line" className="flex flex-wrap gap-2">
          {ITEM_KINDS.filter((value) => value === "price_update" || update.fullCatalogue).map(
            (value) => (
              <Link
                key={value}
                href={href({ kind: value })}
                aria-current={value === kind ? "true" : undefined}
                className="rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted aria-[current=true]:border-primary aria-[current=true]:bg-primary aria-[current=true]:text-primary-foreground"
              >
                {KIND_COPY[value].tab}{" "}
                <span className="tabular-nums opacity-80">{count(kindTotals[value])}</span>
              </Link>
            ),
          )}
          {needsImages > 0 ? (
            <Link
              href={href({ kind: "price_update", status: null, reason: null, images: true })}
              aria-current={imagesOnly ? "true" : undefined}
              className="inline-flex items-center gap-2 rounded-md border px-3 py-2 text-sm font-medium hover:bg-muted aria-[current=true]:border-primary aria-[current=true]:bg-muted"
            >
              <ImageOff className="h-4 w-4" /> Listings without photos{" "}
              <span className="tabular-nums opacity-80">{count(needsImages)}</span>
            </Link>
          ) : null}
        </nav>

        <p className="text-sm text-muted-foreground">{copy.intro}</p>

        <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-6">
          <Link
            href={href({ status: null, reason: null, images: false })}
            aria-current={status == null && reason == null && !imagesOnly ? "true" : undefined}
            className={tileClass}
          >
            <div className="text-xs text-muted-foreground">All</div>
            <div className="text-xl font-semibold tabular-nums">{count(kindTotals[kind])}</div>
          </Link>
          {shownStatuses.map((value) => (
            <Link
              key={value}
              href={href({ status: value, reason: null, images: false })}
              aria-current={status === value && reason == null ? "true" : undefined}
              className={tileClass}
            >
              <div className="text-xs text-muted-foreground">{copy.status[value]}</div>
              <div className="text-xl font-semibold tabular-nums">{count(counts[value])}</div>
            </Link>
          ))}
        </div>

        {kindReasons.length > 0 ? (
          <Card>
            <CardHeader>
              <CardTitle>Waiting for a decision, by reason</CardTitle>
              <CardDescription>
                Decide a whole group at once here, or open a group and decide line by line.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <ul className="divide-y text-sm">
                {kindReasons.map((row) => (
                  <li
                    key={`${row.status}:${row.reason}`}
                    className="flex flex-wrap items-center justify-between gap-3 py-2"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <Badge variant={STATUS_VARIANT[row.status]}>{copy.status[row.status]}</Badge>
                      <Link
                        href={href({ status: row.status, reason: row.reason, images: false })}
                        className="hover:underline"
                      >
                        {reasonLabel(row.reason)}
                      </Link>
                      <span className="tabular-nums text-muted-foreground">{count(row.count)}</span>
                    </div>
                    {showDecisions && row.status === "needs_review" ? (
                      <div className="flex flex-wrap gap-2">
                        <DecisionForm
                          updateId={update.id}
                          decision="include"
                          reason={row.reason}
                          kind={kind}
                          late={late}
                          label={`${copy.include} all ${count(row.count)}`}
                        />
                        <DecisionForm
                          updateId={update.id}
                          decision="exclude"
                          reason={row.reason}
                          kind={kind}
                          late={late}
                          label={`${copy.exclude} all`}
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
              {imagesOnly ? "Listings without photos" : status ? copy.status[status] : copy.tab}
              {reason ? `: ${reasonLabel(reason)}` : ""}
            </CardTitle>
            <CardDescription>
              {count(listing.matching)} line{listing.matching === 1 ? "" : "s"}
              {isMissing ? ", by SKU" : ", in the sheet's order"}. Store figures are as of the last
              catalogue sync before the upload.
              {imagesOnly
                ? " These are this supplier's listings with no photo; they are candidates for Product Studio."
                : ""}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3">
            {showDecisions && listing.items.length > 0 ? (
              <BulkDecisionBar
                updateId={update.id}
                lateKind={late ? kind : undefined}
                labels={{
                  include: `${copy.include} ticked`,
                  exclude: `${copy.exclude} ticked`,
                  restore: `${copy.restore} ticked`,
                }}
              />
            ) : null}
            {listing.items.length === 0 ? (
              <p className="text-sm text-muted-foreground">No lines here.</p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[64rem] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      {showDecisions ? <th className="w-8 py-2 pr-2 font-medium" /> : null}
                      {isMissing ? null : <th className="py-2 pr-3 font-medium">Row</th>}
                      <th className="py-2 pr-3 font-medium">SKU</th>
                      <th className="py-2 pr-3 font-medium">Product</th>
                      {isMissing ? null : (
                        <>
                          <th className="py-2 pr-3 text-right font-medium">Cost</th>
                          <th className="py-2 pr-3 text-right font-medium">Heavy fee</th>
                        </>
                      )}
                      {isNew ? null : (
                        <>
                          <th className="py-2 pr-3 text-right font-medium">Current</th>
                          <th className="py-2 pr-3 text-right font-medium">Sale</th>
                        </>
                      )}
                      {isMissing ? (
                        <>
                          <th className="py-2 pr-3 text-right font-medium">Stock</th>
                          <th className="py-2 pr-3 text-right font-medium">Sold, 90 days</th>
                          <th className="py-2 pr-3 font-medium">Marker</th>
                        </>
                      ) : (
                        <th className="py-2 pr-3 text-right font-medium">
                          {isNew ? "Price at markup" : "Proposed"}
                        </th>
                      )}
                      {isPrice ? (
                        <th className="py-2 pr-3 text-right font-medium">Change</th>
                      ) : null}
                      <th className="py-2 pr-3 font-medium">Status</th>
                      {showDecisions ? <th className="py-2 font-medium">Decision</th> : null}
                    </tr>
                  </thead>
                  <tbody>
                    {listing.items.map((item) => {
                      const decidable = late
                        ? item.status === "needs_review"
                        : item.status === "ready" ||
                          item.status === "needs_review" ||
                          item.status === "excluded";
                      return (
                        <tr key={item.id} className="border-b align-top last:border-0">
                          {showDecisions ? (
                            <td className="py-2 pr-2">
                              {decidable ? (
                                <input
                                  type="checkbox"
                                  name="itemId"
                                  value={item.id}
                                  form={BULK_FORM_ID}
                                  className="h-4 w-4"
                                  aria-label={`Tick ${item.sku}`}
                                />
                              ) : null}
                            </td>
                          ) : null}
                          {isMissing ? null : (
                            <td className="py-2 pr-3 tabular-nums text-muted-foreground">
                              {item.uploadRow}
                            </td>
                          )}
                          <td className="py-2 pr-3 font-mono text-xs">{item.sku || "—"}</td>
                          <td className="max-w-[18rem] py-2 pr-3">
                            {item.productId ? (
                              <Link
                                href={`/products/${item.productId}`}
                                className="hover:underline"
                              >
                                {item.productName ?? "Unnamed listing"}
                              </Link>
                            ) : (
                              (item.productName ?? "—")
                            )}
                            {item.manufacturer || item.category ? (
                              <div className="text-xs text-muted-foreground">
                                {[item.manufacturer, item.category].filter(Boolean).join(" · ")}
                              </div>
                            ) : null}
                            {sheetDetailEntries(item.sheetDetails).length > 0 ? (
                              <details className="mt-1 text-xs text-muted-foreground">
                                <summary className="cursor-pointer">
                                  Everything on the supplier&apos;s line
                                </summary>
                                <dl className="mt-1 grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
                                  {sheetDetailEntries(item.sheetDetails).map(
                                    ([key, text], index) => (
                                      <div key={index} className="contents">
                                        <dt className="font-medium">{key}</dt>
                                        <dd className="break-words">{text}</dd>
                                      </div>
                                    ),
                                  )}
                                </dl>
                              </details>
                            ) : null}
                            {item.needsImages ? (
                              <div className="mt-1 inline-flex items-center gap-1 text-xs text-muted-foreground">
                                <ImageOff className="h-3 w-3" /> No photo
                              </div>
                            ) : null}
                          </td>
                          {isMissing ? null : (
                            <>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {money(item.costPrice)}
                                {item.previousCost != null ? (
                                  <div className="text-xs text-muted-foreground">
                                    was {money(item.previousCost)}
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {money(item.heavyFee)}
                              </td>
                            </>
                          )}
                          {isNew ? null : (
                            <>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {money(item.currentRegularPrice)}
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {money(item.currentSalePrice)}
                              </td>
                            </>
                          )}
                          {isMissing ? (
                            <>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {item.stockLevel ?? "—"}
                              </td>
                              <td className="py-2 pr-3 text-right tabular-nums">
                                {item.unitsSold90d ?? "—"}
                              </td>
                              <td className="py-2 pr-3 text-xs">{item.supplierTag ?? "—"}</td>
                            </>
                          ) : (
                            <td className="py-2 pr-3 text-right font-medium tabular-nums">
                              {money(item.proposedPrice)}
                            </td>
                          )}
                          {isPrice ? (
                            <td className="py-2 pr-3 text-right tabular-nums">
                              {percent(item.changePct)}
                            </td>
                          ) : null}
                          <td className="py-2 pr-3">
                            <Badge variant={STATUS_VARIANT[item.status]}>
                              {copy.status[item.status]}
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
                                    kind={kind}
                                    late={late}
                                    label={copy.include}
                                  />
                                ) : null}
                                {(item.status === "ready" && !late) ||
                                item.status === "needs_review" ? (
                                  <DecisionForm
                                    updateId={update.id}
                                    decision="exclude"
                                    itemId={item.id}
                                    kind={kind}
                                    late={late}
                                    label={copy.exclude}
                                    variant="ghost"
                                  />
                                ) : null}
                                {item.status === "excluded" && !late ? (
                                  <DecisionForm
                                    updateId={update.id}
                                    decision="restore"
                                    itemId={item.id}
                                    label={copy.restore}
                                  />
                                ) : null}
                              </div>
                            </td>
                          ) : null}
                        </tr>
                      );
                    })}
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
                  ? `Approval covers every line that is ready when you press the button, across all tabs: ${count(byKind.price_update.ready)} price change${byKind.price_update.ready === 1 ? "" : "s"}, ${count(byKind.new_product.ready)} product${byKind.new_product.ready === 1 ? "" : "s"} to add and ${count(byKind.not_on_list.ready)} listing${byKind.not_on_list.ready === 1 ? "" : "s"} to archive. Lines still waiting, blocked or left out are not part of it. Approving does not change a price in the store, and adds or archives nothing.`
                  : `This update is approved and its price lines are fixed. Nothing has been changed in the store by this approval. ${
                      lateKinds.length > 0
                        ? "New products and listings no longer on the list that are still to decide can be decided on their tabs, until approval to create or hide them is asked for. "
                        : ""
                    }Cancel it if it should not go further.`}
              </CardDescription>
            </CardHeader>
            <CardContent className="flex flex-wrap items-start gap-4">
              {isDraft && canApprove ? (
                <ApproveForm updateId={update.id} readyCount={ready} />
              ) : null}
              {canCancel ? <CancelForm updateId={update.id} /> : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
