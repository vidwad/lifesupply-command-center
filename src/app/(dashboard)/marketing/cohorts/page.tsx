import Link from "next/link";
import { ArrowLeft, Repeat, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import {
  COHORT_LABELS,
  COHORT_WINDOW_MONTHS,
  getStoreLifecycleCohorts,
  listCohortStores,
  WORKLIST_LIMIT,
  WORKLIST_WINDOW_DAYS,
  type LifecycleCohort,
  type ReplenishmentWorklistEntry,
} from "@/server/services/marketing/cohorts";
import { getDataQualityScorecard } from "@/server/services/data-quality/scorecard";
import { requirePermission } from "@/server/permissions";

export const metadata = { title: "Lifecycle cohorts" };
export const dynamic = "force-dynamic";

type SearchParams = { store?: string };

/** The sync runs shown as last-sync evidence, in display order. */
const SYNC_TYPES = [
  ["orders.full", "orders full"],
  ["orders.incremental", "orders incremental"],
  ["customers.full", "customers full"],
  ["customers.incremental", "customers incremental"],
] as const;

const CONFIDENCE_VARIANT: Record<
  ReplenishmentWorklistEntry["confidence"],
  "success" | "warning" | "outline"
> = {
  high: "success",
  medium: "warning",
  low: "outline",
};

/** The policy's reason codes in plain words. */
const EXCLUSION_LABEL: Record<string, string> = {
  no_consent_evidence: "no consent evidence",
  suppressed: "suppressed",
  no_email: "no email on file",
  pending_confirmation: "opt-in not confirmed",
  archived: "archived",
};

function percentOrDash(value: number | null): string {
  return value == null ? "—" : formatPercent(value, 1);
}

function CohortCard({ cohort }: { cohort: LifecycleCohort }) {
  const exclusions = Object.entries(cohort.excludedByCode).sort((a, b) => b[1] - a[1]);
  const types = Object.entries(cohort.byCustomerType).sort((a, b) => b[1] - a[1]);
  return (
    <Card data-testid="cohort-card">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{COHORT_LABELS[cohort.key]}</CardTitle>
        <CardDescription className="text-xs">{cohort.definition}</CardDescription>
      </CardHeader>
      <CardContent className="space-y-3 pt-0 text-sm">
        <div className="flex flex-wrap items-baseline gap-x-4 gap-y-1">
          <span>
            <span className="text-2xl font-semibold tabular-nums">{formatNumber(cohort.size)}</span>{" "}
            customers
          </span>
          <Badge
            variant={cohort.eligibleCount > 0 ? "success" : "secondary"}
            className="tabular-nums"
          >
            {formatNumber(cohort.eligibleCount)} eligible
          </Badge>
        </div>
        <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs">
          <dt className="text-muted-foreground">Consent known</dt>
          <dd className="tabular-nums">{percentOrDash(cohort.consentKnownRate)}</dd>
          <dt className="text-muted-foreground">Excluded</dt>
          <dd className="tabular-nums">
            {exclusions.length === 0
              ? "—"
              : exclusions
                  .map(([code, n]) => `${formatNumber(n)} ${EXCLUSION_LABEL[code] ?? code}`)
                  .join("; ")}
          </dd>
          <dt className="text-muted-foreground">Customer type</dt>
          <dd className="tabular-nums">
            {types.length === 0
              ? "—"
              : types.map(([type, n]) => `${formatNumber(n)} ${type}`).join("; ")}
          </dd>
        </dl>
      </CardContent>
    </Card>
  );
}

function WorklistRow({ entry }: { entry: ReplenishmentWorklistEntry }) {
  return (
    <TR>
      <TD className="whitespace-nowrap font-mono text-xs">
        <Link
          href={`/customers/${entry.customerId}`}
          className="hover:underline"
          title={entry.customerId}
        >
          …{entry.customerId.slice(-8)}
        </Link>
      </TD>
      <TD className="min-w-[14rem]">
        <div className="font-medium">{entry.productName}</div>
        <div className="text-xs text-muted-foreground">{entry.sku ?? "no SKU"}</div>
      </TD>
      <TD className="whitespace-nowrap text-muted-foreground">
        {formatDate(entry.lastPurchaseAt)}
      </TD>
      <TD align="right" className="tabular-nums">
        {formatNumber(entry.medianGapDays)} d
      </TD>
      <TD className="whitespace-nowrap font-medium">{formatDate(entry.dueAt)}</TD>
      <TD>
        <Badge variant={CONFIDENCE_VARIANT[entry.confidence]}>{entry.confidence}</Badge>
      </TD>
    </TR>
  );
}

export default async function LifecycleCohortsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  await requirePermission(PERMISSIONS.MARKETING_VIEW);
  const params = await searchParams;
  const stores = await listCohortStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];

  if (!store) {
    return (
      <div>
        <PageHeader title="Lifecycle cohorts" />
        <div className="p-4 md:p-6">
          <EmptyState
            icon={Repeat}
            title="No stores"
            description="Create a store under Admin → Stores and sync its orders to see cohorts here."
          />
        </div>
      </div>
    );
  }

  // Shared per store for 30 minutes (docs/44): the figures can trail a sync by up to that long.
  const data = await getStoreLifecycleCohorts(store.id);
  const { worklist } = data;
  const cohortTotal = data.cohorts.reduce((n, c) => n + c.size, 0);
  // Last-sync evidence (docs/45 §5.7) from the shared, read-only scorecard; cached 30 minutes.
  const scorecard = await getDataQualityScorecard();
  const lastRuns =
    scorecard.stores.find((s) => s.storeId === store.id)?.freshness.lastSuccessfulRunByType ?? {};

  return (
    <div>
      <PageHeader
        title="Lifecycle cohorts"
        description={`Who is buying again, drifting away or gone, and which customer-products are due for replenishment, from sale orders in the last ${COHORT_WINDOW_MONTHS} months. Read-only.`}
        breadcrumb={
          <Link href="/marketing" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Marketing
          </Link>
        }
        actions={
          stores.length > 1 ? (
            <nav aria-label="Store" className="flex flex-wrap items-center gap-2">
              {stores.map((s) => (
                <Link
                  key={s.id}
                  href={`/marketing/cohorts?store=${encodeURIComponent(s.id)}`}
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
        <div
          role="status"
          data-testid="consent-banner"
          className="flex gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0">
            <p>
              <strong>Consent is known for {percentOrDash(data.consentKnownRate)}</strong> of the{" "}
              {formatNumber(data.linkedCustomersWithSales)} linked {store.name} customers with sale
              orders in the window.
            </p>
            <p className="mt-1 text-muted-foreground">
              Eligible counts are 0 until a consent source exists (an owner decision). Eligibility
              is the {data.policy} policy with one stricter gate: an unknown consent status is never
              eligible, whatever the purchase history. A cohort on screen is not an audience.
            </p>
          </div>
        </div>

        <section aria-label="Lifecycle cohorts" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          {data.cohorts.map((cohort) => (
            <CohortCard key={cohort.key} cohort={cohort} />
          ))}
        </section>
        <p className="text-xs tabular-nums text-muted-foreground">
          {formatNumber(cohortTotal)} in the three cohorts plus{" "}
          {formatNumber(data.firstTimeActiveCount)} first-time buyers within 180 days (in no cohort)
          = {formatNumber(data.linkedCustomersWithSales)} linked customers with sales.
          {data.rowLimitReached && " The customer read hit its row cap; the figures are a floor."}
        </p>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="flex items-center gap-2 text-base">
              <Repeat className="h-4 w-4" /> Replenishment worklist
            </CardTitle>
            <CardDescription className="text-xs">
              Customer-products bought at least twice whose next purchase, at the customer&rsquo;s
              own median cadence, falls within {WORKLIST_WINDOW_DAYS} days either side of today.
              Cadence only: nothing is inferred from what the product is.
            </CardDescription>
            <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
              <Badge variant="secondary" className="tabular-nums">
                {formatNumber(worklist.dueCount)} due
              </Badge>
              <Badge
                variant={worklist.overdueCount > 0 ? "warning" : "outline"}
                className="tabular-nums"
              >
                {formatNumber(worklist.overdueCount)} overdue
              </Badge>
              <Badge variant="outline" className="tabular-nums">
                {formatNumber(worklist.byConfidence.high)} high ·{" "}
                {formatNumber(worklist.byConfidence.medium)} medium ·{" "}
                {formatNumber(worklist.byConfidence.low)} low
              </Badge>
              <span className="tabular-nums text-muted-foreground">
                {formatNumber(worklist.candidateCount)} customer-products with a cadence
                {worklist.rowLimitReached && "; purchase read hit its row cap"}
              </span>
            </div>
          </CardHeader>
          <CardContent className="p-0">
            {worklist.entries.length === 0 ? (
              <p className="p-6 text-sm text-muted-foreground">
                Nothing is due within {WORKLIST_WINDOW_DAYS} days for {store.name}.
              </p>
            ) : (
              <DataTable className="rounded-none border-0">
                <THead>
                  <TR>
                    <TH>Customer</TH>
                    <TH>Product</TH>
                    <TH>Last purchase</TH>
                    <TH align="right">Cadence</TH>
                    <TH>Due</TH>
                    <TH>Confidence</TH>
                  </TR>
                </THead>
                <TBody>
                  {worklist.entries.map((entry) => (
                    <WorklistRow key={`${entry.customerId}|${entry.productId}`} entry={entry} />
                  ))}
                </TBody>
              </DataTable>
            )}
            {worklist.dueCount > worklist.entries.length && (
              <p className="border-t p-3 text-xs text-muted-foreground">
                Showing the {WORKLIST_LIMIT} soonest of {formatNumber(worklist.dueCount)} due.
              </p>
            )}
            <p className="border-t p-3 text-xs text-muted-foreground">
              <Link href="/marketing/replenishment-drafts" className="font-medium hover:underline">
                Preview what a reorder reminder would say
              </Link>{" "}
              for each entry (offline draft preview; nothing is sent, exported or synced).
            </p>
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground" data-testid="cohorts-freshness">
          Last successful sync runs for {store.name}:{" "}
          {SYNC_TYPES.map(([type, label], i) => (
            <span key={type} className="tabular-nums">
              {i > 0 && "; "}
              {label} {lastRuns[type] ? formatDateTime(lastRuns[type]) : "never"}
            </span>
          ))}
          .
        </p>
        <p className="text-xs text-muted-foreground" data-testid="cohorts-stamp">
          Computed {formatDateTime(data.computedAt)}; refreshed every 30 minutes. Dates are UTC
          until DAT-POL-5. Orders count as sales under the shared sale rule; the window is the last{" "}
          {COHORT_WINDOW_MONTHS} months of order dates. Read-only: no send, export or sync exists on
          this page.
        </p>
      </div>
    </div>
  );
}
