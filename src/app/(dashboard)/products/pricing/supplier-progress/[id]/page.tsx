import Link from "next/link";
import { notFound } from "next/navigation";
import { Activity, ArrowLeft, ShieldCheck } from "lucide-react";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDateTime, formatNumber } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  getSupplierUpdateProgress,
  listRecentApprovedUpdates,
  listSupplierUpdateVerifications,
  type PartCounts,
} from "@/server/services/pricing/supplier-update-progress/progress";
import {
  VERIFY_KIND_LABELS,
  VERIFY_SAMPLE_SIZE,
  type LineResult,
} from "@/server/services/pricing/supplier-update-verify/rules";

import { ProgressPoller, VerifyForm } from "../forms";

export const metadata = { title: "Supplier update progress" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

const BASE = "/products/pricing";

const PART_LABELS = { price: "Price", new_product: "New product", archive: "Hide listing" };

const LOG_STATUS: Record<string, string> = {
  queued: "In progress",
  sent: "Done",
  skipped: "Skipped",
  refused: "Refused",
  failed: "Failed",
  rolled_back: "Put back",
};

function percent(done: number, total: number): number {
  return total <= 0 ? 0 : Math.min(100, Math.round((done / total) * 100));
}

function Bar({ done, total, label }: { done: number; total: number; label: string }) {
  const value = percent(done, total);
  return (
    <div
      role="progressbar"
      aria-label={label}
      aria-valuemin={0}
      aria-valuemax={100}
      aria-valuenow={value}
      className="h-2 w-full overflow-hidden rounded-full bg-muted"
    >
      <div className="h-full rounded-full bg-primary" style={{ width: `${value}%` }} />
    </div>
  );
}

function Figure({ label, value, tone }: { label: string; value: number; tone?: "bad" }) {
  return (
    <div className="rounded-md border p-3">
      <div className="text-xs text-muted-foreground">{label}</div>
      <div
        className={`text-xl font-semibold tabular-nums ${tone === "bad" && value > 0 ? "text-destructive" : ""}`}
      >
        {formatNumber(value)}
      </div>
    </div>
  );
}

function PartCard({
  title,
  doneLabel,
  undoneLabel,
  part,
  active,
  href,
  hrefLabel,
  children,
}: {
  title: string;
  doneLabel: string;
  /** Left out for a part that has no way back. */
  undoneLabel?: string;
  part: PartCounts;
  active: boolean;
  href: string;
  hrefLabel: string;
  children?: React.ReactNode;
}) {
  // Everything settled one way or another, against everything approved.
  const settled = part.done + part.skipped + part.refused + part.undone;
  const state =
    part.approved === 0
      ? "Nothing approved"
      : active
        ? "Updating now"
        : part.waiting === 0
          ? "Finished"
          : part.done + part.skipped + part.refused + part.failed + part.undone === 0
            ? "Not started"
            : "Paused";
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex flex-wrap items-center justify-between gap-2 text-base">
          <span>{title}</span>
          <Badge variant={active ? "success" : state === "Finished" ? "secondary" : "outline"}>
            {state}
          </Badge>
        </CardTitle>
        <CardDescription className="text-xs">
          {formatNumber(settled)} of {formatNumber(part.approved)} approved lines settled (
          {percent(settled, part.approved)}%).{" "}
          <Link href={href} className="underline">
            {hrefLabel}
          </Link>
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-3">
        <Bar done={settled} total={part.approved} label={`${title}: lines settled`} />
        {children}
        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-6">
          <Figure label={doneLabel} value={part.done} />
          <Figure label="Not yet tried" value={part.waiting - part.failed} />
          <Figure label="Skipped" value={part.skipped} />
          <Figure label="Refused" value={part.refused} tone="bad" />
          <Figure label="Failed, to be retried" value={part.failed} tone="bad" />
          {undoneLabel ? <Figure label={undoneLabel} value={part.undone} /> : null}
        </div>
      </CardContent>
    </Card>
  );
}

function resultsOf(value: unknown): LineResult[] {
  return Array.isArray(value) ? (value as LineResult[]) : [];
}

function LineChecks({ line }: { line: LineResult }) {
  return (
    <div className="rounded-md border p-3 text-sm">
      <div className="flex flex-wrap items-center gap-2">
        <Badge
          variant={
            line.outcome === "passed"
              ? "success"
              : line.outcome === "failed"
                ? "destructive"
                : "warning"
          }
        >
          {line.outcome === "unreadable" ? "could not be read" : line.outcome}
        </Badge>
        <span className="font-medium">{line.name}</span>
        <span className="font-mono text-xs text-muted-foreground">{line.sku}</span>
        <span className="text-xs text-muted-foreground">{VERIFY_KIND_LABELS[line.kind]}</span>
      </div>
      {line.note ? <p className="mt-2 text-xs text-muted-foreground">{line.note}</p> : null}
      {line.checks.length > 0 ? (
        <ul className="mt-2 space-y-1 text-xs">
          {line.checks.map((check) => (
            <li key={check.label} className={check.ok ? "text-muted-foreground" : ""}>
              <span className={check.ok ? "" : "font-medium text-destructive"}>
                {check.ok ? "Passed" : "Failed"}: {check.label}.
              </span>{" "}
              Expected {check.expected}; found {check.found}.
            </li>
          ))}
        </ul>
      ) : null}
    </div>
  );
}

export default async function SupplierUpdateProgressPage({
  params,
}: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const { id } = await params;
  const state = await getSupplierUpdateProgress(id);
  if (!state) notFound();
  const { update, progress, activity } = state;
  // One after another (docs/44): the page is polled while a run is going.
  const others = await listRecentApprovedUpdates(id);
  const verifications = await listSupplierUpdateVerifications(id);
  const latest = verifications[0] ?? null;
  const latestLines = resultsOf(latest?.results);
  const problems = latestLines.filter((line) => line.outcome !== "passed");
  const passed = latestLines.filter((line) => line.outcome === "passed");
  const canVerify = userHasPermission(user, PERMISSIONS.PRICING_RUN_CHECKS);
  const reached = progress.prices.done + progress.newProducts.done + progress.archived.done;

  return (
    <div className="space-y-6">
      {activity.live ? <ProgressPoller /> : null}
      <PageHeader
        title={`Update progress: ${update.store.name}`}
        description={`What the supplier price update from ${update.fileName} has done on ${update.store.name}, and what is still to do. This page only reads; sending, creating and hiding are done from their own pages.`}
        breadcrumb={
          <Link
            href={`${BASE}/supplier-updates/${id}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> Back to the reviewed update
          </Link>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <Badge variant={activity.live ? "success" : "outline"} data-testid="progress-live">
              {activity.live ? "Updating now" : "Nothing running"}
            </Badge>
            <Badge variant="outline">{update.status}</Badge>
          </div>
        }
      />

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <Activity className="h-4 w-4" /> What is running
          </CardTitle>
          <CardDescription className="text-xs">
            Store: {update.store.name}. Multiplier {update.multiplier.toFixed(3)}.{" "}
            {update.fullCatalogue ? "Full catalogue sheet." : "Prices-only sheet."}{" "}
            {update.approvedAt ? `Approved: ${formatDateTime(update.approvedAt)}` : "Not approved"}.{" "}
            {activity.live ? "This page refreshes itself every few seconds." : ""}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-2 text-sm">
          {activity.run ? (
            <p data-testid="progress-run">
              A background run is{" "}
              {activity.run.kind === "rollback" ? "putting prices back" : "sending prices"} (
              {activity.run.status}): {formatNumber(activity.run.batches)} batches,{" "}
              {formatNumber(activity.run.attempted)} lines tried,{" "}
              {formatNumber(activity.run.written)} written. Started{" "}
              {formatDateTime(activity.run.startedAt)}
              {activity.run.secondsSinceHeartbeat != null
                ? `, last heard from ${activity.run.secondsSinceHeartbeat} seconds ago`
                : ""}
              .
            </p>
          ) : null}
          {!activity.run && activity.batchHeld ? (
            <p>A batch of prices a person started is being sent.</p>
          ) : null}
          {activity.active.newProducts ? <p>New products are being created.</p> : null}
          {activity.active.archived ? <p>Off-list listings are being hidden.</p> : null}
          {!activity.live ? (
            <p className="text-muted-foreground">
              Nothing is writing to {update.store.name} for this update right now.
            </p>
          ) : null}
          {others.length > 0 ? (
            <div className="pt-2 text-xs text-muted-foreground">
              Other approved updates:{" "}
              {others.map((other, index) => (
                <span key={other.id}>
                  {index > 0 ? "; " : ""}
                  <Link href={`${BASE}/supplier-progress/${other.id}`} className="underline">
                    {other.storeName}
                  </Link>{" "}
                  ({other.busy ? "updating now" : "nothing running"})
                </span>
              ))}
              .
            </div>
          ) : null}
        </CardContent>
      </Card>

      <PartCard
        title="Prices"
        doneLabel="Sent"
        undoneLabel="Put back"
        part={progress.prices}
        active={activity.run != null || activity.batchHeld || activity.active.prices}
        href={`${BASE}/supplier-sends/${id}`}
        hrefLabel="Open the price send page"
      >
        <div
          className="grid grid-cols-2 gap-2 sm:grid-cols-4"
          data-testid="progress-price-direction"
        >
          <Figure label="Adjusted upward" value={progress.prices.raised} />
          <Figure label="Adjusted downward" value={progress.prices.lowered} />
          <Figure label="Sent, price the same" value={progress.prices.same} />
          <Figure
            label="No change needed"
            value={progress.prices.noChangeNeeded + progress.prices.alreadyAtPrice}
          />
        </div>
        <p className="text-xs text-muted-foreground">
          Upward and downward compare the price sent with the regular price reviewed. Still waiting:{" "}
          {formatNumber(progress.prices.toRaise)} to go up and{" "}
          {formatNumber(progress.prices.toLower)} to go down. No change needed counts listings
          already at the right price, at review or when the send read them; no price is written for
          those.
        </p>
      </PartCard>

      <PartCard
        title="New products"
        doneLabel="Added"
        part={progress.newProducts}
        active={activity.active.newProducts}
        href={`${BASE}/supplier-new-products/${id}`}
        hrefLabel="Open the new products page"
      />

      <PartCard
        title="Listings no longer on the supplier's list"
        doneLabel="Archived (hidden)"
        undoneLabel="Shown again"
        part={progress.archived}
        active={activity.active.archived}
        href={`${BASE}/supplier-archives/${id}`}
        hrefLabel="Open the hide listings page"
      />

      <p className="text-xs text-muted-foreground">
        Not acted on by any part: {formatNumber(progress.needsDecision)} lines still waiting for a
        decision, {formatNumber(progress.blocked)} blocked and {formatNumber(progress.excluded)} set
        aside in review.
      </p>

      <Card>
        <CardHeader className="pb-3">
          <CardTitle className="text-base">Latest activity</CardTitle>
          <CardDescription className="text-xs">
            The ten most recent attempts across prices, new products and hidden listings.
          </CardDescription>
        </CardHeader>
        <CardContent className="p-0">
          {activity.latest.length === 0 ? (
            <p className="p-6 text-sm text-muted-foreground">
              Nothing has been sent to the store for this update.
            </p>
          ) : (
            <DataTable className="rounded-none border-0">
              <THead>
                <TR>
                  <TH>When</TH>
                  <TH>What</TH>
                  <TH>SKU</TH>
                  <TH>Result</TH>
                </TR>
              </THead>
              <TBody>
                {activity.latest.map((entry) => (
                  <TR key={`${entry.part}:${entry.sku}:${entry.at.toISOString()}`}>
                    <TD className="whitespace-nowrap text-muted-foreground">
                      {formatDateTime(entry.at)}
                    </TD>
                    <TD className="whitespace-nowrap">{PART_LABELS[entry.part]}</TD>
                    <TD className="font-mono text-xs">{entry.sku}</TD>
                    <TD>
                      {LOG_STATUS[entry.status] ?? entry.status}
                      {entry.detail ? (
                        <span className="text-xs text-muted-foreground">
                          {" "}
                          ({entry.detail.replaceAll("_", " ")})
                        </span>
                      ) : null}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </DataTable>
          )}
        </CardContent>
      </Card>

      <Card data-testid="progress-verification">
        <CardHeader className="pb-3">
          <CardTitle className="flex items-center gap-2 text-base">
            <ShieldCheck className="h-4 w-4" /> Verification check
          </CardTitle>
          <CardDescription className="text-xs">
            Takes up to {VERIFY_SAMPLE_SIZE} lines at random from what this update sent, created,
            hid or left alone, reads each listing from {update.store.name}, and compares it with the
            rules: the price is cost with the heavy-item fee times the multiplier; nothing but the
            regular price changed on a listing the store already had; listings on sale or already at
            the right price were left as they were; new products are hidden drafts with the
            supplier&apos;s details; off-list listings are hidden, not deleted. It reads only.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {canVerify ? (
            <VerifyForm
              updateId={id}
              sampleSize={VERIFY_SAMPLE_SIZE}
              disabled={reached === 0 || activity.run != null || activity.batchHeld}
            />
          ) : (
            <p className="text-sm text-muted-foreground">
              Running the check needs the permission to run pricing checks.
            </p>
          )}
          {activity.run != null || activity.batchHeld ? (
            <p className="text-sm text-muted-foreground">
              Prices are being sent right now. The check shares the store&apos;s request limit, so
              it waits until the send has finished or been stopped.
            </p>
          ) : null}
          {reached === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing from this update has reached the store yet, so there is nothing to check.
            </p>
          ) : null}

          {latest ? (
            <div className="space-y-3">
              <div className="flex flex-wrap items-center gap-2 text-xs">
                <Badge
                  variant={
                    latest.status !== "finished"
                      ? "outline"
                      : latest.failed > 0
                        ? "destructive"
                        : "success"
                  }
                >
                  {latest.status === "finished"
                    ? latest.failed > 0
                      ? "Errors found"
                      : "No errors found"
                    : latest.status}
                </Badge>
                <span>
                  Last check {formatDateTime(latest.startedAt)}
                  {latest.startedBy ? ` by ${latest.startedBy.name ?? latest.startedBy.email}` : ""}
                  : {formatNumber(latest.checked)} of {formatNumber(latest.sampleSize)} sampled
                  lines checked, {formatNumber(latest.passed)} passed, {formatNumber(latest.failed)}{" "}
                  failed, {formatNumber(latest.unreadable)} could not be read.
                </span>
              </div>
              {latest.message ? (
                <p className="text-xs text-muted-foreground">{latest.message}</p>
              ) : null}
              <p className="text-xs text-muted-foreground">
                A sample that passes says these lines are right; it does not prove every line of the
                update is. Name and description are compared with the catalogue&apos;s copy from the
                last product sync.
              </p>
              {problems.length > 0 ? (
                <div className="space-y-2">
                  <h3 className="text-sm font-medium">Lines to look at</h3>
                  {problems.map((line) => (
                    <LineChecks key={line.itemId} line={line} />
                  ))}
                </div>
              ) : null}
              {passed.length > 0 ? (
                <details>
                  <summary className="cursor-pointer text-sm font-medium">
                    Passed: {formatNumber(passed.length)}
                  </summary>
                  <div className="mt-2 space-y-2">
                    {passed.map((line) => (
                      <LineChecks key={line.itemId} line={line} />
                    ))}
                  </div>
                </details>
              ) : null}
            </div>
          ) : null}

          {verifications.length > 1 ? (
            <p className="text-xs text-muted-foreground">
              Earlier checks:{" "}
              {verifications
                .slice(1)
                .map(
                  (check) =>
                    `${formatDateTime(check.startedAt)}: ${check.passed} passed, ${check.failed} failed, ${check.unreadable} unread`,
                )
                .join("; ")}
              .
            </p>
          ) : null}
        </CardContent>
      </Card>
    </div>
  );
}
