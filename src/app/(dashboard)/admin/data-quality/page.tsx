import Link from "next/link";
import { ArrowLeft, ClipboardCheck } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDateTime, formatNumber, formatPercent } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import {
  getDataQualityScorecard,
  SCORECARD_MONTHS,
  type StoreMonthQuality,
  type StoreScorecard,
} from "@/server/services/data-quality/scorecard";
import { requirePermission } from "@/server/permissions";

export const metadata = { title: "Data quality" };
export const dynamic = "force-dynamic";

/** The sync types shown in the freshness strip, in display order. */
const SYNC_TYPES = [
  ["orders.full", "Orders full"],
  ["orders.incremental", "Orders incremental"],
  ["customers.full", "Customers full"],
  ["customers.incremental", "Customers incremental"],
  ["products.full", "Products full"],
  ["products.incremental", "Products incremental"],
] as const;

/** A rate cell: a percentage with a colour by band, or an em dash when nothing was counted. */
function RateCell({
  value,
  good = 0.95,
  poor = 0.6,
}: {
  value: number | null;
  good?: number;
  poor?: number;
}) {
  if (value == null) return <span className="text-muted-foreground">—</span>;
  const tone = value >= good ? "text-success" : value < poor ? "text-destructive" : "text-warning";
  return <span className={`font-medium tabular-nums ${tone}`}>{formatPercent(value, 1)}</span>;
}

function monthLabel(month: string): string {
  const [year, mm] = month.split("-");
  const date = new Date(Date.UTC(Number(year), Number(mm) - 1, 1));
  return date.toLocaleDateString("en-CA", { month: "short", year: "numeric", timeZone: "UTC" });
}

function daysSince(iso: string, now: Date): number {
  return Math.floor((now.getTime() - new Date(iso).getTime()) / 86_400_000);
}

function FreshnessStrip({ store, now }: { store: StoreScorecard; now: Date }) {
  const runs = store.freshness.lastSuccessfulRunByType;
  return (
    <dl className="grid grid-cols-1 gap-x-6 gap-y-2 text-sm sm:grid-cols-2 lg:grid-cols-3">
      {SYNC_TYPES.map(([type, label]) => {
        const at = runs[type];
        const age = at ? daysSince(at, now) : null;
        return (
          <div key={type} className="flex items-baseline justify-between gap-3 sm:block">
            <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
            <dd className="tabular-nums">
              {at ? (
                <>
                  {formatDateTime(at)}{" "}
                  <Badge variant={age! > 7 ? "warning" : "secondary"} className="ml-1">
                    {age === 0 ? "today" : `${age} d ago`}
                  </Badge>
                </>
              ) : (
                <span className="text-muted-foreground">never</span>
              )}
            </dd>
          </div>
        );
      })}
    </dl>
  );
}

function MonthRow({ m }: { m: StoreMonthQuality }) {
  return (
    <TR>
      <TD className="whitespace-nowrap font-medium">{monthLabel(m.month)}</TD>
      <TD align="right">
        {formatNumber(m.saleOrders)}
        {m.allOrders !== m.saleOrders && (
          <span className="ml-1 text-xs text-muted-foreground">of {formatNumber(m.allOrders)}</span>
        )}
      </TD>
      <TD align="right">
        <RateCell value={m.customerLinkRate} />
      </TD>
      <TD align="right">
        <RateCell value={m.lineCoverage} />
      </TD>
      <TD align="right">{formatNumber(m.lines)}</TD>
      <TD align="right">
        <RateCell value={m.productLinkRate} />
      </TD>
      <TD align="right">
        <RateCell value={m.variantLinkRate} />
      </TD>
      <TD align="right">
        <RateCell value={m.costKnownRate} good={0.9} poor={0.1} />
      </TD>
      <TD align="right">{formatNumber(m.inFlightOrders)}</TD>
      <TD align="right">{formatNumber(m.disputedOrders)}</TD>
      <TD align="right">{formatNumber(m.incompleteOrders)}</TD>
    </TR>
  );
}

export default async function DataQualityPage() {
  await requirePermission(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  const scorecard = await getDataQualityScorecard();
  const now = new Date();
  const totalBacklog = scorecard.stores.reduce((n, s) => n + s.backlog.registeredUnlinked, 0);
  const totalLinkable = scorecard.stores.reduce((n, s) => n + s.backlog.linkableNow, 0);

  return (
    <div>
      <PageHeader
        title="Data quality"
        description={`How complete and how fresh the synced order, customer, line and cost data is, per store, for the last ${SCORECARD_MONTHS} months. Read-only.`}
        breadcrumb={
          <Link href="/admin" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Admin
          </Link>
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <p className="text-xs text-muted-foreground" data-testid="scorecard-stamp">
          Computed {formatDateTime(scorecard.computedAt)}; refreshed every 30 minutes. Months are
          UTC until the reporting timezone is decided (DAT-POL-5). Orders count as sales under the
          shared sale rule; a cost is known only when it is above zero. Rates read green at 95% or
          more (cost: 90%), red under 60% (cost: 10%), and show a dash when nothing was counted.
        </p>

        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">Orders without a customer</CardTitle>
            <CardDescription>
              Registered orders stored before their account was synced, all time. After a customers
              full sync, the relink job (DAT-01a2) links the ones whose account now exists.
            </CardDescription>
          </CardHeader>
          <CardContent className="pt-0">
            <div className="flex flex-wrap items-center gap-4 text-sm">
              <span>
                <span className="text-2xl font-semibold tabular-nums">
                  {formatNumber(totalBacklog)}
                </span>{" "}
                unlinked registered orders
              </span>
              <Badge variant={totalLinkable > 0 ? "warning" : "secondary"}>
                {formatNumber(totalLinkable)} linkable now
              </Badge>
            </div>
            <ul className="mt-3 grid gap-1 text-sm text-muted-foreground sm:grid-cols-2">
              {scorecard.stores
                .filter((s) => s.backlog.registeredUnlinked + s.backlog.guestUnlinked > 0)
                .map((s) => (
                  <li key={s.storeId} className="tabular-nums">
                    {s.storeName}: {formatNumber(s.backlog.registeredUnlinked)} registered (
                    {formatNumber(s.backlog.linkableNow)} linkable),{" "}
                    {formatNumber(s.backlog.guestUnlinked)} guest without an email
                  </li>
                ))}
            </ul>
          </CardContent>
        </Card>

        {scorecard.stores.length === 0 ? (
          <EmptyState
            icon={ClipboardCheck}
            title="No stores"
            description="Create a store under Admin → Stores and map its BigCommerce connection to see its data quality here."
          />
        ) : (
          scorecard.stores.map((store) => (
            <Card key={store.storeId} data-testid="store-scorecard">
              <CardHeader className="pb-3">
                <CardTitle className="text-base">{store.storeName}</CardTitle>
                <CardDescription>Last successful sync runs (start time)</CardDescription>
                <FreshnessStrip store={store} now={now} />
              </CardHeader>
              <CardContent className="pt-0">
                {store.months.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No orders in the window.</p>
                ) : (
                  <DataTable>
                    <THead>
                      <TR>
                        <TH>Month</TH>
                        <TH align="right">Sale orders</TH>
                        <TH align="right">Customer linked</TH>
                        <TH align="right">With lines</TH>
                        <TH align="right">Lines</TH>
                        <TH align="right">Product linked</TH>
                        <TH align="right">Variant linked</TH>
                        <TH align="right">Cost known</TH>
                        <TH align="right">Awaiting payment</TH>
                        <TH align="right">Disputed</TH>
                        <TH align="right">Incomplete</TH>
                      </TR>
                    </THead>
                    <TBody>
                      {store.months.map((m) => (
                        <MonthRow key={m.month} m={m} />
                      ))}
                    </TBody>
                  </DataTable>
                )}
              </CardContent>
            </Card>
          ))
        )}
      </div>
    </div>
  );
}
