import { Suspense } from "react";

import {
  AlertTriangle,
  Banknote,
  CircleDollarSign,
  Hourglass,
  PackageCheck,
  Percent,
  Receipt,
  ShoppingCart,
  TrendingUp,
  TriangleAlert,
  Wallet,
} from "lucide-react";

import { AiBriefingPanel } from "@/components/ai/AiBriefingPanel";
import { CampaignSummary } from "@/components/data/CampaignSummary";
import { CategoryMix } from "@/components/data/CategoryMix";
import { ChartCard } from "@/components/data/ChartCard";
import { ExceptionList } from "@/components/data/ExceptionList";
import { KpiCard } from "@/components/data/KpiCard";
import { OperationsSummary } from "@/components/data/OperationsSummary";
import { PaidMediaCard, PaidMediaCardSkeleton } from "@/components/data/PaidMediaSummary";
import { ProductLeaderboard } from "@/components/data/ProductLeaderboard";
import { TaskList } from "@/components/data/TaskList";
import { RevenueTrendChart } from "@/components/charts/RevenueTrendChart";
import { StoreSalesTrendChart } from "@/components/charts/StoreSalesTrendChart";
import { Badge } from "@/components/ui/badge";
import { AssistantPageContext } from "@/components/ai/assistant/page-context";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatCurrency, formatPercent } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { getDashboardData } from "@/server/services/dashboard";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { mayReadSharedBriefing } from "@/server/services/ai/output-access";

export const metadata = { title: "Executive Summary" };
// Always rebuild on request — the dashboard reads live operating counts.
export const dynamic = "force-dynamic";

/**
 * The Executive Summary (rebuilt December 2026 after the owner's dashboard
 * mockups). The top of the page is store activity, which is real and
 * current: thirty days of sales from the stores' orders, by day and by
 * category, with what needs attention beside it. The accounting figures come
 * after, under their own heading and their own source note, because they are
 * period figures from the financial summaries and, until QuickBooks is
 * connected, may be sample rows. The store-activity figures derive no margin
 * or profit: supplier costs are not verified. (The low-margin board lower
 * down predates this and rests on estimated costs.)
 */
export default async function DashboardPage() {
  const user = await requirePermission(PERMISSIONS.DASHBOARD_VIEW);
  const data = await getDashboardData();
  const canRegenerateBriefing = userHasPermission(user, PERMISSIONS.AI_USE);
  // Per-product margins are pricing figures: the low-margin board is shown
  // only to pricing.view (owner decision, 2026-12-29).
  const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW);
  // Paid media (docs/49 §16) for Marketing Intelligence readers. It loads in
  // its own Suspense boundary, so the page never waits for it, and a failed
  // read leaves the card out.
  const showPaidMedia = userHasPermission(user, PERMISSIONS.MARKETING_VIEW);
  const row4Columns = 2 + (maySeeCost ? 1 : 0) + (showPaidMedia ? 1 : 0);
  // A briefing generated before PR #397 may name low-margin products; it is
  // shown only to pricing.view holders (output-access.ts).
  const briefing =
    data.aiBriefing && mayReadSharedBriefing(user, data.aiBriefing) ? data.aiBriefing : null;

  const sales = data.storeSales;
  const windowCaption = `vs. prior ${sales.windowDays} days`;
  const currencyNote = sales.currency && sales.currency !== "CAD" ? ` (${sales.currency})` : "";
  const periodLabel = data.period?.name ?? "No open period";
  const compareCaption = data.previousPeriod
    ? `vs. ${data.previousPeriod.name}`
    : "no prior period";

  return (
    <div>
      <AssistantPageContext
        value={{
          route: "/dashboard",
          title: "Executive Summary",
          filters: {
            storeSalesWindow: `${sales.from} to ${sales.to} (complete UTC days; today is not included)`,
            ...(sales.otherCurrencies.length > 0
              ? { storeSalesLeftOut: `orders in ${sales.otherCurrencies.join(", ")}` }
              : {}),
            period: periodLabel,
            ...(data.financialSource.seedNotice
              ? { dataSource: data.financialSource.seedNotice }
              : {}),
          },
          figures: [
            {
              label: `Store sales, last ${sales.windowDays} days`,
              value: formatCurrency(sales.sales.current),
            },
            {
              label: `Store orders, last ${sales.windowDays} days`,
              value: String(sales.orders.current),
            },
            { label: "Average order", value: formatCurrency(sales.averageOrder.current) },
            { label: "Open orders", value: String(data.operations.openOrders) },
            { label: "Exception orders", value: String(data.operations.exceptionOrders) },
            { label: "Period revenue", value: formatCurrency(data.revenue.current) },
            { label: "Period gross profit", value: formatCurrency(data.grossProfit.current) },
            {
              label: "Period gross margin",
              value:
                data.grossMargin.current != null ? formatPercent(data.grossMargin.current, 1) : "—",
            },
            {
              label: "Period operating income",
              value: formatCurrency(data.operatingIncome.current),
            },
            {
              label: "Cash",
              value: data.cash.current != null ? formatCurrency(data.cash.current) : "—",
            },
          ],
        }}
      />
      <PageHeader
        title="Executive Summary"
        description="Store sales, operations and what needs attention, at a glance."
        breadcrumb="Command Center"
        actions={
          <Badge variant="outline" className="font-medium">
            Last {sales.windowDays} complete days · {sales.from} to {sales.to} UTC
          </Badge>
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        {/* Amounts in another currency are never added in; say so when there are any. */}
        {sales.otherCurrencies.length > 0 && (
          <p
            role="note"
            data-testid="dashboard-currency-notice"
            className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
          >
            Sales, orders and the average order below are in {sales.currency} only. Orders in{" "}
            {sales.otherCurrencies.join(", ")} in the same days are not included.
          </p>
        )}

        {/* Row 1: store activity, from the stores' own orders */}
        <section
          aria-label="Store activity, last thirty days"
          className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-6"
        >
          <KpiCard
            label={`Sales${currencyNote}`}
            value={formatCurrency(sales.sales.current)}
            caption={windowCaption}
            deltaPct={sales.sales.deltaPct}
            icon={CircleDollarSign}
          />
          <KpiCard
            label="Orders"
            value={sales.orders.current.toLocaleString("en-CA")}
            caption={windowCaption}
            deltaPct={sales.orders.deltaPct}
            icon={ShoppingCart}
          />
          <KpiCard
            label="Average order"
            value={formatCurrency(sales.averageOrder.current)}
            caption={windowCaption}
            deltaPct={sales.averageOrder.deltaPct}
            icon={Receipt}
          />
          <KpiCard
            label="Open orders"
            value={data.operations.openOrders.toLocaleString("en-CA")}
            caption="still to be fulfilled"
            icon={PackageCheck}
          />
          <KpiCard
            label="Need attention"
            value={data.operations.exceptionOrders.toLocaleString("en-CA")}
            caption="orders flagged or in review"
            icon={TriangleAlert}
            tone={data.operations.exceptionOrders > 0 ? "warning" : "default"}
          />
          <KpiCard
            label="Awaiting supplier"
            value={data.operations.awaitingSupplier.toLocaleString("en-CA")}
            caption={`${data.operations.awaitingHumanReview.toLocaleString("en-CA")} awaiting review`}
            icon={Hourglass}
          />
        </section>

        {/* Row 2: the sales trend and where the sales came from */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <ChartCard
            title="Sales trend"
            description="Sales from store orders, by day (UTC). Today is not included."
            className="lg:col-span-2"
            action={
              <p className="text-right text-lg font-bold tabular-nums leading-tight">
                {formatCurrency(sales.sales.current)}
                {sales.sales.deltaPct != null && (
                  <span
                    className={`ml-2 text-sm font-semibold ${sales.sales.deltaPct >= 0 ? "text-success" : "text-destructive"}`}
                  >
                    {sales.sales.deltaPct >= 0 ? "+" : ""}
                    {formatPercent(sales.sales.deltaPct, 1)}
                  </span>
                )}
              </p>
            }
          >
            {sales.orders.current > 0 ? (
              <StoreSalesTrendChart data={sales.daily} />
            ) : (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No store orders in the last {sales.windowDays} days.
              </p>
            )}
          </ChartCard>
          <CategoryMix
            categories={sales.categoryMix}
            description="Product lines before tax and shipping, by each listing's primary store category"
          />
        </section>

        {/* The briefing draws on the period figures; where those are sample rows, say so here too. */}
        {data.financialSource.seedNotice && (
          <p role="note" className="text-xs text-muted-foreground">
            The AI daily briefing below draws on the financial period figures, which are sample data
            at present: see &ldquo;Financial period&rdquo; further down.
          </p>
        )}

        {/* Row 3: what to do, what the briefing says, what went wrong */}
        <section className="grid grid-cols-1 gap-4 lg:grid-cols-3">
          <TaskList tasks={data.priorityTasks} title="Task queue" />
          {/* From `lg` the briefing takes its height from the cards beside it
              and scrolls inside, so a long briefing no longer stretches the
              row (owner request, 2026-12-28). The floor keeps it readable
              when both neighbours are short. Stacked on a phone it is shown
              in full: the page scrolls. With no briefing there is nothing
              long to hold back, and the empty card is left to size itself:
              pinned, its notice spilled past the card at narrow widths. */}
          <div className={briefing ? "lg:relative lg:min-h-[24rem]" : undefined}>
            <AiBriefingPanel
              briefing={briefing}
              withheld={data.aiBriefing != null && briefing == null}
              canRegenerate={canRegenerateBriefing}
              className={briefing ? "lg:absolute lg:inset-0 lg:h-auto" : undefined}
            />
          </div>
          <ExceptionList exceptions={data.exceptions} />
        </section>

        {/* Row 4: products and campaigns */}
        <section
          className={
            row4Columns === 4
              ? "grid grid-cols-1 gap-4 lg:grid-cols-2 2xl:grid-cols-4"
              : row4Columns === 3
                ? "grid grid-cols-1 gap-4 lg:grid-cols-3"
                : "grid grid-cols-1 gap-4 lg:grid-cols-2"
          }
        >
          <ProductLeaderboard
            title="Top products"
            description="By revenue, last 90 days"
            products={data.topProducts}
            secondaryMetric="quantity"
          />
          {maySeeCost ? (
            <ProductLeaderboard
              title="Low-margin products"
              description="Margin below 35%, last 90 days"
              icon={AlertTriangle}
              products={data.lowMarginProducts}
              secondaryMetric="margin"
            />
          ) : null}
          <CampaignSummary campaigns={data.campaigns} />
          {showPaidMedia ? (
            <Suspense fallback={<PaidMediaCardSkeleton />}>
              <PaidMediaCard />
            </Suspense>
          ) : null}
        </section>

        {/* The accounting view: period figures, kept apart from store activity */}
        <section aria-labelledby="financial-period-heading" className="space-y-4 border-t pt-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div>
              <h2 id="financial-period-heading" className="text-lg font-semibold tracking-tight">
                Financial period: {periodLabel}
              </h2>
              <p className="text-sm text-muted-foreground">
                Period figures from the financial summaries, consolidated across operating
                divisions. These are not the store sales above.
              </p>
            </div>
            {data.period && (
              <Badge variant={data.period.status === "open" ? "outline" : "success"}>
                {data.period.status.replace("_", " ")}
              </Badge>
            )}
          </div>

          {/* Seed label (DAT-01i): shown only when summaries behind the financial KPIs are seed. */}
          {data.financialSource.seedNotice && (
            <p
              role="note"
              data-testid="dashboard-seed-notice"
              className="rounded-md border border-warning/50 bg-warning/10 px-3 py-2 text-xs text-warning-foreground"
            >
              {data.financialSource.seedNotice}
            </p>
          )}

          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3 xl:grid-cols-5">
            <KpiCard
              label="Revenue"
              value={formatCurrency(data.revenue.current)}
              caption={compareCaption}
              deltaPct={data.revenue.deltaPct}
              icon={CircleDollarSign}
            />
            <KpiCard
              label="Gross profit"
              value={formatCurrency(data.grossProfit.current)}
              caption={compareCaption}
              deltaPct={data.grossProfit.deltaPct}
              icon={TrendingUp}
            />
            <KpiCard
              label="Gross margin"
              value={
                data.grossMargin.current != null ? formatPercent(data.grossMargin.current, 1) : "—"
              }
              caption={
                data.grossMargin.previous != null
                  ? `prior: ${formatPercent(data.grossMargin.previous, 1)}`
                  : compareCaption
              }
              deltaPct={
                data.grossMargin.current != null && data.grossMargin.previous != null
                  ? data.grossMargin.current - data.grossMargin.previous
                  : null
              }
              deltaPolarity="up_is_good"
              icon={Percent}
            />
            <KpiCard
              label="Operating income"
              value={formatCurrency(data.operatingIncome.current)}
              caption={compareCaption}
              deltaPct={data.operatingIncome.deltaPct}
              icon={Banknote}
            />
            <KpiCard
              label="Cash"
              value={data.cash.current != null ? formatCurrency(data.cash.current) : "—"}
              caption={
                data.workingCapital.current != null
                  ? `WC ${formatCurrency(data.workingCapital.current)}`
                  : "no balance loaded"
              }
              icon={Wallet}
            />
          </div>

          <div className="grid grid-cols-1 gap-4 lg:grid-cols-3">
            <ChartCard
              title="Revenue & gross profit, last 6 periods"
              description="Consolidated across operating divisions"
              className="lg:col-span-2"
            >
              {data.trend.length > 0 ? (
                <RevenueTrendChart data={data.trend} />
              ) : (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No financial periods are loaded yet.
                </p>
              )}
            </ChartCard>
            <OperationsSummary data={data.operations} />
          </div>
        </section>
      </div>
    </div>
  );
}
