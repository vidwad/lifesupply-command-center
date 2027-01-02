/**
 * Marketing Intelligence (MI-01b, docs/49; owner's brief of 2026-12-31).
 *
 * Whether marketing is producing profitable growth, from the figures the
 * Command Center actually holds. Every number comes from the shared metric
 * library with its basis and coverage; a source with nothing shows "not
 * connected" or "unknown", never a zero. Platform-reported conversions are
 * each platform's own claim and are never added to sales or to each other.
 * Reads only.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { storeDataHealth, type HealthState } from "@/server/services/marketing-intelligence/health";
import {
  campaignRatios,
  daysInPeriod,
  platformFigures,
  storeBlended,
  PLATFORM_LABEL,
  STORE_RATIO_LABELS,
  type PlatformFigures,
  type StoreSales,
} from "@/server/services/marketing-intelligence/overview";
import { PERIOD_PRESETS, resolvePeriod } from "@/server/services/marketing-intelligence/period";
import {
  CLASSIFICATION_RULES,
  type Classification,
} from "@/server/services/marketing-intelligence/classify";
import { classifyStoreCampaigns } from "@/server/services/marketing-intelligence/classify-store";
import {
  budgetFigures,
  budgetForPeriod,
  budgetsInForce,
  type BudgetRow,
} from "@/server/services/marketing-intelligence/budget";
import { BRAND_CLASSES, brandSplit } from "@/server/services/marketing-intelligence/brand";
import {
  allInMarketing,
  expensesInPeriod,
  otherMarketingFigure,
  type ExpenseRow,
} from "@/server/services/marketing-intelligence/expenses";
import {
  cohortDisplay,
  customerFigures,
  customersStaleReason,
  readCustomerRetention,
  type CustomerRetentionRead,
} from "@/server/services/marketing-intelligence/customers";
import {
  COHORT_MONTHS,
  REPEAT_WINDOWS,
} from "@/server/services/sales-intelligence/customer-retention";
import { storeItemPerformance } from "@/server/services/marketing-intelligence/items";
import { storeTargetsInForce } from "@/server/services/marketing-intelligence/targets";
import {
  tierSummary,
  TIER_VERDICT_LABEL,
} from "@/server/services/marketing-intelligence/tier-summary";
import { TIERS } from "@/server/services/marketing-intelligence/tiers";
import { storeAdPerformance } from "@/server/services/marketing-intelligence/reads";
import {
  buildWorklist,
  openWorklistTasks,
  type WorklistItem,
} from "@/server/services/marketing-intelligence/worklist";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import {
  displayFigure,
  METRICS,
  missing,
  sumInOneCurrency,
  type Figure,
  type MetricUnit,
} from "@/server/services/product-intelligence/metrics";
import { getNetSales } from "@/server/services/sales-intelligence/net-sales";

import { readFlash } from "./import/flash";
import { PendingSubmitButton } from "./pending-button";
import { createWorklistTaskAction } from "./worklist-actions";
import { WORKLIST_FLASH_COOKIE } from "./worklist-flash";

export const metadata = { title: "Marketing Intelligence" };
export const dynamic = "force-dynamic";

const VIEWS = {
  overview: "Overview",
  campaigns: "Channels & Campaigns",
  products: "Products",
  customers: "Customers",
  worklist: "Worklist",
  health: "Data Health",
} as const;
type View = keyof typeof VIEWS;

/** The store's currency: the BigCommerce stores price in CAD (docs/27 §2.9). */
const STORE_CURRENCY = "CAD";

type Props = {
  searchParams: Promise<Record<string, string | string[] | undefined>>;
};

const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function shownFigure(figure: Figure, unit: MetricUnit, currency: string) {
  if (unit === "currency" && figure.kind === "value") {
    const base = displayFigure(figure, unit);
    return { ...base, text: formatCurrency(figure.value, currency) };
  }
  return displayFigure(figure, unit);
}

function FigureTile({
  label,
  definition,
  figure,
  unit,
  currency,
}: {
  label: string;
  definition: string;
  figure: Figure;
  unit: MetricUnit;
  currency: string;
}) {
  const shown = shownFigure(figure, unit, currency);
  return (
    <div className="rounded-lg border bg-card p-3" title={definition}>
      <p className="text-xs text-muted-foreground">{label}</p>
      <p
        className={
          shown.available
            ? "mt-1 text-xl font-semibold tabular-nums"
            : "mt-1 text-sm font-medium text-muted-foreground"
        }
      >
        {shown.text}
        {shown.available && unit === "currency" ? (
          <span className="ml-1 text-xs font-normal text-muted-foreground">{currency}</span>
        ) : null}
      </p>
      {shown.detail && shown.detail !== shown.text ? (
        <p className="mt-0.5 text-[11px] text-muted-foreground">{shown.detail}</p>
      ) : null}
    </div>
  );
}

const HEALTH_TONE: Record<HealthState, "secondary" | "outline" | "destructive"> = {
  current: "secondary",
  stale: "destructive",
  no_data: "outline",
  not_connected: "outline",
};
const HEALTH_LABEL: Record<HealthState, string> = {
  current: "Current",
  stale: "Stale",
  no_data: "No data",
  not_connected: "Not connected",
};

export default async function MarketingIntelligencePage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_VIEW);
  const canImport = user.permissions.includes(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  const canManageTargets = user.permissions.includes(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const canExport = user.permissions.includes(PERMISSIONS.ANALYTICS_EXPORT);
  const params = await searchParams;
  const now = new Date();

  const stores = await listIntelligenceStores();
  const storeId =
    one(params.store) && stores.some((s) => s.id === one(params.store))
      ? one(params.store)!
      : stores[0]?.id;
  const view: View =
    one(params.view) && Object.hasOwn(VIEWS, one(params.view)!)
      ? (one(params.view) as View)
      : "overview";
  const period = resolvePeriod(
    { period: one(params.period), from: one(params.from), to: one(params.to) },
    now,
  );
  const link = (next: Partial<Record<string, string>>) => {
    const query = new URLSearchParams({
      ...(storeId ? { store: storeId } : {}),
      period: period.preset,
      ...(period.preset === "custom" ? { from: period.from, to: period.to } : {}),
      view,
      ...next,
    } as Record<string, string>);
    return `/marketing/intelligence?${query.toString()}`;
  };

  if (!storeId) {
    return (
      <div>
        <PageHeader title="Marketing Intelligence" description="No store is set up yet." />
      </div>
    );
  }

  const periodDays = daysInPeriod(period.from, period.to);
  const periodStart = new Date(period.from + "T00:00:00Z");
  const periodEnd = new Date(Date.parse(period.to + "T00:00:00Z") + 86_400_000);
  const [accounts, health, salesRead] = await Promise.all([
    view === "health" || view === "worklist" || view === "products" || view === "customers"
      ? Promise.resolve([])
      : storeAdPerformance({ storeId, from: period.from, to: period.to }),
    view === "health" || view === "overview" || view === "customers"
      ? storeDataHealth(storeId, now)
      : Promise.resolve([]),
    view === "overview"
      ? getNetSales(
          { from: periodStart, to: periodEnd },
          { storeId, currency: STORE_CURRENCY },
        ).then(
          (net) => ({ ok: true as const, net }),
          () => ({ ok: false as const }),
        )
      : Promise.resolve(null),
  ]);
  // Sales are complete only up to when the last order sync started.
  const ordersSyncedAt = health.find((h) => h.key === "orders")?.heldThrough ?? null;
  const sales: StoreSales = !ordersSyncedAt
    ? { kind: "not_synced" }
    : !salesRead || !salesRead.ok
      ? { kind: "unreadable" }
      : {
          kind: "value",
          amount: salesRead.net.netSales,
          orderCount: salesRead.net.orderCount,
          coverage: salesRead.net.coverage,
          syncedAt: ordersSyncedAt,
          periodEnd,
        };
  // Classifications (D-6) always judge the trailing 30 days ending yesterday,
  // whatever period is shown, so a label means the same on every visit.
  const classifications =
    view === "campaigns" ? await classifyStoreCampaigns(storeId, now, period, accounts) : null;
  const productItems =
    view === "products"
      ? await storeItemPerformance({ storeId, from: period.from, to: period.to }).catch(
          (error: unknown) => {
            console.warn("marketing-intelligence: product-item read failed", error);
            return null;
          },
        )
      : null;
  // Tier targets in force at the period's end, for the "By tier" table. A
  // failed read of targets or tiers withholds the table, never guessed.
  const tierTargets =
    view === "products" && productItems && !productItems.tooMany
      ? await storeTargetsInForce({ storeId, from: period.from, to: period.to }).catch(
          (error: unknown) => {
            console.warn("marketing-intelligence: tier targets read failed", error);
            return null;
          },
        )
      : null;
  const tierTable: TierTableData =
    view !== "products" || !productItems || productItems.tooMany
      ? null
      : !productItems.tiersRead
        ? { kind: "unread", what: "The approved tiers" }
        : tierTargets == null
          ? { kind: "unread", what: "The tier targets" }
          : {
              kind: "rows",
              rows: tierSummary(productItems.items, tierTargets, productItems),
              daysCovered: productItems.daysCovered,
              periodDays: productItems.periodDays,
            };
  // New and returning customers, and first-order cohorts (docs/49 §23).
  const customerStale =
    view === "customers" ? customersStaleReason(ordersSyncedAt, periodEnd) : null;
  const customerRead: CustomerRetentionRead | null =
    view === "customers" && ordersSyncedAt
      ? await readCustomerRetention({
          storeId,
          from: period.from,
          to: period.to,
          currency: STORE_CURRENCY,
          now,
          ordersSyncedAt,
        }).catch((error: unknown) => {
          console.warn("marketing-intelligence: customer read failed", error);
          return null;
        })
      : null;
  // The worklist always judges the trailing 30 days, whatever period is shown.
  const worklist = view === "worklist" ? await readWorklist(storeId, now) : null;
  const worklistFlash =
    view === "worklist"
      ? readFlash((await cookies()).get(WORKLIST_FLASH_COOKIE)?.value, one(params.m))
      : {};
  const canCreateTasks = user.permissions.includes(PERMISSIONS.TASKS_CREATE);
  // Media budgets for the period (docs/49 §15); a failed read is said so.
  const budgets: BudgetRow[] | null =
    view === "overview"
      ? await budgetsInForce({ storeId, from: period.from, to: period.to }).catch(() => null)
      : [];
  // Other marketing costs for the period (docs/49 §22); a failed read is said so.
  const expenses: ExpenseRow[] | null =
    view === "overview"
      ? await expensesInPeriod({ storeId, from: period.from, to: period.to }).catch(
          (error: unknown) => {
            console.warn("marketing-intelligence: marketing costs read failed", error);
            return null;
          },
        )
      : [];
  const platforms = accounts.map((account) => platformFigures(account, periodDays));
  const blended = storeBlended({ platforms, storeCurrency: STORE_CURRENCY, sales });
  const storeName = stores.find((s) => s.id === storeId)?.name ?? "Store";

  return (
    <div className="space-y-4">
      <PageHeader
        title="Marketing Intelligence"
        description="Whether marketing is producing profitable growth, from the figures the Command Center holds. Platform figures are each platform's own report."
        breadcrumb={`${storeName} • ${period.from} to ${period.to}${period.incomplete ? " (incomplete: includes today)" : ""}${period.note ? ` (${period.note})` : ""}`}
        actions={
          <div className="flex flex-wrap items-center gap-2">
            {canImport ? (
              <Link
                href="/marketing/intelligence/import"
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Import ad data
              </Link>
            ) : null}
            {canManageTargets ? (
              <Link
                href={`/marketing/intelligence/targets?store=${storeId}`}
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Targets
              </Link>
            ) : null}
            {canManageTargets ? (
              <Link
                href={`/marketing/intelligence/expenses?store=${storeId}`}
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Marketing costs
              </Link>
            ) : null}
            {canManageTargets ? (
              <Link
                href={`/marketing/intelligence/campaign-labels?store=${storeId}`}
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Labels
              </Link>
            ) : null}
            {canExport && view === "campaigns" ? (
              <a
                href={`/api/exports/marketing/campaigns?${new URLSearchParams({
                  store: storeId,
                  period: period.preset,
                  ...(period.preset === "custom" ? { from: period.from, to: period.to } : {}),
                }).toString()}`}
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Export CSV
              </a>
            ) : null}
            <Link
              href="/products/intelligence"
              className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Product Intelligence
            </Link>
          </div>
        }
      />

      <form
        method="get"
        className="flex flex-wrap items-end gap-3 rounded-lg border bg-card p-3 text-sm"
      >
        <input type="hidden" name="view" value={view} />
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Store</span>
          <select
            name="store"
            defaultValue={storeId}
            className="rounded-md border bg-background px-2 py-1.5"
          >
            {stores.map((store) => (
              <option key={store.id} value={store.id}>
                {store.name}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">Period</span>
          <select
            name="period"
            defaultValue={period.preset}
            className="rounded-md border bg-background px-2 py-1.5"
          >
            {Object.entries(PERIOD_PRESETS).map(([key, label]) => (
              <option key={key} value={key}>
                {label}
              </option>
            ))}
          </select>
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">From (custom)</span>
          <input
            type="date"
            name="from"
            defaultValue={period.from}
            className="rounded-md border bg-background px-2 py-1"
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="text-xs text-muted-foreground">To (custom)</span>
          <input
            type="date"
            name="to"
            defaultValue={period.to}
            className="rounded-md border bg-background px-2 py-1"
          />
        </label>
        <button
          type="submit"
          className="rounded-md bg-primary px-3 py-1.5 font-medium text-primary-foreground"
        >
          Show
        </button>
      </form>

      <nav className="flex flex-wrap gap-1 border-b" aria-label="Marketing Intelligence views">
        {(Object.keys(VIEWS) as View[]).map((key) => (
          <Link
            key={key}
            href={link({ view: key })}
            aria-current={key === view ? "page" : undefined}
            className={
              key === view
                ? "border-b-2 border-primary px-3 py-2 text-sm font-medium"
                : "px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
            }
          >
            {VIEWS[key]}
          </Link>
        ))}
      </nav>

      {view === "overview" ? (
        <Overview
          accounts={accounts}
          periodDays={periodDays}
          platforms={platforms}
          blended={blended}
          canImport={canImport}
          budgets={budgets}
          expenses={expenses}
          canManageTargets={canManageTargets}
          storeId={storeId}
          period={period}
        />
      ) : null}
      {view === "campaigns" ? (
        <Campaigns
          accounts={accounts}
          classifications={classifications ?? { read: false, byCampaign: new Map() }}
        />
      ) : null}
      {view === "products" ? (
        <>
          <TierTable data={tierTable} />
          <ProductItems data={productItems} storeId={storeId} canDecide={canManageTargets} />
        </>
      ) : null}
      {view === "customers" ? (
        <CustomersView read={customerRead} stale={customerStale} synced={ordersSyncedAt != null} />
      ) : null}
      {view === "worklist" && worklist ? (
        <Worklist
          storeId={storeId}
          data={worklist}
          flash={worklistFlash}
          canCreateTasks={canCreateTasks}
        />
      ) : null}
      {view === "health" ? <Health rows={health} /> : null}
    </div>
  );
}

async function readWorklist(storeId: string, now: Date) {
  const window = resolvePeriod({ period: "30d" }, now);
  try {
    const accounts = await storeAdPerformance({ storeId, from: window.from, to: window.to });
    const { read, byCampaign } = await classifyStoreCampaigns(storeId, now, window, accounts);
    const items = buildWorklist(accounts, byCampaign);
    const tasks = await openWorklistTasks(items.map((i) => i.key));
    return { window, read, accounts: accounts.length, items, tasks };
  } catch (error) {
    console.warn("marketing-intelligence: worklist read failed", error);
    return { window, read: false, accounts: 0, items: [] as WorklistItem[], tasks: new Map() };
  }
}

function CustomersView({
  read,
  stale,
  synced,
}: {
  read: CustomerRetentionRead | null;
  stale: ReturnType<typeof customersStaleReason>;
  synced: boolean;
}) {
  if (!synced) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          No successful order sync for this store yet, so there are no customer figures.
        </CardContent>
      </Card>
    );
  }
  if (!read) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          Customer figures could not be read just now. Reload the page to try again.
        </CardContent>
      </Card>
    );
  }
  const f = customerFigures(read.period, stale?.kind === "stale" ? stale.reason : null);
  const cohorts = cohortDisplay(read.cohorts);
  const pct = (share: number) => `${(share * 100).toFixed(1)}%`;
  return (
    <div className="space-y-4">
      <Card>
        <CardHeader>
          <CardTitle className="text-base">New and returning customers</CardTitle>
          <CardDescription>
            Customers with a sale order in the period: new when their first sale order falls in it,
            returning when it fell before. Guest checkouts count as customers, identified by email.
            From the store&apos;s synced orders; net sales exclude tax and shipping, after refunds.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <FigureTile
              label="Customers buying"
              definition="Distinct customers with a sale order in the period"
              figure={f.buyers}
              unit="count"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="New customers"
              definition="Customers whose first sale order is in the period"
              figure={f.newCustomers}
              unit="count"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Returning customers"
              definition="Customers whose first sale order was before the period"
              figure={f.returningCustomers}
              unit="count"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Returning share"
              definition="Returning ÷ (new + returning) customers"
              figure={f.returningShare}
              unit="percent"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Net sales, new customers"
              definition="Net sales of new customers' sale orders in the period"
              figure={f.newNetSales}
              unit="currency"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Net sales, returning customers"
              definition="Net sales of returning customers' sale orders in the period"
              figure={f.returningNetSales}
              unit="currency"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Per new customer"
              definition="Net sales of new customers ÷ new customers"
              figure={f.newNetPerCustomer}
              unit="currency"
              currency={STORE_CURRENCY}
            />
            <FigureTile
              label="Per returning customer"
              definition="Net sales of returning customers ÷ returning customers"
              figure={f.returningNetPerCustomer}
              unit="currency"
              currency={STORE_CURRENCY}
            />
          </div>
          {f.notes.length ? (
            <ul className="list-disc space-y-0.5 pl-5 text-xs text-muted-foreground">
              {f.notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          ) : null}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">First-order cohorts</CardTitle>
          <CardDescription>
            Customers grouped by the month of their first sale order (UTC), the last {COHORT_MONTHS}{" "}
            complete months whatever period is chosen, and how many ordered again within 90, 180 and
            365 days. A window is shown only once it has passed for the whole month, with orders
            synced to {read.knownThrough.toISOString().slice(0, 10)}; until then it reads &quot;Not
            yet&quot;. Net sales per customer run from the first order to today.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <div className="overflow-x-auto">
            <DataTable>
              <THead>
                <TR>
                  <TH>First order</TH>
                  <TH className="text-right">New customers</TH>
                  {REPEAT_WINDOWS.map((n) => (
                    <TH key={n} className="text-right">
                      Again in {n} days
                    </TH>
                  ))}
                  <TH className="text-right">Net sales per customer</TH>
                </TR>
              </THead>
              <TBody>
                {cohorts.map((c) => (
                  <TR key={c.month}>
                    <TD className="whitespace-nowrap tabular-nums">{c.month}</TD>
                    <TD className="text-right tabular-nums">{c.customers}</TD>
                    {REPEAT_WINDOWS.map((n) => {
                      const r = c.repeat[n];
                      return (
                        <TD key={n} className="text-right tabular-nums">
                          {r == null ? (
                            <span className="text-xs text-muted-foreground">
                              {c.customers === 0 ? "—" : "Not yet"}
                            </span>
                          ) : (
                            <>
                              {pct(r.share)}
                              <span className="block text-xs text-muted-foreground">{r.count}</span>
                            </>
                          )}
                        </TD>
                      );
                    })}
                    <TD className="text-right tabular-nums">
                      {"withheld" in c.netPerCustomer ? (
                        <span className="text-xs text-muted-foreground">
                          {c.netPerCustomer.withheld}
                        </span>
                      ) : (
                        <>
                          {formatCurrency(c.netPerCustomer.value, STORE_CURRENCY)}
                          {c.netPerCustomer.coverage < 1 ? (
                            <span className="block text-xs text-muted-foreground">
                              {(c.netPerCustomer.coverage * 100).toFixed(0)}% of orders measured
                            </span>
                          ) : null}
                        </>
                      )}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </DataTable>
          </div>
        </CardContent>
      </Card>
    </div>
  );
}

function BrandSplitCard({
  accounts,
  periodDays,
}: {
  accounts: Awaited<ReturnType<typeof storeAdPerformance>>;
  periodDays: number;
}) {
  const rows = brandSplit(accounts, STORE_CURRENCY, periodDays);
  const unknown = rows.find((r) => r.brandClass === "unknown");
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Brand and non-brand</CardTitle>
        <CardDescription>
          Spend and platform-reported ROAS by campaign label, for accounts in {STORE_CURRENCY}.
          Brand campaigns mostly reach people already looking for the store, so their ROAS runs
          high; non-brand shows what advertising finds.
          {unknown
            ? ` ${unknown.campaigns} campaign${unknown.campaigns === 1 ? " is" : "s are"} not labelled yet.`
            : ""}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No campaigns in {STORE_CURRENCY}.</p>
        ) : (
          <DataTable>
            <THead>
              <TR>
                <TH>Label</TH>
                <TH className="text-right">Campaigns</TH>
                <TH className="text-right">Spend</TH>
                <TH className="text-right">ROAS (platform-reported)</TH>
              </TR>
            </THead>
            <TBody>
              {rows.map((r) => {
                const spend = shownFigure(r.spend, "currency", STORE_CURRENCY);
                const roasShown = shownFigure(r.roas, "multiple", STORE_CURRENCY);
                return (
                  <TR key={r.brandClass}>
                    <TD>{BRAND_CLASSES[r.brandClass]}</TD>
                    <TD className="text-right tabular-nums">{r.campaigns}</TD>
                    <TD className="text-right tabular-nums">{spend.text}</TD>
                    <TD
                      className={
                        roasShown.available
                          ? "text-right tabular-nums"
                          : "text-right text-xs text-muted-foreground"
                      }
                    >
                      {roasShown.text}
                    </TD>
                  </TR>
                );
              })}
            </TBody>
          </DataTable>
        )}
      </CardContent>
    </Card>
  );
}

type TierTableData =
  | null
  | { kind: "unread"; what: string }
  | {
      kind: "rows";
      rows: ReturnType<typeof tierSummary>;
      daysCovered: number;
      periodDays: number;
    };

function TierTable({ data }: { data: TierTableData }) {
  if (!data) return null;
  if (data.kind === "unread") {
    return (
      <Card>
        <CardHeader>
          <CardTitle className="text-base">By tier</CardTitle>
          <CardDescription>
            {data.what} could not be read, so the tier view is withheld. Reload the page to try
            again.
          </CardDescription>
        </CardHeader>
      </Card>
    );
  }
  const { rows, daysCovered, periodDays } = data;
  if (rows.length === 0) return null;
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">By tier</CardTitle>
        <CardDescription>
          Matched advertised products grouped by their approved tier, per currency, against the
          tier&apos;s target ROAS and break-even ROAS on the targets page. ROAS is
          platform-reported; a verdict needs every day&apos;s conversion value, at least{" "}
          {CLASSIFICATION_RULES.minConversions} conversions and product-item imports for every day
          of the period ({daysCovered} of {periodDays} days imported). Recommendation only.
        </CardDescription>
      </CardHeader>
      <CardContent>
        <DataTable>
          <THead>
            <TR>
              <TH>Tier</TH>
              <TH className="text-right">Products</TH>
              <TH className="text-right">Spend</TH>
              <TH className="text-right">ROAS</TH>
              <TH className="text-right">Target / break-even</TH>
              <TH>Verdict</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((r) => (
              <TR key={`${r.tier ?? "none"}|${r.currency}`}>
                <TD>{r.tier ? TIERS[r.tier].label : "No approved tier"}</TD>
                <TD className="text-right tabular-nums">{r.products}</TD>
                <TD className="text-right tabular-nums">{formatCurrency(r.spend, r.currency)}</TD>
                <TD className="text-right tabular-nums">
                  {r.roas == null ? "Unknown" : `${r.roas.toFixed(2)}x`}
                </TD>
                <TD className="text-right text-xs tabular-nums">
                  {r.targetRoas ? `${r.targetRoas}x` : "—"} /{" "}
                  {r.breakEvenRoas ? `${r.breakEvenRoas}x` : "—"}
                </TD>
                <TD className="text-xs">{TIER_VERDICT_LABEL[r.verdict]}</TD>
              </TR>
            ))}
          </TBody>
        </DataTable>
      </CardContent>
    </Card>
  );
}

const ITEM_MATCH_LABEL: Record<string, string> = {
  mapping: "by a confirmed mapping",
  sku: "by SKU",
  variant_id: "by product and variant id (checked)",
};
const ITEMS_SHOWN = 200;

function ProductItems({
  data,
  storeId,
  canDecide,
}: {
  data: Awaited<ReturnType<typeof storeItemPerformance>> | null;
  storeId: string;
  canDecide: boolean;
}) {
  if (!data) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          Product-item figures could not be read just now.
        </CardContent>
      </Card>
    );
  }
  if (data.tooMany) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          Too many product-item rows for this period. Choose a shorter period.
        </CardContent>
      </Card>
    );
  }
  const spendByCurrency = new Map<string, { total: number; matched: number }>();
  for (const item of data.items) {
    const held = spendByCurrency.get(item.currency) ?? { total: 0, matched: 0 };
    // An item a person recorded as not a store product leaves the share.
    if (item.match.kind === "dismissed") continue;
    held.total += item.spend;
    if (item.match.kind === "matched") held.matched += item.spend;
    spendByCurrency.set(item.currency, held);
  }
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Advertised products</CardTitle>
        <CardDescription>
          Shopping and Performance Max figures by product item, from product-item imports. They are
          a breakdown of campaign spend, never added to it. Each item is matched to a product by a
          confirmed mapping, its SKU, or the store&apos;s product and variant ids (checked); an
          unmatched or ambiguous item is shown as such, and a bare product id is only a suggestion.
          ROAS is platform-reported. Product-item imports cover {data.daysCovered} of the
          period&apos;s {data.periodDays} days.
          {canDecide ? (
            <>
              {" "}
              <Link
                href={`/marketing/intelligence/item-mappings?store=${storeId}`}
                className="underline"
              >
                Place unmatched items
              </Link>
              .
            </>
          ) : null}
          {[...spendByCurrency].map(([currency, s]) =>
            s.total > 0
              ? ` ${Math.round((s.matched / s.total) * 100)}% of ${currency} item spend is matched to a product.`
              : "",
          )}
        </CardDescription>
      </CardHeader>
      <CardContent>
        {data.items.length === 0 ? (
          <p className="text-sm text-muted-foreground">
            No product-item figures for this period. Import a Shopping or Performance Max report
            that includes the Item ID column.
          </p>
        ) : (
          <>
            <DataTable>
              <THead>
                <TR>
                  <TH>Product</TH>
                  <TH>Platform</TH>
                  <TH className="text-right">Spend</TH>
                  <TH className="text-right">Conv. value</TH>
                  <TH className="text-right">ROAS</TH>
                  <TH className="text-right">Item-days</TH>
                </TR>
              </THead>
              <TBody>
                {data.items.slice(0, ITEMS_SHOWN).map((item) => {
                  const roasText =
                    item.conversionValue == null
                      ? "Unknown"
                      : item.daysWithValue < item.days
                        ? "Partial days"
                        : item.spend > 0
                          ? `${(item.conversionValue / item.spend).toFixed(2)}x`
                          : "N/A";
                  return (
                    <TR key={`${item.platform}|${item.currency}|${item.itemId}`}>
                      <TD className="[overflow-wrap:anywhere]">
                        {item.product && item.match.kind === "suggested" ? (
                          <>
                            <span className="font-medium">Item {item.itemId}</span>
                            <span className="block text-xs text-muted-foreground">
                              Suggested (by product id, not confirmed):{" "}
                              <Link href={`/products/${item.product.id}`} className="underline">
                                {item.product.name}
                              </Link>
                            </span>
                          </>
                        ) : item.product ? (
                          <>
                            <Link
                              href={`/products/${item.product.id}`}
                              className="font-medium hover:underline"
                            >
                              {item.product.name}
                            </Link>
                            <span className="block text-xs text-muted-foreground">
                              {item.product.removed ? "Removed from the store · " : ""}
                              {item.product.tier ? `Tier ${item.product.tier} · ` : ""}
                              item {item.itemId}, matched{" "}
                              {item.match.kind === "matched"
                                ? ITEM_MATCH_LABEL[item.match.method]
                                : ""}
                            </span>
                          </>
                        ) : (
                          <>
                            <span className="font-medium">Item {item.itemId}</span>
                            <span className="block text-xs text-muted-foreground">
                              {item.match.kind === "ambiguous"
                                ? `Ambiguous: ${item.match.candidates} products match`
                                : item.match.kind === "dismissed"
                                  ? "Not a store product (reviewed)"
                                  : "Not matched to a product"}
                            </span>
                          </>
                        )}
                      </TD>
                      <TD className="text-xs">
                        {PLATFORM_LABEL[item.platform] ?? item.platform} ({item.currency})
                      </TD>
                      <TD className="text-right tabular-nums">
                        {formatCurrency(item.spend, item.currency)}
                      </TD>
                      <TD className="text-right tabular-nums">
                        {item.conversionValue == null
                          ? "Unknown"
                          : formatCurrency(item.conversionValue, item.currency)}
                      </TD>
                      <TD className="text-right tabular-nums">{roasText}</TD>
                      <TD className="text-right tabular-nums">{item.days}</TD>
                    </TR>
                  );
                })}
              </TBody>
            </DataTable>
            {data.items.length > ITEMS_SHOWN ? (
              <p className="mt-2 text-xs text-muted-foreground">
                Showing the {ITEMS_SHOWN} items with the most spend of {data.items.length}.
              </p>
            ) : null}
          </>
        )}
      </CardContent>
    </Card>
  );
}

function Worklist({
  storeId,
  data,
  flash,
  canCreateTasks,
}: {
  storeId: string;
  data: Awaited<ReturnType<typeof readWorklist>>;
  flash: { ok?: string; error?: string };
  canCreateTasks: boolean;
}) {
  return (
    <div className="space-y-3">
      {flash.error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {flash.error}
        </p>
      ) : null}
      {flash.ok ? (
        <p role="status" className="rounded-md border bg-muted/40 p-3 text-sm">
          {flash.ok}
        </p>
      ) : null}
      <Card>
        <CardHeader>
          <CardTitle className="text-base">Campaigns to look at</CardTitle>
          <CardDescription>
            From the classifications over {data.window.from} to {data.window.to}, whatever period is
            chosen above: wasted spend and below break-even first, then below target, then scale
            candidates, each by spend. Suggestions only; nothing here changes an ad account. A task
            records who will look and when.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!data.read ? (
            <p className="text-sm text-muted-foreground">
              The last 30 days could not be read just now. Try again shortly.
            </p>
          ) : data.accounts === 0 ? (
            <p className="text-sm text-muted-foreground">
              No advertising account is recorded for this store, so there is nothing to judge yet.
            </p>
          ) : data.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No campaign calls for attention on the last 30 days. Campaigns with too little data,
              no target, or incomplete imports are not judged; the campaigns view says which.
            </p>
          ) : (
            <ul className="divide-y">
              {data.items.map((item) => {
                const task = data.tasks.get(item.key);
                return (
                  <li
                    key={item.key}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-start"
                  >
                    <div className="min-w-0 flex-1">
                      <p className="text-sm font-medium [overflow-wrap:anywhere]">
                        <span
                          className={`mr-2 inline-block rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${CLASSIFICATION_TONE[item.classification.kind]}`}
                        >
                          {item.classification.label}
                        </span>
                        {item.campaignName}
                      </p>
                      <p className="mt-0.5 text-xs text-muted-foreground [overflow-wrap:anywhere]">
                        {item.accountLabel} • spend{" "}
                        {item.spend == null ? "unknown" : formatCurrency(item.spend, item.currency)}{" "}
                        • {item.classification.reason}
                      </p>
                      <p className="mt-1 text-sm">{item.nextStep}</p>
                    </div>
                    <div className="shrink-0">
                      {task ? (
                        <Link href={`/tasks/${task.id}`} className="text-sm underline">
                          Task open
                        </Link>
                      ) : canCreateTasks ? (
                        <form action={createWorklistTaskAction}>
                          <input type="hidden" name="storeId" value={storeId} />
                          <input type="hidden" name="key" value={item.key} />
                          <PendingSubmitButton
                            pendingLabel="Creating…"
                            className="rounded-md border px-2 py-1 text-xs"
                            ariaLabel={`Create a task for ${item.campaignName}`}
                          >
                            Create task
                          </PendingSubmitButton>
                        </form>
                      ) : null}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>
    </div>
  );
}

/** The budget and spend-vs-budget tiles for one scope (docs/49 §15). */
function budgetTiles(
  budgets: BudgetRow[] | null,
  target: { scope: "store" | "channel"; scopeRef: string | null; currency: string },
  period: { from: string; to: string },
  spend: Figure,
): { budget: Figure; used: Figure } {
  if (!budgets) {
    const unread = missing("Budgets could not be read just now");
    return { budget: unread, used: unread };
  }
  const found = budgetForPeriod(budgets, target, period.from, period.to);
  if (found.daysCovered === 0) {
    // A budget for this scope in another currency is named, never called unset.
    const other = [
      ...new Set(
        budgets
          .filter(
            (b) =>
              b.scope === target.scope &&
              (b.scopeRef ?? null) === target.scopeRef &&
              b.currency?.toUpperCase() !== target.currency.toUpperCase(),
          )
          .map((b) => b.currency?.toUpperCase()),
      ),
    ];
    if (other.length) {
      const elsewhere = missing(
        `A budget is set in ${other.join(", ")}; spend here is compared in ${target.currency} only`,
      );
      return { budget: elsewhere, used: elsewhere };
    }
  }
  return budgetFigures(found, spend);
}

const withNote = (figure: Figure, note: string): Figure =>
  figure.kind === "value" ? { ...figure, notes: [...figure.notes, note] } : figure;

function Overview({
  accounts,
  periodDays,
  platforms,
  blended,
  canImport,
  budgets,
  expenses,
  canManageTargets,
  storeId,
  period,
}: {
  accounts: Awaited<ReturnType<typeof storeAdPerformance>>;
  periodDays: number;
  platforms: PlatformFigures[];
  blended: ReturnType<typeof storeBlended>;
  canImport: boolean;
  budgets: BudgetRow[] | null;
  expenses: ExpenseRow[] | null;
  canManageTargets: boolean;
  storeId: string;
  period: { from: string; to: string };
}) {
  const otherMarketing: Figure =
    expenses == null
      ? missing("Marketing costs could not be read just now")
      : otherMarketingFigure(expenses, { ...period, currency: STORE_CURRENCY });
  const allIn = allInMarketing({
    mediaSpend: blended.spend,
    otherMarketing,
    netSales: blended.sales,
    tacos: blended.tacos,
    excludedCurrencies: blended.excludedCurrencies,
  });
  const storeBudgetRaw = budgetTiles(
    budgets,
    { scope: "store", scopeRef: null, currency: STORE_CURRENCY },
    period,
    blended.spend,
  );
  const storeBudget = blended.excludedCurrencies.length
    ? {
        ...storeBudgetRaw,
        used: withNote(
          storeBudgetRaw.used,
          `Spend from accounts in ${blended.excludedCurrencies.join(", ")} is not included`,
        ),
      }
    : storeBudgetRaw;
  // A platform budget is compared with all of that platform's accounts in its
  // currency, added together, not one account's spend.
  const platformSpend = new Map<string, { spend: Figure; accounts: number }>();
  for (const p of platforms) {
    const key = `${p.platform}|${p.currency.toUpperCase()}`;
    if (platformSpend.has(key)) continue;
    const group = platforms.filter(
      (q) => q.platform === p.platform && q.currency.toUpperCase() === p.currency.toUpperCase(),
    );
    platformSpend.set(key, {
      spend: sumInOneCurrency(group.map((q) => ({ currency: q.currency, figure: q.spend }))).figure,
      accounts: group.length,
    });
  }
  return (
    <div className="space-y-4">
      {platforms.length === 0 ? (
        <Card>
          <CardContent className="py-4 text-sm text-muted-foreground">
            No advertising figures yet: no platform is connected and no export has been imported for
            this store.{" "}
            {canImport ? (
              <Link href="/marketing/intelligence/import" className="underline">
                Import a campaign export
              </Link>
            ) : (
              "Someone with integration access can import a campaign export."
            )}{" "}
            Data Health shows what each source holds.
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Store-wide efficiency</CardTitle>
          <CardDescription>
            Spend from accounts in {STORE_CURRENCY} only
            {blended.excludedCurrencies.length
              ? ` (accounts in ${blended.excludedCurrencies.join(", ")} are shown below, never added)`
              : ""}
            , against the store&apos;s own net sales for the same days.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FigureTile
            label={METRICS.ad_spend.label}
            definition={METRICS.ad_spend.formula}
            figure={blended.spend}
            unit="currency"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label={STORE_RATIO_LABELS.sales.label}
            definition={STORE_RATIO_LABELS.sales.definition}
            figure={blended.sales}
            unit="currency"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label={STORE_RATIO_LABELS.tacos.label}
            definition={STORE_RATIO_LABELS.tacos.definition}
            figure={blended.tacos}
            unit="percent"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label={STORE_RATIO_LABELS.mer.label}
            definition={STORE_RATIO_LABELS.mer.definition}
            figure={blended.mer}
            unit="multiple"
            currency={STORE_CURRENCY}
          />
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">All marketing costs</CardTitle>
          <CardDescription>
            Costs other than advertising spend (agency fees, creative, tools) in {STORE_CURRENCY},
            entered on the marketing costs page and counted pro rata by day, added to the spend
            above. Withheld until every day of the period is confirmed complete, so a missing
            invoice never reads as a lower cost.
            {canManageTargets ? (
              <>
                {" "}
                <Link
                  href={`/marketing/intelligence/expenses?store=${storeId}`}
                  className="underline"
                >
                  Enter marketing costs
                </Link>
              </>
            ) : null}
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FigureTile
            label="Other marketing costs"
            definition="Agency, creative, tools and other marketing costs for the period, pro rata by day"
            figure={otherMarketing}
            unit="currency"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label="All-in marketing"
            definition="Advertising spend plus other marketing costs for the same days"
            figure={allIn.total}
            unit="currency"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label={METRICS.marketing_cost_ratio.label}
            definition="All-in marketing ÷ net sales for the same days"
            figure={allIn.ratio}
            unit="percent"
            currency={STORE_CURRENCY}
          />
        </CardContent>
      </Card>

      {accounts.length ? <BrandSplitCard accounts={accounts} periodDays={periodDays} /> : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Media budget</CardTitle>
          <CardDescription>
            The store-wide budget set on the targets page, pro rata by day for the period, against
            spend from accounts in {STORE_CURRENCY}. Platform budgets are on each platform below.
          </CardDescription>
        </CardHeader>
        <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <FigureTile
            label="Budget for the period"
            definition="Each budget's amount times the share of its days that fall in the period"
            figure={storeBudget.budget}
            unit="currency"
            currency={STORE_CURRENCY}
          />
          <FigureTile
            label="Spend vs budget"
            definition="Spend ÷ budget for the same days"
            figure={storeBudget.used}
            unit="percent"
            currency={STORE_CURRENCY}
          />
        </CardContent>
      </Card>

      {platforms.map((p) => {
        const combined = platformSpend.get(`${p.platform}|${p.currency.toUpperCase()}`)!;
        const rawPlatformBudget = budgetTiles(
          budgets,
          { scope: "channel", scopeRef: p.platform, currency: p.currency },
          period,
          combined.spend,
        );
        const platformBudget =
          combined.accounts > 1
            ? {
                ...rawPlatformBudget,
                used: withNote(
                  rawPlatformBudget.used,
                  `Spend of all ${combined.accounts} accounts on this platform in ${p.currency}`,
                ),
              }
            : rawPlatformBudget;
        return (
          <Card key={p.adAccountId}>
            <CardHeader>
              <CardTitle className="text-base">{p.label}</CardTitle>
              <CardDescription>
                In {p.currency}. Conversions and their value are this platform&apos;s own report
                under its attribution; ROAS and ACoS here are platform-reported.
                {p.firstDate ? ` Days held: ${p.firstDate} to ${p.lastDate}.` : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
              <FigureTile
                label="Spend"
                definition={METRICS.ad_spend.formula}
                figure={p.spend}
                unit="currency"
                currency={p.currency}
              />
              <FigureTile
                label="Reported conversion value"
                definition={METRICS.attributed_sales.formula}
                figure={p.conversionValue}
                unit="currency"
                currency={p.currency}
              />
              <FigureTile
                label="ROAS (platform-reported)"
                definition={METRICS.roas.formula}
                figure={p.roas}
                unit="multiple"
                currency={p.currency}
              />
              <FigureTile
                label="ACoS (platform-reported)"
                definition={METRICS.acos.formula}
                figure={p.acos}
                unit="percent"
                currency={p.currency}
              />
              <FigureTile
                label="Reported conversions"
                definition="Conversions the platform reports"
                figure={p.conversions}
                unit="count"
                currency={p.currency}
              />
              <FigureTile
                label="Cost per reported conversion"
                definition={METRICS.cost_per_purchase.formula}
                figure={p.costPerConversion}
                unit="currency"
                currency={p.currency}
              />
              <FigureTile
                label={METRICS.ctr.label}
                definition={METRICS.ctr.formula}
                figure={p.ctr}
                unit="percent"
                currency={p.currency}
              />
              <FigureTile
                label={METRICS.cpc.label}
                definition={METRICS.cpc.formula}
                figure={p.cpc}
                unit="currency"
                currency={p.currency}
              />
              <FigureTile
                label="Platform budget for the period"
                definition="This platform's budget on the targets page, pro rata by day, in its currency"
                figure={platformBudget.budget}
                unit="currency"
                currency={p.currency}
              />
              <FigureTile
                label="Spend vs platform budget"
                definition="This platform's spend ÷ its budget for the same days"
                figure={platformBudget.used}
                unit="percent"
                currency={p.currency}
              />
            </CardContent>
          </Card>
        );
      })}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Not yet available</CardTitle>
        </CardHeader>
        <CardContent className="space-y-1 text-sm text-muted-foreground">
          <p>
            Contribution after advertising and marketing: needs product costs beyond today&apos;s
            coverage and direct selling costs (docs/48 D-2, D-3).
          </p>
          <p>
            De-duplicated paid revenue across platforms: needs an approved attribution policy
            (D-11); each platform is shown on its own.
          </p>
          <p>
            New-customer acquisition cost: needs new customers attributed on a consistent basis.
          </p>
          <p>Incremental marketing ROI: not measured; needs a controlled test.</p>
          <p>
            Product-level paid figures, Search Console and Merchant Center: later stages (docs/49,
            MI-03).
          </p>
          <details className="pt-2">
            <summary className="cursor-pointer text-foreground">Definitions</summary>
            <dl className="mt-2 grid gap-x-4 gap-y-1 sm:grid-cols-[max-content_1fr]">
              {[
                STORE_RATIO_LABELS.sales,
                STORE_RATIO_LABELS.tacos,
                STORE_RATIO_LABELS.mer,
                { label: "ROAS (platform-reported)", definition: METRICS.roas.formula },
                { label: "ACoS (platform-reported)", definition: METRICS.acos.formula },
                { label: METRICS.ctr.label, definition: METRICS.ctr.formula },
                { label: METRICS.cpc.label, definition: METRICS.cpc.formula },
                {
                  label: "Cost per reported conversion",
                  definition: METRICS.cost_per_purchase.formula,
                },
              ].map((d) => (
                <div key={d.label} className="contents">
                  <dt className="font-medium text-foreground">{d.label}</dt>
                  <dd>{d.definition}</dd>
                </div>
              ))}
            </dl>
          </details>
        </CardContent>
      </Card>
    </div>
  );
}

function Campaigns({
  accounts,
  classifications,
}: {
  accounts: Awaited<ReturnType<typeof storeAdPerformance>>;
  classifications: { read: boolean; byCampaign: Map<string, Classification> };
}) {
  if (accounts.length === 0) {
    return (
      <Card>
        <CardContent className="py-4 text-sm text-muted-foreground">
          No advertising account is recorded for this store.
        </CardContent>
      </Card>
    );
  }
  const money = (value: number | null, currency: string) =>
    value == null ? "Unknown" : formatCurrency(value, currency);
  return (
    <div className="space-y-4">
      {accounts.map((account) => (
        <Card key={account.adAccountId}>
          <CardHeader>
            <CardTitle className="text-base">
              {PLATFORM_LABEL[account.platform] ?? account.platform}{" "}
              {account.name ?? account.externalId}
            </CardTitle>
            <CardDescription>
              Amounts in {account.currency}. Conversions: the platform&apos;s reported total
              {account.conversionBasis.filter((b) => b !== "reported_total").length
                ? `; actions also imported: ${account.conversionBasis.filter((b) => b !== "reported_total").join(", ")}`
                : ""}
              . ROAS is conversion value over spend, platform-reported. The classification judges
              each campaign over the trailing {CLASSIFICATION_RULES.windowDays} days whatever period
              is shown; it recommends only and changes nothing in the ad account.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {account.campaigns.length === 0 ? (
              <p className="text-sm text-muted-foreground">No imported days in the period.</p>
            ) : (
              <div className="overflow-x-auto">
                <DataTable>
                  <THead>
                    <TR>
                      <TH>Campaign</TH>
                      <TH>Type</TH>
                      <TH>Brand</TH>
                      <TH className="text-right">Spend</TH>
                      <TH className="text-right">Impressions</TH>
                      <TH className="text-right">Clicks</TH>
                      <TH className="text-right">CTR</TH>
                      <TH className="text-right">CPC</TH>
                      <TH className="text-right">Conversions</TH>
                      <TH className="text-right">Conv. value</TH>
                      <TH className="text-right">ROAS</TH>
                      <TH className="text-right">Days</TH>
                      <TH>Classification (last {CLASSIFICATION_RULES.windowDays} days)</TH>
                    </TR>
                  </THead>
                  <TBody>
                    {account.campaigns.map((c) => {
                      const ratios = campaignRatios(c);
                      const shown = (
                        v: number | "partial" | null,
                        format: (n: number) => string,
                      ) => (v === "partial" ? "Partial days" : v == null ? "N/A" : format(v));
                      const ctr = shown(ratios.ctr, (n) => `${(n * 100).toFixed(2)}%`);
                      const cpc = shown(ratios.cpc, (n) => formatCurrency(n, account.currency));
                      const roas = shown(ratios.roas, (n) => `${n.toFixed(2)}x`);
                      const partialClicks = c.daysWithClicks < c.days;
                      return (
                        <TR key={c.adCampaignId}>
                          <TD>
                            <span className="font-medium">{c.name}</span>
                            <span className="block text-xs text-muted-foreground">
                              {c.externalId}
                              {c.status ? ` • ${c.status}` : ""}
                            </span>
                          </TD>
                          <TD>{c.campaignType ?? "—"}</TD>
                          <TD>
                            {c.brandClass === "unknown"
                              ? "Unknown"
                              : c.brandClass.replace("_", "-")}
                          </TD>
                          <TD className="text-right tabular-nums">
                            {money(c.spend, account.currency)}
                          </TD>
                          <TD className="text-right tabular-nums">
                            {c.impressions?.toLocaleString() ?? "Unknown"}
                          </TD>
                          <TD className="text-right tabular-nums">
                            {c.clicks?.toLocaleString() ?? "Unknown"}
                            {partialClicks && c.clicks != null ? (
                              <span className="block text-[11px] text-muted-foreground">
                                {c.daysWithClicks} of {c.days} days
                              </span>
                            ) : null}
                          </TD>
                          <TD className="text-right tabular-nums">{ctr}</TD>
                          <TD className="text-right tabular-nums">{cpc}</TD>
                          <TD className="text-right tabular-nums">
                            {c.conversions?.toLocaleString() ?? "Unknown"}
                          </TD>
                          <TD className="text-right tabular-nums">
                            {money(c.conversionValue, account.currency)}
                          </TD>
                          <TD className="text-right tabular-nums">{roas}</TD>
                          <TD className="text-right tabular-nums">{c.days}</TD>
                          <TD className="min-w-48">
                            <ClassificationCell
                              value={
                                classifications.byCampaign.get(c.adCampaignId) ?? {
                                  kind: "not_classified",
                                  label: "Not classified",
                                  reason: classifications.read
                                    ? `No activity in the last ${CLASSIFICATION_RULES.windowDays} days`
                                    : `The last ${CLASSIFICATION_RULES.windowDays} days could not be read just now`,
                                }
                              }
                            />
                          </TD>
                        </TR>
                      );
                    })}
                  </TBody>
                </DataTable>
              </div>
            )}
          </CardContent>
        </Card>
      ))}
    </div>
  );
}

const CLASSIFICATION_TONE: Record<Classification["kind"], string> = {
  wasted_spend: "bg-red-50 text-red-800 ring-red-200",
  below_break_even: "bg-red-50 text-red-800 ring-red-200",
  below_target: "bg-amber-50 text-amber-800 ring-amber-200",
  on_track: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  scale_candidate: "bg-emerald-50 text-emerald-800 ring-emerald-200",
  insufficient_data: "bg-muted text-muted-foreground ring-border",
  no_target: "bg-muted text-muted-foreground ring-border",
  not_classified: "bg-muted text-muted-foreground ring-border",
};

function ClassificationCell({ value }: { value: Classification }) {
  return (
    <div>
      <span
        className={`inline-block rounded px-1.5 py-0.5 text-xs font-medium ring-1 ring-inset ${CLASSIFICATION_TONE[value.kind]}`}
      >
        {value.label}
      </span>
      <span className="mt-0.5 block text-[11px] leading-snug text-muted-foreground">
        {value.reason}
      </span>
    </div>
  );
}

function Health({ rows }: { rows: Awaited<ReturnType<typeof storeDataHealth>> }) {
  return (
    <Card>
      <CardHeader>
        <CardTitle className="text-base">Data Health</CardTitle>
        <CardDescription>
          What each source holds for this store. A source with nothing is not connected or has no
          data; it is never counted as zero. Product cost coverage is on Product Intelligence&apos;s
          Data sources.
        </CardDescription>
      </CardHeader>
      <CardContent className="overflow-x-auto">
        <DataTable>
          <THead>
            <TR>
              <TH>Source</TH>
              <TH>State</TH>
              <TH>Days held</TH>
              <TH>Last success</TH>
              <TH>Detail</TH>
            </TR>
          </THead>
          <TBody>
            {rows.map((row) => (
              <TR key={row.key}>
                <TD className="font-medium">{row.label}</TD>
                <TD>
                  <Badge variant={HEALTH_TONE[row.state]}>{HEALTH_LABEL[row.state]}</Badge>
                </TD>
                <TD className="tabular-nums">{row.from ? `${row.from} to ${row.to}` : "—"}</TD>
                <TD className="tabular-nums">
                  {row.lastSuccess
                    ? row.lastSuccess.toISOString().slice(0, 16).replace("T", " ") + " UTC"
                    : "—"}
                </TD>
                <TD className="text-xs text-muted-foreground">{row.detail}</TD>
              </TR>
            ))}
          </TBody>
        </DataTable>
      </CardContent>
    </Card>
  );
}
