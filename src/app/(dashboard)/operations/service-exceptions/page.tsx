import Link from "next/link";
import type { OrderStatus } from "@prisma/client";
import { ArrowLeft, CheckCircle2, ClipboardList, Repeat } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { OrderStatusBadge } from "@/components/data/OrderBadges";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDate, formatDateTime, formatNumber } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { cn } from "@/lib/utils";
import { listActiveStores } from "@/server/services/operations";
import {
  draftCustomerUpdate,
  type CustomerUpdateDraft,
} from "@/server/services/operations/draft-customer-update";
import { getResolutionMetrics } from "@/server/services/operations/resolution-metrics";
import {
  getServiceExceptionWorklist,
  NEXT_ACTIONS,
  SERVICE_EXCEPTIONS_ROW_LIMIT,
  SERVICE_EXCEPTIONS_WINDOW_DAYS,
  type ServiceExceptionEntry,
  type ServiceExceptionKind,
} from "@/server/services/operations/service-exceptions";
import { requirePermission, userHasPermission } from "@/server/permissions";

import { ResolutionBaselineCard } from "./resolution-baseline-card";
import { RecordResolutionForm } from "./resolution-form";
import { AssignActionButton, CopyDraftButton } from "./row-tools";

export const metadata = { title: "Service exceptions" };
export const dynamic = "force-dynamic";

type SearchParams = { store?: string };

const KIND_LABEL: Record<ServiceExceptionKind, string> = {
  delayed: "delayed",
  supplier: "supplier failed",
  exception: "flagged",
  payment: "payment",
  aged: "aging",
};

const KIND_VARIANT: Record<ServiceExceptionKind, "destructive" | "warning" | "secondary"> = {
  delayed: "destructive",
  supplier: "destructive",
  exception: "warning",
  payment: "warning",
  aged: "secondary",
};

function DraftDetails({ draft, orderNumber }: { draft: CustomerUpdateDraft; orderNumber: string }) {
  return (
    <details className="group min-w-[18rem]">
      <summary className="cursor-pointer text-xs font-medium text-primary hover:underline">
        Draft update
      </summary>
      <div className="mt-2 space-y-2 rounded-md border bg-muted/20 p-3">
        <p className="text-xs font-medium">{draft.subject}</p>
        <pre className="whitespace-pre-wrap font-sans text-xs leading-relaxed">{draft.body}</pre>
        <CopyDraftButton text={`${draft.subject}\n\n${draft.body}`} orderNumber={orderNumber} />
        <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5 text-[11px] text-muted-foreground">
          {draft.facts.map((fact, i) => (
            <div key={`${fact.field}-${i}`} className="contents">
              <dt className="font-mono">{fact.field}</dt>
              <dd className="tabular-nums">
                {fact.value}
                {fact.at && fact.at.slice(0, 10) !== fact.value.slice(0, 10) && (
                  <span> (as of {formatDateTime(fact.at)})</span>
                )}
              </dd>
            </div>
          ))}
        </dl>
        <p className="text-[11px] text-muted-foreground">
          Template &ldquo;{draft.template}&rdquo;. Review and edit before use; nothing is sent from
          here.
        </p>
      </div>
    </details>
  );
}

function WorklistRow({
  entry,
  canCreateTasks,
  canUpdateTasks,
}: {
  entry: ServiceExceptionEntry;
  canCreateTasks: boolean;
  canUpdateTasks: boolean;
}) {
  const draft = draftCustomerUpdate({
    orderNumber: entry.orderNumber,
    storeName: entry.storeName,
    status: entry.status,
    paymentStatus: entry.paymentStatus,
    orderDate: entry.orderDate,
    recordAsOf: entry.recordAsOf,
    shipments: entry.shipments,
    nextAction: entry.nextAction,
    delayKind: entry.delayKind,
  });
  const reason = entry.delayReason ?? entry.exceptionReason;
  return (
    <TR data-testid="service-exception-row">
      <TD className="whitespace-nowrap">
        <Link href={`/orders/${entry.orderId}`} className="font-medium hover:underline">
          {entry.orderNumber}
        </Link>
        <div className="text-xs text-muted-foreground">{entry.storeName}</div>
      </TD>
      <TD>
        <OrderStatusBadge status={entry.status as OrderStatus} />
        <div className="mt-1 text-xs text-muted-foreground">
          payment {entry.paymentStatus.replace(/_/g, " ")}
          {!entry.isSale && " · not a sale"}
        </div>
      </TD>
      <TD className="whitespace-nowrap text-muted-foreground">{formatDate(entry.orderDate)}</TD>
      <TD className="whitespace-nowrap text-muted-foreground">
        {entry.lastShippedAt ? formatDate(entry.lastShippedAt) : "—"}
        {entry.shipments.length > 1 && (
          <span className="ml-1 text-xs">({entry.shipments.length})</span>
        )}
      </TD>
      <TD
        align="right"
        className={cn(
          "tabular-nums",
          entry.primaryKind === "delayed" && "font-medium text-destructive",
          entry.primaryKind === "aged" && "text-warning",
        )}
      >
        {entry.daysOutstanding}d
      </TD>
      <TD className="min-w-[12rem]">
        <div className="flex flex-wrap gap-1">
          {entry.kinds.map((kind) => (
            <Badge key={kind} variant={KIND_VARIANT[kind]}>
              {KIND_LABEL[kind]}
            </Badge>
          ))}
          {entry.repeatContact && (
            <Badge
              variant="outline"
              className="gap-1"
              title={`${entry.taskCount} task${entry.taskCount === 1 ? "" : "s"} and ${entry.exceptionCount} exception${entry.exceptionCount === 1 ? "" : "s"} on this order`}
            >
              <Repeat className="h-3 w-3" aria-hidden /> repeat contact
            </Badge>
          )}
        </div>
        {reason && <p className="mt-1 text-xs text-muted-foreground">{reason}</p>}
      </TD>
      <TD className="whitespace-nowrap font-medium">{entry.nextAction}</TD>
      <TD className="whitespace-nowrap">
        {entry.openTaskId ? (
          <>
            <Link
              href={`/tasks/${entry.openTaskId}`}
              className="inline-flex items-center gap-1 text-xs text-primary hover:underline"
            >
              <ClipboardList className="h-3 w-3" aria-hidden /> Open task
            </Link>
            {canUpdateTasks && entry.openTaskSourceType === "service_exception" && (
              <RecordResolutionForm
                taskId={entry.openTaskId}
                orderId={entry.orderId}
                orderNumber={entry.orderNumber}
              />
            )}
          </>
        ) : canCreateTasks ? (
          <AssignActionButton orderId={entry.orderId} nextAction={entry.nextAction} />
        ) : (
          <span className="text-xs text-muted-foreground">no task</span>
        )}
      </TD>
      <TD>
        <DraftDetails draft={draft} orderNumber={entry.orderNumber} />
      </TD>
    </TR>
  );
}

export default async function ServiceExceptionsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requirePermission(PERMISSIONS.DASHBOARD_OPERATIONS_VIEW);
  const canCreateTasks = userHasPermission(user, PERMISSIONS.TASKS_CREATE);
  const canUpdateTasks = userHasPermission(user, PERMISSIONS.TASKS_UPDATE);
  const params = await searchParams;
  const stores = await listActiveStores();
  const store = stores.find((s) => s.id === params.store) ?? null;

  // Shared per store for 30 minutes (docs/44): rows can trail a sync or a task by up to that long.
  const worklist = await getServiceExceptionWorklist(store?.id ?? null);
  // Same sharing; loaded after the worklist, never alongside it (docs/44 §4.4).
  const metrics = await getResolutionMetrics(store?.id ?? null);
  const actionCounts = NEXT_ACTIONS.filter((a) => worklist.counts.byAction[a] > 0);

  return (
    <div>
      <PageHeader
        title="Service exceptions"
        description={`Orders from the last ${SERVICE_EXCEPTIONS_WINDOW_DAYS} days that need a service action: flagged, delayed, aging, supplier-failed or payment-blocked, each with its next action and a factual customer update for review.`}
        breadcrumb={
          <Link href="/operations" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Operations
          </Link>
        }
        actions={
          stores.length > 1 ? (
            <nav aria-label="Store" className="flex flex-wrap items-center gap-2">
              {[{ id: "", name: "All stores" }, ...stores].map((s) => {
                const active = (store?.id ?? "") === s.id;
                const href = s.id
                  ? `/operations/service-exceptions?store=${encodeURIComponent(s.id)}`
                  : "/operations/service-exceptions";
                return (
                  <Link
                    key={s.id || "all"}
                    href={href}
                    aria-current={active ? "page" : undefined}
                    className={
                      active
                        ? "rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                        : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                    }
                  >
                    {s.name}
                  </Link>
                );
              })}
            </nav>
          ) : undefined
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          data-testid="service-exceptions-summary"
        >
          <span>
            <span className="text-2xl font-semibold tabular-nums">
              {formatNumber(worklist.entries.length)}
            </span>{" "}
            orders need a service action
          </span>
          {actionCounts.map((action) => (
            <Badge key={action} variant="secondary" className="tabular-nums">
              {formatNumber(worklist.counts.byAction[action])} {action}
            </Badge>
          ))}
          <Badge variant={worklist.counts.repeatContact > 0 ? "warning" : "outline"}>
            {formatNumber(worklist.counts.repeatContact)} repeat contact
          </Badge>
          <Badge variant="outline">{formatNumber(worklist.counts.withOpenTask)} with a task</Badge>
          {worklist.counts.nonSale > 0 && (
            <Badge variant="outline">{formatNumber(worklist.counts.nonSale)} not sales</Badge>
          )}
        </div>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Worklist</CardTitle>
            <CardDescription className="text-xs">
              Delayed first, then supplier-failed, flagged, payment and aging; the longest
              outstanding first within each. Open the order for the customer and the timeline.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {worklist.entries.length === 0 ? (
              <EmptyState
                icon={CheckCircle2}
                title="Nothing needs a service action"
                description={`No order ${store ? `at ${store.name} ` : ""}in the window is flagged, delayed, aging, supplier-failed or awaiting payment past the review threshold.`}
                className="m-4 border-0 bg-transparent"
              />
            ) : (
              <DataTable className="rounded-none border-0">
                <THead>
                  <TR>
                    <TH>Order</TH>
                    <TH>Status</TH>
                    <TH>Placed</TH>
                    <TH>Last shipped</TH>
                    <TH align="right">Days</TH>
                    <TH>Why</TH>
                    <TH>Next action</TH>
                    <TH>Task</TH>
                    <TH>Customer update</TH>
                  </TR>
                </THead>
                <TBody>
                  {worklist.entries.map((entry) => (
                    <WorklistRow
                      key={entry.orderId}
                      entry={entry}
                      canCreateTasks={canCreateTasks}
                      canUpdateTasks={canUpdateTasks}
                    />
                  ))}
                </TBody>
              </DataTable>
            )}
            {worklist.rowLimitReached && (
              <p className="border-t p-3 text-xs text-muted-foreground">
                The read stopped at {formatNumber(SERVICE_EXCEPTIONS_ROW_LIMIT)} candidate orders,
                oldest first; newer orders in the window are not shown until these clear.
              </p>
            )}
          </CardContent>
        </Card>

        <ResolutionBaselineCard
          metrics={metrics}
          stores={stores}
          selectedStoreId={store?.id ?? null}
        />

        <p className="text-xs text-muted-foreground" data-testid="service-exceptions-stamp">
          Computed {formatDateTime(worklist.computedAt)} from {formatNumber(worklist.rowCount)}{" "}
          candidate orders; refreshed every 30 minutes. Dates are UTC until DAT-POL-5. Delay rules:
          unshipped 7 days (aging from 3), review 2 days, shipped 14 days without delivery; awaiting
          payment goes to review after 3 days. Drafts are for human review and are never sent from
          here; they quote only the record and its timestamps and promise no delivery date.
          {canCreateTasks
            ? " Assign action creates one task for the order, assigned to you, and records it in the audit log."
            : " Task creation needs the tasks.create permission; use the Tasks page."}
          {canUpdateTasks
            ? " Record resolution completes that task with a code from the fixed list and records it in the audit log; the order record itself is not changed."
            : " Recording a resolution needs the tasks.update permission."}
        </p>
      </div>
    </div>
  );
}
