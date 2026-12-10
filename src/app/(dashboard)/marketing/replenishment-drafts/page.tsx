import Link from "next/link";
import { ArrowLeft, FlaskConical, MailQuestion, ShieldAlert } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDate, formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { listCohortStores, WORKLIST_LIMIT } from "@/server/services/marketing/cohorts";
import {
  DUE_NOW_TOLERANCE_DAYS,
  loadStoreReplenishmentDraftPreview,
  type DraftVariantGroup,
  type ReplenishmentDraftPreviewEntry,
  type ReplenishmentDraftVariant,
} from "@/server/services/marketing/replenishment-drafts";
import { requirePermission, userHasPermission } from "@/server/permissions";

export const metadata = { title: "Replenishment drafts" };
export const dynamic = "force-dynamic";

type SearchParams = { store?: string };

const VARIANT_BADGE: Record<ReplenishmentDraftVariant, "secondary" | "warning" | "destructive"> = {
  due_soon: "secondary",
  due_now: "warning",
  overdue: "destructive",
};

const CONFIDENCE_VARIANT: Record<
  ReplenishmentDraftPreviewEntry["draft"]["facts"]["confidence"],
  "success" | "warning" | "outline"
> = {
  high: "success",
  medium: "warning",
  low: "outline",
};

/** The reason codes in plain words. */
const EXCLUSION_LABEL: Record<string, string> = {
  no_consent_evidence: "no consent evidence",
  suppressed: "suppressed",
  no_email: "no email on file",
  pending_confirmation: "opt-in not confirmed",
  archived: "archived",
  customer_not_found: "customer record not found",
};

const REVIEW_FLAG_LABEL: Record<string, string> = {
  canary_term: "name carries a canary term",
  product_not_listed: "product no longer listed",
};

function DraftEntry({
  entry,
  canViewCustomers,
}: {
  entry: ReplenishmentDraftPreviewEntry;
  canViewCustomers: boolean;
}) {
  const { draft, eligibility, controlGroup } = entry;
  return (
    <li
      className="space-y-3 border-t p-4 first:border-t-0"
      data-testid="draft-entry"
      data-eligible={eligibility.eligible ? "true" : "false"}
      data-control={controlGroup.control ? "true" : "false"}
    >
      <div className="flex flex-wrap items-center gap-2 text-xs">
        {canViewCustomers ? (
          <Link
            href={`/customers/${draft.customerId}`}
            className="font-mono hover:underline"
            title={draft.customerId}
          >
            …{draft.customerId.slice(-8)}
          </Link>
        ) : (
          <span className="font-mono" title={draft.customerId}>
            …{draft.customerId.slice(-8)}
          </span>
        )}
        <span className="text-muted-foreground">{entry.customerType ?? "type unknown"}</span>
        <Badge variant={eligibility.eligible ? "success" : "secondary"}>
          {eligibility.eligible
            ? "eligible"
            : (EXCLUSION_LABEL[eligibility.code] ?? eligibility.code)}
        </Badge>
        <Badge variant={controlGroup.control ? "outline" : "default"} className="tabular-nums">
          {controlGroup.control ? "control (held out)" : "treatment"} · bucket {controlGroup.bucket}
        </Badge>
        <Badge variant={CONFIDENCE_VARIANT[draft.facts.confidence]}>
          {draft.facts.confidence} confidence
        </Badge>
        {draft.reviewFlags.map((flag) => (
          <Badge key={flag} variant="warning">
            review: {REVIEW_FLAG_LABEL[flag] ?? flag}
          </Badge>
        ))}
      </div>

      <div className="rounded-md border bg-muted/30 p-3 text-sm">
        <p className="font-medium" data-testid="draft-subject">
          {draft.subject}
        </p>
        <pre
          className="mt-2 whitespace-pre-wrap font-sans text-sm text-foreground"
          data-testid="draft-body"
        >
          {draft.body}
        </pre>
      </div>

      <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs sm:grid-cols-4">
        <dt className="text-muted-foreground">Product</dt>
        <dd className="sm:col-span-3">
          {draft.facts.productName}{" "}
          <span className="text-muted-foreground">({draft.facts.sku ?? "no SKU"})</span>
        </dd>
        <dt className="text-muted-foreground">Cadence</dt>
        <dd className="tabular-nums">about every {formatNumber(draft.facts.cadenceDays)} days</dd>
        <dt className="text-muted-foreground">Last purchase</dt>
        <dd className="tabular-nums">{formatDate(draft.facts.lastPurchaseAt)}</dd>
        <dt className="text-muted-foreground">Due</dt>
        <dd className="tabular-nums">
          {formatDate(draft.facts.dueAt)} ({draft.facts.daysFromNow >= 0 ? "in " : ""}
          {formatNumber(Math.abs(draft.facts.daysFromNow))} days
          {draft.facts.daysFromNow < 0 ? " ago" : ""})
        </dd>
        <dt className="text-muted-foreground">Verdict</dt>
        <dd className="sm:col-span-3" data-testid="draft-verdict">
          {eligibility.verdict}
        </dd>
        {draft.forbiddenTermsFound.length > 0 && (
          <>
            <dt className="text-muted-foreground">Canary terms</dt>
            <dd className="sm:col-span-3">{draft.forbiddenTermsFound.join(", ")}</dd>
          </>
        )}
      </dl>
    </li>
  );
}

function VariantCard({
  group,
  canViewCustomers,
}: {
  group: DraftVariantGroup;
  canViewCustomers: boolean;
}) {
  return (
    <Card data-testid="variant-group" data-variant={group.variant}>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Badge variant={VARIANT_BADGE[group.variant]}>{group.label}</Badge>
          <span className="tabular-nums">{formatNumber(group.count)} drafts</span>
        </CardTitle>
        <CardDescription className="text-xs">{group.definition}</CardDescription>
        <div className="flex flex-wrap items-center gap-2 pt-2 text-xs">
          <Badge
            variant={group.eligibleCount > 0 ? "success" : "secondary"}
            className="tabular-nums"
          >
            {formatNumber(group.eligibleCount)} eligible
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(group.count - group.eligibleCount)} would be excluded
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(group.controlCount)} control · {formatNumber(group.treatmentCount)}{" "}
            treatment
          </Badge>
        </div>
      </CardHeader>
      <CardContent className="p-0">
        {group.entries.length === 0 ? (
          <p className="p-4 text-sm text-muted-foreground">
            No worklist entry is {group.label.toLowerCase()}.
          </p>
        ) : (
          <ul>
            {group.entries.map((entry) => (
              <DraftEntry
                key={`${entry.draft.customerId}|${entry.draft.productId}`}
                entry={entry}
                canViewCustomers={canViewCustomers}
              />
            ))}
          </ul>
        )}
        {group.count > group.entries.length && (
          <p className="border-t p-3 text-xs text-muted-foreground">
            Showing the {formatNumber(group.entries.length)} soonest of {formatNumber(group.count)}.
          </p>
        )}
      </CardContent>
    </Card>
  );
}

export default async function ReplenishmentDraftsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requirePermission(PERMISSIONS.MARKETING_VIEW);
  // The customer page needs its own permission; without it the id stays plain text.
  const canViewCustomers = userHasPermission(user, PERMISSIONS.CUSTOMERS_VIEW);
  const params = await searchParams;
  const stores = await listCohortStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];

  if (!store) {
    return (
      <div>
        <PageHeader title="Replenishment drafts" />
        <div className="p-4 md:p-6">
          <EmptyState
            icon={MailQuestion}
            title="No stores"
            description="Create a store under Admin → Stores and sync its orders to see draft previews here."
          />
        </div>
      </div>
    );
  }

  // The worklist is the cohorts' shared half-hourly figure; the consent re-check reads the
  // worklist's customers by primary key on each load.
  const preview = await loadStoreReplenishmentDraftPreview(store);
  const exclusions = Object.entries(preview.excludedByCode).sort((a, b) => b[1] - a[1]);
  const { controlGroup } = preview;

  return (
    <div>
      <PageHeader
        title="Replenishment drafts"
        description={`What a reorder reminder would say to each customer-product on the ${store.name} replenishment worklist, drafted offline from purchase cadence alone. A preview for human review; nothing leaves this page.`}
        breadcrumb={
          <Link
            href={`/marketing/cohorts?store=${encodeURIComponent(store.id)}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> Lifecycle cohorts
          </Link>
        }
        actions={
          stores.length > 1 ? (
            <nav aria-label="Store" className="flex flex-wrap items-center gap-2">
              {stores.map((s) => (
                <Link
                  key={s.id}
                  href={`/marketing/replenishment-drafts?store=${encodeURIComponent(s.id)}`}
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
          data-testid="offline-preview-banner"
          className="flex gap-3 rounded-md border border-warning/40 bg-warning/10 p-3 text-sm"
        >
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-warning" aria-hidden />
          <div className="min-w-0">
            <p>
              <strong>Offline preview.</strong> Nothing is sent, exported or synced from this page;
              no draft is stored, queued or approved here.
            </p>
            <p className="mt-1 text-muted-foreground">
              Every entry is ineligible until a consent source exists (MKT-CONSENT); the verdict
              shown is the {preview.policy} policy behind the unknown-consent gate, re-checked for
              each customer when this page loads. MKT-GO decides any send: a named audience, a
              current suppression check, approved copy and explicit permission. The text reads
              purchase cadence only and says nothing about why a product is bought.
            </p>
          </div>
        </div>

        <section aria-label="Preview summary" className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Drafted</CardTitle>
              <CardDescription className="text-xs">
                One draft per worklist entry: customer-products due within{" "}
                {preview.worklist.windowDays} days either side of now, up to {WORKLIST_LIMIT}.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              <p>
                <span className="text-2xl font-semibold tabular-nums">
                  {formatNumber(preview.worklist.draftedCount)}
                </span>{" "}
                drafts of {formatNumber(preview.worklist.dueCount)} due
                {preview.worklist.rowLimitReached && " (purchase read hit its row cap)"}
              </p>
              <p className="text-xs text-muted-foreground">
                {preview.variants
                  .map((v) => `${formatNumber(v.count)} ${v.label.toLowerCase()}`)
                  .join(" · ")}
                . Due now means within {DUE_NOW_TOLERANCE_DAYS} days either side of the due date.
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Eligibility re-check</CardTitle>
              <CardDescription className="text-xs">
                Each entry&rsquo;s customer through the cohorts&rsquo; gate; an unknown consent is
                never eligible.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-2 pt-0 text-sm">
              <p>
                <Badge
                  variant={preview.eligibleCount > 0 ? "success" : "secondary"}
                  className="tabular-nums"
                >
                  {formatNumber(preview.eligibleCount)} eligible
                </Badge>
              </p>
              <p className="text-xs tabular-nums text-muted-foreground" data-testid="exclusions">
                {exclusions.length === 0
                  ? "Nothing excluded."
                  : exclusions
                      .map(([code, n]) => `${formatNumber(n)} ${EXCLUSION_LABEL[code] ?? code}`)
                      .join("; ")}
              </p>
              {(preview.reviewFlagCounts.canary_term > 0 ||
                preview.reviewFlagCounts.product_not_listed > 0) && (
                <p className="text-xs text-muted-foreground">
                  Review flags: {formatNumber(preview.reviewFlagCounts.canary_term)} with a canary
                  term in the product or store name;{" "}
                  {formatNumber(preview.reviewFlagCounts.product_not_listed)} for a product no
                  longer listed.
                </p>
              )}
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="flex items-center gap-2 text-base">
                <FlaskConical className="h-4 w-4" /> Proposed control group
              </CardTitle>
              <CardDescription className="text-xs">
                A stable {formatPercent(controlGroup.share, 0)} of customers by a hash of the
                customer id, held out of contact so incremental sale orders and net sales can be
                measured against them. A proposal, not a list anyone acts on.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0 text-sm">
              <dl className="grid grid-cols-2 gap-x-4 gap-y-1 text-xs" data-testid="control-group">
                <dt className="text-muted-foreground">Customers</dt>
                <dd className="tabular-nums">
                  {formatNumber(controlGroup.heldOutCustomers)} control ·{" "}
                  {formatNumber(controlGroup.treatmentCustomers)} treatment of{" "}
                  {formatNumber(controlGroup.customers)}
                </dd>
                <dt className="text-muted-foreground">Entries</dt>
                <dd className="tabular-nums">
                  {formatNumber(controlGroup.heldOutEntries)} control ·{" "}
                  {formatNumber(controlGroup.treatmentEntries)} treatment
                </dd>
                <dt className="text-muted-foreground">Eligible entries</dt>
                <dd className="tabular-nums">
                  {formatNumber(controlGroup.eligibleHeldOutEntries)} control ·{" "}
                  {formatNumber(controlGroup.eligibleTreatmentEntries)} treatment
                </dd>
              </dl>
              <p className="mt-2 text-xs text-muted-foreground">
                Metrics proposed for MKT-03: incremental sale orders and net sales under the sale
                rule over 30 days against the control; unsubscribe and complaint counts; attributed
                and measured revenue side by side, never added to company sales.
              </p>
            </CardContent>
          </Card>
        </section>

        <section aria-label="Drafts by variant" className="space-y-4">
          {preview.variants.map((group) => (
            <VariantCard key={group.variant} group={group} canViewCustomers={canViewCustomers} />
          ))}
        </section>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">The three templates</CardTitle>
            <CardDescription className="text-xs">
              The static text with its slots. No customer name, email or price; no condition or
              treatment language (a canary list is tested against every template and every rendered
              draft).
            </CardDescription>
          </CardHeader>
          <CardContent className="grid grid-cols-1 gap-4 pt-0 text-sm lg:grid-cols-3">
            {preview.variants.map((group) => (
              <div key={group.variant} className="rounded-md border p-3" data-testid="template">
                <Badge variant={VARIANT_BADGE[group.variant]}>{group.label}</Badge>
                <p className="mt-2 font-medium">{preview.templates[group.variant].subject}</p>
                <pre className="mt-2 whitespace-pre-wrap font-sans text-xs text-muted-foreground">
                  {preview.templates[group.variant].body}
                </pre>
              </div>
            ))}
          </CardContent>
        </Card>

        <p className="text-xs text-muted-foreground" data-testid="drafts-stamp">
          Worklist computed {formatDateTime(preview.computedAt)}; variants and due windows are
          relative to that time. Dates are UTC until DAT-POL-5. Showing up to{" "}
          {preview.previewLimitPerVariant} drafts per variant. Read-only: no send, export or sync
          exists on this page.
        </p>
      </div>
    </div>
  );
}
