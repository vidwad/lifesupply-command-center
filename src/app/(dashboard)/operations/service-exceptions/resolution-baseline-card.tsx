import { Timer } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { EmptyState } from "@/components/feedback/EmptyState";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import {
  RESOLUTION_METRICS_ROW_LIMIT,
  RESOLUTION_METRICS_WEEKS,
  type ResolutionMetrics,
  type StoreResolutionMetrics,
} from "@/server/services/operations/resolution-metrics";

/** Hours to one decimal, or a dash. */
function hours(value: number | null): string {
  return value == null ? "—" : `${formatNumber(Math.round(value * 10) / 10)} h`;
}

/** A 0..1 ratio as a whole percentage, or a dash. */
function share(value: number | null): string {
  return value == null ? "—" : formatPercent(value, 0);
}

/**
 * The weekly table for one set of figures (every store, or the selected one),
 * from the first week with a created task. Server component: it renders what
 * the service computed and nothing else.
 */
function WeeklyTable({ metrics, from }: { metrics: StoreResolutionMetrics; from: number }) {
  const weeks = metrics.weeks.slice(from);
  return (
    <DataTable className="rounded-none border-0">
      <THead>
        <TR>
          <TH>Week (UTC)</TH>
          <TH align="right">Created</TH>
          <TH align="right">Resolved</TH>
          <TH align="right">Median</TH>
          <TH align="right">p90</TH>
          <TH align="right">Backlog at week end</TH>
          <TH align="right">Repeat contact</TH>
        </TR>
      </THead>
      <TBody>
        {weeks.map((week) => (
          <TR key={week.weekStart} data-testid="resolution-week-row">
            <TD className="whitespace-nowrap tabular-nums">
              {/* The ISO date as computed, so the browser's zone cannot move a Monday. */}
              {week.weekStart}
              {week.partial && (
                <Badge variant="outline" className="ml-2">
                  in progress
                </Badge>
              )}
            </TD>
            <TD align="right" className="tabular-nums">
              {formatNumber(week.created)}
            </TD>
            <TD align="right" className="tabular-nums">
              {formatNumber(week.resolved)}
            </TD>
            <TD align="right" className="whitespace-nowrap tabular-nums">
              {hours(week.medianHours)}
            </TD>
            <TD align="right" className="whitespace-nowrap tabular-nums">
              {hours(week.p90Hours)}
            </TD>
            <TD align="right" className="tabular-nums">
              {formatNumber(week.backlogAtWeekEnd)}
            </TD>
            <TD align="right" className="whitespace-nowrap tabular-nums">
              {share(week.repeatContactShare)}
              {week.created > 0 && (
                <span className="ml-1 text-xs text-muted-foreground">
                  ({formatNumber(week.repeatCreated)}/{formatNumber(week.created)})
                </span>
              )}
            </TD>
          </TR>
        ))}
      </TBody>
    </DataTable>
  );
}

export function ResolutionBaselineCard({
  metrics,
  stores,
  selectedStoreId,
}: {
  metrics: ResolutionMetrics;
  stores: { id: string; name: string }[];
  selectedStoreId: string | null;
}) {
  const storeName = (id: string) => stores.find((s) => s.id === id)?.name ?? id;
  const shown =
    selectedStoreId != null
      ? (metrics.stores.find((s) => s.storeId === selectedStoreId) ?? null)
      : metrics.total;
  const summary = shown?.summary ?? null;
  const from = metrics.firstWeekWithData;

  return (
    <Card data-testid="resolution-baseline">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Resolution baseline</CardTitle>
        <CardDescription className="text-xs">
          Service-exception tasks per UTC week over the last {RESOLUTION_METRICS_WEEKS}
          {" weeks: "}
          created, resolved, hours from creation to completion (median and p90 of the week&apos;s
          resolved tasks), still open at the week&apos;s end, and the share of new tasks whose order
          had one before.
        </CardDescription>
      </CardHeader>
      <CardContent className="p-0">
        {summary && (
          <div
            className="flex flex-wrap items-center gap-2 border-b px-4 py-3 text-xs"
            data-testid="resolution-baseline-summary"
          >
            <Badge variant="secondary" className="tabular-nums">
              {formatNumber(summary.created)} created
            </Badge>
            <Badge variant="secondary" className="tabular-nums">
              {formatNumber(summary.resolved)} resolved
            </Badge>
            <Badge variant={summary.openNow > 0 ? "warning" : "outline"} className="tabular-nums">
              {formatNumber(summary.openNow)} open now
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              median {hours(summary.medianHours)}
            </Badge>
            <Badge variant="outline" className="tabular-nums">
              p90 {hours(summary.p90Hours)}
            </Badge>
            <Badge variant={summary.ordersWithRepeat > 0 ? "warning" : "outline"}>
              {formatNumber(summary.ordersWithRepeat)} of {formatNumber(summary.orders)} orders had
              more than one task
            </Badge>
            {Object.entries(summary.byCode)
              .sort(([, a], [, b]) => b - a)
              .map(([code, count]) => (
                <Badge key={code} variant="outline" className="tabular-nums">
                  {formatNumber(count)} {code.replace(/_/g, " ")}
                </Badge>
              ))}
          </div>
        )}
        {from == null || !shown ? (
          <EmptyState
            icon={Timer}
            title="No resolution data yet"
            description="No task has been created by Assign action in the window; the baseline starts from the first week with one."
            className="m-4 border-0 bg-transparent"
          />
        ) : (
          <WeeklyTable metrics={shown} from={from} />
        )}
        {selectedStoreId == null && metrics.stores.length > 1 && (
          <div className="border-t px-4 py-3 text-xs text-muted-foreground">
            By store:{" "}
            {metrics.stores.map((s, i) => (
              <span key={s.storeId} className="tabular-nums">
                {i > 0 && "; "}
                {storeName(s.storeId)} {formatNumber(s.summary.created)} created,{" "}
                {formatNumber(s.summary.resolved)} resolved, {formatNumber(s.summary.openNow)} open,
                median {hours(s.summary.medianHours)}
              </span>
            ))}
            . Choose a store above for its weekly table.
          </div>
        )}
        {metrics.rowLimitReached && (
          <p className="border-t p-3 text-xs text-muted-foreground">
            The read stopped at {formatNumber(RESOLUTION_METRICS_ROW_LIMIT)} tasks, oldest first;
            later weeks are incomplete.
          </p>
        )}
        <p
          className="border-t px-4 py-3 text-xs text-muted-foreground"
          data-testid="resolution-baseline-stamp"
        >
          UTC weeks until DAT-POL-5; measured from tasks created by Assign action; no task before
          OPS-01a shipped, so the baseline starts from the first week with data. Computed{" "}
          {formatDateTime(metrics.computedAt)} from {formatNumber(metrics.rowCount)} tasks created
          since {metrics.windowStart.slice(0, 10)}; refreshed every 30 minutes and after a recorded
          resolution. A task cancelled on the Tasks page leaves every week&apos;s backlog; a task
          completed there without a code counts as resolved, &ldquo;unrecorded&rdquo;.
        </p>
      </CardContent>
    </Card>
  );
}
