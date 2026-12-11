import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatCurrency, formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import { recentMonths } from "@/lib/month-range";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";
import {
  getCommercialPack,
  type ComparisonSales,
  type Figure,
  type ReconciliationCheck,
  type SalesSection,
  type StorePack,
} from "@/server/services/reports/commercial-pack";
import { requirePermission, userHasPermission } from "@/server/permissions";

import { FilePackForm } from "./file-pack-form";

export const metadata = { title: "Commercial pack" };
export const dynamic = "force-dynamic";

/** Every caller passes UTC until DAT-POL-5 is decided (RPT-01 §1.1). */
const TIMEZONE = "UTC" as const;

type SearchParams = { month?: string; store?: string };

const CLASS_LABEL: Record<Figure["class"], string> = {
  measured: "Measured",
  derived: "Derived",
  estimated: "Estimated",
  inferred: "Inferred",
  missing: "Missing",
};

function Money({ f, currency }: { f: Figure; currency: string }) {
  if (f.value == null) return <span className="text-muted-foreground">not connected</span>;
  return (
    <span className="tabular-nums">
      {currency === "mixed" ? formatNumber(f.value) : formatCurrency(f.value, currency)}
    </span>
  );
}

function Count({ f }: { f: Figure }) {
  if (f.value == null) return <span className="text-muted-foreground">not connected</span>;
  return <span className="tabular-nums">{formatNumber(f.value)}</span>;
}

function Pct({ f }: { f: Figure }) {
  if (f.value == null) return <span className="text-muted-foreground">not connected</span>;
  return <span className="tabular-nums">{formatPercent(f.value, 1)}</span>;
}

function ClassBadge({ f }: { f: Figure }) {
  const variant =
    f.class === "measured" ? "secondary" : f.class === "missing" ? "outline" : "warning";
  return (
    <span className="inline-flex flex-wrap items-center gap-1">
      <Badge variant={variant}>{CLASS_LABEL[f.class]}</Badge>
      {f.coverage != null && (
        <span className="text-xs text-muted-foreground">
          coverage {formatPercent(f.coverage, 0)}
        </span>
      )}
      {f.note && <span className="text-xs text-muted-foreground">{f.note}</span>}
    </span>
  );
}

type Row = {
  label: string;
  f: Figure;
  kind: "money" | "count" | "pct";
  prior?: Figure | null;
  lastYear?: Figure | null;
};

function FigureTable({
  rows,
  currency,
  compare,
}: {
  rows: Row[];
  currency: string;
  compare?: boolean;
}) {
  const cell = (f: Figure | null | undefined, kind: Row["kind"]) => {
    if (!f) return <span className="text-muted-foreground">—</span>;
    if (kind === "money") return <Money f={f} currency={currency} />;
    if (kind === "pct") return <Pct f={f} />;
    return <Count f={f} />;
  };
  return (
    <DataTable>
      <THead>
        <TR>
          <TH>Figure</TH>
          <TH align="right">This month</TH>
          {compare && <TH align="right">Prior month</TH>}
          {compare && <TH align="right">Same month last year</TH>}
          <TH>Basis</TH>
        </TR>
      </THead>
      <TBody>
        {rows.map((r) => (
          <TR key={r.label}>
            <TD className="whitespace-nowrap">{r.label}</TD>
            <TD align="right">{cell(r.f, r.kind)}</TD>
            {compare && <TD align="right">{cell(r.prior, r.kind)}</TD>}
            {compare && <TD align="right">{cell(r.lastYear, r.kind)}</TD>}
            <TD>
              <ClassBadge f={r.f} />
            </TD>
          </TR>
        ))}
      </TBody>
    </DataTable>
  );
}

function salesRows(
  s: SalesSection,
  prior: ComparisonSales | null,
  ly: ComparisonSales | null,
): Row[] {
  const pick = (c: ComparisonSales | null, k: keyof ComparisonSales) =>
    c ? (c[k] as Figure) : null;
  return [
    {
      label: "Sale orders",
      f: s.orders,
      kind: "count",
      prior: pick(prior, "orders"),
      lastYear: pick(ly, "orders"),
    },
    {
      label: "Gross sales (inc tax, incl. shipping)",
      f: s.grossSales,
      kind: "money",
      prior: pick(prior, "grossSales"),
      lastYear: pick(ly, "grossSales"),
    },
    {
      label: "Product sales (inc tax)",
      f: s.productSales,
      kind: "money",
      prior: pick(prior, "productSales"),
      lastYear: pick(ly, "productSales"),
    },
    { label: "Discounts", f: s.discounts, kind: "money" },
    { label: "Shipping charged", f: s.shipping, kind: "money" },
    { label: "Tax", f: s.tax, kind: "money" },
    {
      label: "Partial refunds on sale orders",
      f: s.partialRefunds,
      kind: "money",
      prior: pick(prior, "partialRefunds"),
      lastYear: pick(ly, "partialRefunds"),
    },
    {
      label: "Net sales (inc tax)",
      f: s.netSales,
      kind: "money",
      prior: pick(prior, "netSales"),
      lastYear: pick(ly, "netSales"),
    },
    {
      label: "Average order value",
      f: s.averageOrderValue,
      kind: "money",
      prior: pick(prior, "averageOrderValue"),
      lastYear: pick(ly, "averageOrderValue"),
    },
  ];
}

function StoreSection({ store }: { store: StorePack }) {
  const c = store.period.currency;
  const sales = salesRows(
    store.sales,
    store.comparisons.priorMonth,
    store.comparisons.sameMonthLastYear,
  );
  return (
    <Card data-testid="store-pack">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">{store.storeName}</CardTitle>
        <CardDescription>
          {store.period.label}, {store.period.timezone} month,{" "}
          {c === "mixed" ? "mixed currencies: figures are not summed" : c}
          {store.sales.orders.value === 0 ? " (no sale orders; the default currency is shown)" : ""}
          . Operational states as at {formatDateTime(store.operations.asAt)}.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-6 pt-0">
        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Sales</h3>
          <FigureTable rows={sales} currency={c} compare />
          {store.sales.paymentMethods.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Payment methods:{" "}
              {store.sales.paymentMethods
                .map((m) => `${m.method} ${formatNumber(m.orders)} orders`)
                .join("; ")}
              .
            </p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Excluded from sales</h3>
          <FigureTable
            currency={c}
            rows={[
              {
                label: "Fully refunded orders",
                f: store.excluded.fullyRefunded.count,
                kind: "count",
              },
              {
                label: "Fully refunded value",
                f: store.excluded.fullyRefunded.value,
                kind: "money",
              },
              {
                label: "Cancelled or declined orders",
                f: store.excluded.cancelledOrDeclined.count,
                kind: "count",
              },
              {
                label: "Cancelled or declined value",
                f: store.excluded.cancelledOrDeclined.value,
                kind: "money",
              },
              {
                label: "Other non-sale orders",
                f: store.excluded.otherNonSale.count,
                kind: "count",
              },
              { label: "All orders in the month", f: store.excluded.allOrders, kind: "count" },
            ]}
          />
        </section>

        {store.reconciliation && (
          <ReconciliationSection check={store.reconciliation} currency={c} />
        )}

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Lines</h3>
          <FigureTable
            currency={c}
            rows={[
              { label: "Units", f: store.lines.units, kind: "count" },
              { label: "Line sales ex tax", f: store.lines.lineSalesExTax, kind: "money" },
              { label: "Line sales inc tax", f: store.lines.lineSalesIncTax, kind: "money" },
              {
                label: "Header minus lines (inc tax, orders with lines)",
                f: store.lines.headerLineGap,
                kind: "money",
              },
            ]}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Customers</h3>
          <FigureTable
            currency={c}
            rows={[
              { label: "Customers buying", f: store.customers.buying, kind: "count" },
              {
                label: "Sale orders without a customer",
                f: store.customers.noCustomer,
                kind: "count",
              },
              { label: "New customers", f: store.customers.newCustomers, kind: "count" },
              {
                label: "Returning customers",
                f: store.customers.returningCustomers,
                kind: "count",
              },
              { label: "Guest share of buyers", f: store.customers.guestShare, kind: "pct" },
              { label: "Customer type split", f: store.customers.customerType, kind: "count" },
            ]}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Products</h3>
          {store.products.top.length === 0 ? (
            <p className="text-sm text-muted-foreground">No lines in the month.</p>
          ) : (
            <DataTable>
              <THead>
                <TR>
                  <TH>Product</TH>
                  <TH>SKU</TH>
                  <TH align="right">Line sales ex tax</TH>
                  <TH align="right">Units</TH>
                </TR>
              </THead>
              <TBody>
                {store.products.top.map((p) => (
                  <TR key={p.productId}>
                    <TD>{p.name}</TD>
                    <TD className="text-muted-foreground">{p.sku ?? "—"}</TD>
                    <TD align="right" className="tabular-nums">
                      {c === "mixed"
                        ? formatNumber(p.lineSalesExTax)
                        : formatCurrency(p.lineSalesExTax, c)}
                    </TD>
                    <TD align="right" className="tabular-nums">
                      {formatNumber(p.units)}
                    </TD>
                  </TR>
                ))}
              </TBody>
            </DataTable>
          )}
          {store.products.categoryMix.length > 0 && (
            <p className="text-xs text-muted-foreground">
              Category mix (top-level store category, Measured with coverage{" "}
              {store.products.categoryCoverage == null
                ? "—"
                : formatPercent(store.products.categoryCoverage, 0)}
              ):{" "}
              {store.products.categoryMix
                .slice(0, 8)
                .map((r) => `${r.category} ${formatPercent(r.share, 0)}`)
                .join("; ")}
              .
            </p>
          )}
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Margin and costs</h3>
          <FigureTable
            currency={c}
            rows={[
              { label: "Gross margin", f: store.margin.grossMargin, kind: "pct" },
              { label: "Selected direct costs", f: store.margin.directCosts, kind: "money" },
            ]}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Operations</h3>
          <FigureTable
            currency={c}
            rows={[
              {
                label: "Orders with an open exception",
                f: store.operations.openExceptions,
                kind: "count",
              },
              { label: "Delayed orders", f: store.operations.delayedOrders, kind: "count" },
              {
                label: "Awaiting Payment (BigCommerce)",
                f: store.operations.awaitingPayment,
                kind: "count",
              },
              { label: "Disputed (BigCommerce)", f: store.operations.disputed, kind: "count" },
              { label: "Incomplete (BigCommerce)", f: store.operations.incomplete, kind: "count" },
            ]}
          />
        </section>

        <section className="space-y-2">
          <h3 className="text-sm font-semibold">Other sources</h3>
          <FigureTable
            currency={c}
            rows={[
              { label: "Marketing (Mailchimp)", f: store.external.marketing, kind: "count" },
              {
                label: "Website traffic and conversion (GA4)",
                f: store.external.traffic,
                kind: "count",
              },
              { label: "Accounting (QuickBooks)", f: store.external.accounting, kind: "money" },
            ]}
          />
        </section>

        <section className="space-y-1 text-xs text-muted-foreground">
          <h3 className="text-sm font-semibold text-foreground">Data coverage</h3>
          <p>
            Sale orders with lines {pct(store.coverage.lineCoverage)}; with a customer{" "}
            {pct(store.coverage.customerLinkRate)}; lines with a known cost{" "}
            {pct(store.coverage.costKnownRate)}.{" "}
            {formatNumber(store.coverage.ordersWithoutCustomer)} synced orders have no customer, all
            time.
            {store.coverage.subtotalFallbackOrders > 0 &&
              ` ${formatNumber(store.coverage.subtotalFallbackOrders)} sale orders used the ex-tax subtotal because the store sent no inclusive figure.`}
          </p>
          <p>
            Last successful sync runs:{" "}
            {Object.keys(store.coverage.lastSuccessfulRunByType).length === 0
              ? "none"
              : Object.entries(store.coverage.lastSuccessfulRunByType)
                  .map(([type, at]) => `${type} ${formatDateTime(at)}`)
                  .join("; ")}
            .
          </p>
        </section>
      </CardContent>
    </Card>
  );
}

/** RPT-01d: the pack against the latest reconciliation report for the same store and month. */
function ReconciliationSection({
  check,
  currency,
}: {
  check: ReconciliationCheck;
  currency: string;
}) {
  return (
    <section className="space-y-2" data-testid="pack-reconciliation">
      <div className="flex flex-wrap items-center gap-2">
        <h3 className="text-sm font-semibold">Check against the store</h3>
        {check.status === "matches" && <Badge variant="secondary">Matches</Badge>}
        {check.status === "differs" && <Badge variant="destructive">Differs</Badge>}
      </div>
      {check.status === "none" ? (
        <p className="text-xs text-muted-foreground">{check.reason}</p>
      ) : (
        <>
          <div className="overflow-x-auto">
            <DataTable>
              <THead>
                <TR>
                  <TH>Figure</TH>
                  <TH className="text-right">This pack</TH>
                  <TH className="text-right">BigCommerce</TH>
                  <TH className="text-right">Difference</TH>
                  <TH>Within tolerance</TH>
                </TR>
              </THead>
              <TBody>
                {check.rows.map((r) => {
                  const fmt = (v: number | null) =>
                    v == null
                      ? "—"
                      : r.kind === "money" && currency !== "mixed"
                        ? formatCurrency(v, currency)
                        : formatNumber(v);
                  return (
                    <TR key={r.key}>
                      <TD>{r.label}</TD>
                      <TD className="text-right tabular-nums">{fmt(r.pack)}</TD>
                      <TD className="text-right tabular-nums">{fmt(r.store)}</TD>
                      <TD
                        className={`text-right tabular-nums ${r.differs ? "font-semibold text-destructive" : ""}`}
                      >
                        {fmt(r.delta)}
                      </TD>
                      <TD className={r.differs ? "font-semibold text-destructive" : ""}>
                        {r.store == null ? "—" : r.differs ? "No" : "Yes"}
                      </TD>
                    </TR>
                  );
                })}
              </TBody>
            </DataTable>
          </div>
          <p className="text-xs text-muted-foreground">
            BigCommerce&apos;s figures as the reconciliation read them at{" "}
            {formatDateTime(check.reconciledAt)}, under its tolerances; this pack&apos;s figures
            were computed at {formatDateTime(check.packComputedAt)}.
            {check.status === "differs" &&
              (Date.parse(check.reconciledAt) > Date.parse(check.packComputedAt)
                ? " This pack was computed before the reconciliation ran; its figures refresh within 30 minutes, so check again before filing."
                : " Any change in the store after the reconciliation (new orders, refunds, cancellations, deleted orders) shows here as a difference: run the reconciliation again before filing.")}
          </p>
        </>
      )}
    </section>
  );
}

function pct(v: number | null): string {
  return v == null ? "—" : formatPercent(v, 0);
}

export default async function CommercialPackPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requirePermission(PERMISSIONS.REPORTS_VIEW);
  const canFile = userHasPermission(user, PERMISSIONS.REPORTS_GENERATE);
  const params = await searchParams;
  const now = new Date();
  const months = recentMonths(now, 18);
  // Default to the last closed month.
  const month =
    params.month && months.some((m) => m.month === params.month) ? params.month : months[1]!.month;
  const stores = await prisma.store.findMany({
    select: { id: true, name: true },
    orderBy: { name: "asc" },
  });
  const storeId =
    params.store && stores.some((s) => s.id === params.store) ? params.store : undefined;
  const pack = await getCommercialPack({ month, timezone: TIMEZONE, storeId, now });

  return (
    <div>
      <PageHeader
        title="Commercial pack"
        description="Monthly commercial figures per store from the synced order data, each with its source, rule, coverage and currency. Read-only preview; nothing is sent or filed."
        breadcrumb={
          <Link href="/reports" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Reports
          </Link>
        }
        actions={
          <form method="get" className="flex flex-wrap items-center gap-2">
            <label className="sr-only" htmlFor="pack-month">
              Month
            </label>
            <select
              id="pack-month"
              name="month"
              defaultValue={month}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              {months.map((m) => (
                <option key={m.month} value={m.month}>
                  {m.label}
                </option>
              ))}
            </select>
            <label className="sr-only" htmlFor="pack-store">
              Store
            </label>
            <select
              id="pack-store"
              name="store"
              defaultValue={storeId ?? ""}
              className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
            >
              <option value="">All stores</option>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
            <Button type="submit" size="sm" variant="outline">
              Show
            </Button>
          </form>
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        {pack && (
          <p className="text-xs text-muted-foreground" data-testid="pack-stamp">
            {pack.period.label}, {pack.period.timezone} calendar month (UTC until DAT-POL-5 is
            decided). Orders count as sales under the shared sale rule: cancelled, refunded,
            declined and fully refunded orders are not sales and appear in their own rows. Header
            figures are tax-inclusive; line figures are shown ex tax and inc tax. Seed rows are
            excluded. Unaudited and not reconciled to QuickBooks. Generated{" "}
            {formatDateTime(pack.generatedAt)}; figures are held for 30 minutes.
          </p>
        )}

        {pack && pack.stores.length > 1 && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Consolidated</CardTitle>
              <CardDescription>
                {"currency" in pack.consolidated && pack.consolidated.currency === "mixed"
                  ? "The stores do not share one currency; nothing is summed."
                  : `All stores, ${pack.stores[0]!.period.currency}.`}
              </CardDescription>
            </CardHeader>
            {!("currency" in pack.consolidated) && (
              <CardContent className="pt-0">
                <FigureTable
                  rows={salesRows(pack.consolidated, null, null)}
                  currency={pack.stores[0]!.period.currency}
                />
              </CardContent>
            )}
          </Card>
        )}

        {pack ? (
          pack.stores.map((s) => <StoreSection key={s.storeId} store={s} />)
        ) : (
          <p className="text-sm text-muted-foreground">That month is not available.</p>
        )}

        {pack && canFile && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">File this pack</CardTitle>
              <CardDescription>
                Keeps the figures as shown as a report row for the approval workflow, with PDF and
                XLSX downloads.
              </CardDescription>
            </CardHeader>
            <CardContent className="pt-0">
              <FilePackForm month={month} storeId={storeId} />
            </CardContent>
          </Card>
        )}

        {pack && (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Open decisions that affect these figures</CardTitle>
            </CardHeader>
            <CardContent className="pt-0">
              <ul className="space-y-1 text-sm">
                {pack.decisions.map((d) => (
                  <li key={d.id}>
                    <span className="font-medium">{d.id}</span> — {d.question}:{" "}
                    <span className="text-muted-foreground">{d.status}</span>
                  </li>
                ))}
              </ul>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
