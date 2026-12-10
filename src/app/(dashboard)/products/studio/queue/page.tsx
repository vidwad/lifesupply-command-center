import Link from "next/link";
import { ArrowLeft, ListOrdered } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  CANDIDATE_GAP_LABELS,
  COHORT_SIZE,
  DEMAND_POOL_LIMIT,
  DEMAND_WINDOW_MONTHS,
  DESCRIPTION_MIN_CHARS,
  GAP_POINTS,
  getCandidateQueue,
  listCandidateQueueStores,
  MIN_IMAGES,
  QUEUE_LIMIT,
  STALLED_REVIEW_DAYS,
  type CandidateGap,
  type CandidateRow,
} from "@/server/services/product-studio/candidate-queue";

export const metadata = { title: "Product Studio candidate queue" };
export const dynamic = "force-dynamic";

type SearchParams = { store?: string };

const GAP_VARIANT: Record<CandidateGap, "warning" | "destructive" | "outline" | "secondary"> = {
  few_images: "warning",
  short_description: "warning",
  no_studio_project: "outline",
  studio_stalled: "destructive",
};

/** Two decimals, no currency symbol: each store sells in its own currency. */
function money(value: number): string {
  return value.toLocaleString("en-CA", { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function CandidateTableRow({ row, rank }: { row: CandidateRow; rank: number }) {
  return (
    <TR>
      <TD align="right" className="tabular-nums text-muted-foreground">
        {rank}
      </TD>
      <TD className="min-w-[14rem]">
        <Link href={`/products/${row.productId}`} className="font-medium hover:underline">
          {row.name}
        </Link>
        <div className="font-mono text-xs text-muted-foreground">{row.sku ?? "no SKU"}</div>
      </TD>
      <TD align="right" className="tabular-nums">
        {money(row.lineSalesExTax12m)}
      </TD>
      <TD align="right" className="tabular-nums">
        {formatNumber(row.units12m)}
      </TD>
      <TD align="right" className="tabular-nums text-muted-foreground">
        {row.demandRank}
      </TD>
      <TD>
        <div className="flex flex-wrap gap-1">
          {row.gaps.map((gap) => (
            <Badge key={gap} variant={GAP_VARIANT[gap]} className="whitespace-nowrap">
              {CANDIDATE_GAP_LABELS[gap]}
            </Badge>
          ))}
        </div>
      </TD>
      <TD className="whitespace-nowrap">
        {row.studioProjectId ? (
          <Link href={`/products/studio/${row.studioProjectId}`} className="hover:underline">
            {(row.studioStatus ?? "project").replaceAll("_", " ")}
          </Link>
        ) : (
          <span className="text-muted-foreground">none</span>
        )}
      </TD>
      <TD align="right" className="font-medium tabular-nums">
        {row.score.toFixed(1)}
      </TD>
    </TR>
  );
}

function QueueTable({ rows, offset }: { rows: CandidateRow[]; offset: number }) {
  return (
    <DataTable className="rounded-none border-0">
      <THead>
        <TR>
          <TH align="right">#</TH>
          <TH>Product</TH>
          <TH align="right">Line sales ex tax ({DEMAND_WINDOW_MONTHS}m)</TH>
          <TH align="right">Units</TH>
          <TH align="right">Demand rank</TH>
          <TH>Gaps</TH>
          <TH>Studio project</TH>
          <TH align="right">Score</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((row, i) => (
          <CandidateTableRow key={row.productId} row={row} rank={offset + i + 1} />
        ))}
      </TBody>
    </DataTable>
  );
}

export default async function CandidateQueuePage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // The same two permissions as the Product Studio list page.
  await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  const params = await searchParams;
  const stores = await listCandidateQueueStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];

  if (!store) {
    return (
      <div>
        <PageHeader title="Candidate queue" />
        <div className="p-4 md:p-6">
          <EmptyState
            icon={ListOrdered}
            title="No stores"
            description="Create a store under Admin → Stores and sync its orders to rank candidates here."
          />
        </div>
      </div>
    );
  }

  // Shared per store for 30 minutes (docs/44): the figures can trail a sync by up to that long.
  const queue = await getCandidateQueue(store.id);
  const shown = queue.top20.length + queue.rest.length;

  return (
    <div>
      <PageHeader
        title="Candidate queue"
        description={`Which listed ${store.name} products most deserve a listing uplift, ranked by demand and by what the listing is missing. Read-only.`}
        breadcrumb={
          <Link href="/products/studio" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Product Studio
          </Link>
        }
        actions={
          stores.length > 1 ? (
            <nav aria-label="Store" className="flex flex-wrap items-center gap-2">
              {stores.map((s) => (
                <Link
                  key={s.id}
                  href={`/products/studio/queue?store=${encodeURIComponent(s.id)}`}
                  aria-current={s.id === store.id ? "page" : undefined}
                  className={
                    s.id === store.id
                      ? "rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                      : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                  }
                >
                  {s.name}
                </Link>
              ))}
            </nav>
          ) : undefined
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2 text-xs" data-testid="queue-summary">
          <Badge variant="secondary" className="tabular-nums">
            {formatNumber(queue.total)} candidates
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(queue.publishedToStore)} of {formatNumber(queue.poolSize)} in the demand
            pool published to store
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(queue.approvedNotPublished)} approved, not yet published
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(queue.complete)} complete, no gap
          </Badge>
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <ListOrdered className="h-4 w-4" /> Indicative {COHORT_SIZE}-SKU cohort
            </CardTitle>
            <CardDescription className="text-xs">
              The {COHORT_SIZE} highest scores. Indicative only: CAT-GO decides the pilot cohort,
              and nothing here is a commitment to treat these products.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {queue.top20.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                No {store.name} product with sales in the window has a listing gap.
              </p>
            ) : (
              <QueueTable rows={queue.top20} offset={0} />
            )}
          </CardContent>
        </Card>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">The rest of the queue</CardTitle>
            <CardDescription className="text-xs">
              {queue.rest.length === 0
                ? `No further candidates; the queue keeps ${QUEUE_LIMIT} per store.`
                : `Ranks ${COHORT_SIZE + 1} to ${formatNumber(shown)} of ${formatNumber(queue.total)} candidates; the queue keeps ${QUEUE_LIMIT} per store.`}
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {queue.rest.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                Nothing beyond the cohort for {store.name}.
              </p>
            ) : (
              <QueueTable rows={queue.rest} offset={COHORT_SIZE} />
            )}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground" data-testid="queue-definitions">
          Gaps: fewer than {MIN_IMAGES} store images; description text under {DESCRIPTION_MIN_CHARS}{" "}
          characters; no Product Studio project; a project that failed or has sat in needs review
          for {STALLED_REVIEW_DAYS} days. Score = demand points + {GAP_POINTS} per gap, where demand
          points run from 100 for the store&rsquo;s best seller in the window down to about 0 for
          the last of the {formatNumber(DEMAND_POOL_LIMIT)}-product demand pool (a product with no
          sales scores 0). Products the store no longer lists are excluded; products with no gap are
          complete and not queued.
        </p>
        <p className="text-xs text-muted-foreground" data-testid="queue-stamp">
          Computed {formatDateTime(queue.computedAt)}; refreshed every 30 minutes. Demand = line
          sales ex tax over the last {DEMAND_WINDOW_MONTHS} months under the sale rule, from{" "}
          {formatDate(queue.demandWindowStart)} (UTC), seed rows excluded. Read-only; no project is
          created and nothing is published from this page.
        </p>
      </div>
    </div>
  );
}
