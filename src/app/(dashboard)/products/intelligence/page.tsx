import Link from "next/link";
import { Info } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  audienceAllows,
  breakEvenRoasFloorOf,
  CLASSIFICATION_KEYS,
  CLASSIFICATIONS,
  displayFigure,
  getProductIntelligence,
  listIntelligenceStores,
  parseClassification,
  parsePeriod,
  PERIODS,
  METRICS,
  productMarginFigure,
  RULES,
  type Classification,
  type CostSource,
  type Figure,
  type MetricKey,
  type ProductRow,
  type SourceState,
  type SourceStatus,
} from "@/server/services/product-intelligence";

export const metadata = { title: "Product Intelligence" };
export const dynamic = "force-dynamic";

/** Rows listed; the counts above cover every product. */
const SHOWN = 200;

const pct = (value: number | null, digits = 0) =>
  value == null ? "—" : `${(value * 100).toFixed(digits)}%`;

const COST_LABEL: Record<CostSource, string> = {
  store: "store cost",
  supplier_sheet: "supplier sheet",
  unknown: "no cost",
};

/** Attention classifications read in the warning colour; the rest are neutral. */
const TONE: Record<Classification, "destructive" | "outline" | "secondary"> = {
  margin_risk: "destructive",
  declining: "destructive",
  listing_gap: "outline",
  cost_unknown: "outline",
  growth: "secondary",
  emerging: "secondary",
  core: "secondary",
  lapsed: "outline",
  above_market: "destructive",
  room_to_raise: "secondary",
  repeat_purchase: "secondary",
};

/**
 * Classifications that reveal a cost, a margin or a market price: pricing
 * data, shown only with pricing.view, as costs are.
 */
const PRICING_BASED: Classification[] = [
  "margin_risk",
  "cost_unknown",
  "above_market",
  "room_to_raise",
];

const VIEWS = [
  { key: "products", label: "Products" },
  { key: "profitability", label: "Profitability" },
  { key: "categories", label: "By category" },
  { key: "costs", label: "Costs to find" },
] as const;
type ViewKey = (typeof VIEWS)[number]["key"];
/** Views that show costs or margins: pricing data. */
const PRICING_VIEWS: ViewKey[] = ["profitability", "costs"];

const SORTS = [
  { key: "revenue", label: "Sales" },
  { key: "profit", label: "Gross profit" },
  { key: "margin", label: "Margin" },
] as const;
type SortKey = (typeof SORTS)[number]["key"];

export default async function ProductIntelligencePage({
  searchParams,
}: {
  searchParams: Promise<{
    store?: string;
    period?: string;
    c?: string;
    view?: string;
    sort?: string;
  }>;
}) {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_VIEW);
  // Costs and margins are pricing data: shown to those who may see pricing.
  const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW);
  // Advertising figures are marketing data; contribution after advertising
  // needs both (PI-01).
  const maySeeMarketing = userHasPermission(user, PERMISSIONS.MARKETING_VIEW);
  const reader = { pricing: maySeeCost, marketing: maySeeMarketing };
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];
  const period = parsePeriod(params.period);
  const maySeeStudio =
    userHasPermission(user, PERMISSIONS.PRODUCTS_UPDATE) &&
    userHasPermission(user, PERMISSIONS.AI_USE);
  const requested = parseClassification(params.c);
  const filter =
    requested && (maySeeCost || !PRICING_BASED.includes(requested)) ? requested : undefined;
  const requestedView = VIEWS.find((v) => v.key === params.view)?.key ?? "products";
  // The costs and profitability views are pricing data too.
  const view: ViewKey =
    PRICING_VIEWS.includes(requestedView) && !maySeeCost ? "products" : requestedView;
  const sort: SortKey = SORTS.find((s) => s.key === params.sort)?.key ?? "profit";
  if (!store) {
    return (
      <div>
        <PageHeader title="Product Intelligence" description="No store is connected yet." />
      </div>
    );
  }
  const data = await getProductIntelligence(store.id, period.key);
  const { summary, quality } = data;
  const rows = filter ? data.rows.filter((row) => row.classifications.includes(filter)) : data.rows;
  const href = (next: {
    store?: string;
    period?: string;
    c?: string | null;
    view?: ViewKey;
    sort?: SortKey;
  }) => {
    const qs = new URLSearchParams();
    qs.set("store", next.store ?? store.id);
    qs.set("period", next.period ?? period.key);
    const nextView = next.view ?? view;
    if (nextView !== "products") qs.set("view", nextView);
    const c = next.c === undefined ? filter : next.c;
    if (c && nextView === "products") qs.set("c", c);
    const nextSort = next.sort ?? sort;
    if (nextView === "profitability" && nextSort !== "profit") qs.set("sort", nextSort);
    return `/products/intelligence?${qs.toString()}`;
  };
  const lineCoverage = quality.orders > 0 ? quality.ordersWithLines / quality.orders : null;
  const priorLineCoverage =
    quality.priorOrders > 0 ? quality.priorOrdersWithLines / quality.priorOrders : null;
  // Attention counted from what this reader may see.
  const needingAttention = maySeeCost
    ? summary.needingAttention
    : data.rows.filter((row) =>
        row.classifications.some((key) => key === "declining" || key === "listing_gap"),
      ).length;
  const productCoverage = quality.lines > 0 ? quality.linesWithProduct / quality.lines : null;

  return (
    <div>
      <PageHeader
        title="Product Intelligence"
        description="Which products to focus on, and why: sales, trend, margin and the listing, with a recommended action for each."
      />
      <div className="space-y-4 p-4 md:p-6">
        <div className="flex flex-wrap items-center gap-2">
          {stores.map((s) => (
            <Pill key={s.id} href={href({ store: s.id, c: null })} active={s.id === store.id}>
              {s.name}
            </Pill>
          ))}
          <span className="mx-1 h-5 w-px bg-border" aria-hidden />
          {PERIODS.map((p) => (
            <Pill key={p.key} href={href({ period: p.key })} active={p.key === period.key}>
              {p.label}
            </Pill>
          ))}
        </div>

        <section
          aria-label="Data quality"
          className="flex flex-wrap gap-x-6 gap-y-1 rounded-md border bg-muted/30 px-4 py-2 text-xs text-muted-foreground"
        >
          <span>
            {quality.periodStart.toISOString().slice(0, 10)} to{" "}
            {quality.periodEnd.toISOString().slice(0, 10)} · {quality.currency}
          </span>
          <span>
            {quality.ordersWithLines.toLocaleString()} of {quality.orders.toLocaleString()} sale
            orders carry their lines ({pct(lineCoverage)}; {pct(priorLineCoverage)} in the period
            before, which trends compare with)
          </span>
          <span>{pct(productCoverage)} of lines matched to a product</span>
          {maySeeCost ? (
            <span>
              Cost known for {pct(summary.costCoverage.store + summary.costCoverage.supplier_sheet)}{" "}
              of revenue ({pct(summary.costCoverage.store)} store cost,{" "}
              {pct(summary.costCoverage.supplier_sheet)} supplier sheet)
            </span>
          ) : null}
          <span>
            Orders last synced{" "}
            {quality.lastOrderSyncAt
              ? quality.lastOrderSyncAt.toISOString().slice(0, 16).replace("T", " ") + " UTC"
              : "unknown"}
          </span>
          <span>
            Figures from {data.computedAt.toISOString().slice(11, 16)} UTC, refreshed every 30 min
          </span>
        </section>

        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          <Tile
            label="Gross product sales"
            value={formatCurrency(summary.revenue)}
            note="ex tax, before order discounts"
          />
          {maySeeCost ? (
            <>
              <Tile
                label="Gross profit (current-cost est.)"
                value={summary.grossProfit == null ? "—" : formatCurrency(summary.grossProfit)}
                note={`on the ${pct(summary.costedRevenue / (summary.revenue || 1))} of revenue with a known cost`}
              />
              <Tile
                label="Gross margin (est.)"
                value={pct(summary.margin, 1)}
                note={`target ${pct(quality.targetMargin)}${quality.targetMarginFromRule ? " (pricing rule)" : " (default)"}`}
              />
            </>
          ) : null}
          <Tile
            label="Products sold"
            value={summary.products.toLocaleString()}
            note={period.label.toLowerCase()}
          />
          <Tile label="Growth opportunities" value={summary.counts.growth.toLocaleString()} />
          <Tile
            label="Needing attention"
            value={needingAttention.toLocaleString()}
            note={maySeeCost ? "margin, decline, listing or cost" : "decline or listing"}
          />
        </div>

        <EconomicsPanel economics={data.economics} reader={reader} />

        <nav aria-label="Classifications" className="flex flex-wrap gap-2">
          <Pill href={href({ c: null, view: "products" })} active={!filter && view === "products"}>
            All · {data.rows.length.toLocaleString()}
          </Pill>
          {CLASSIFICATION_KEYS.filter((key) => maySeeCost || !PRICING_BASED.includes(key)).map(
            (key) => (
              <Pill
                key={key}
                href={href({ c: key, view: "products" })}
                active={filter === key && view === "products"}
              >
                {CLASSIFICATIONS[key].label} · {summary.counts[key].toLocaleString()}
              </Pill>
            ),
          )}
        </nav>

        {filter && view === "products" ? (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{CLASSIFICATIONS[filter].label}:</span>{" "}
            {CLASSIFICATIONS[filter].rule} Suggested: {CLASSIFICATIONS[filter].action.toLowerCase()}
            .
          </p>
        ) : null}

        <nav aria-label="View" className="flex flex-wrap gap-1 border-b">
          {VIEWS.filter((v) => maySeeCost || !PRICING_VIEWS.includes(v.key)).map((v) => (
            <Link
              key={v.key}
              href={href({ view: v.key, c: null })}
              aria-current={v.key === view ? "page" : undefined}
              className={
                v.key === view
                  ? "-mb-px border-b-2 border-primary px-3 py-2 text-sm font-semibold"
                  : "-mb-px border-b-2 border-transparent px-3 py-2 text-sm text-muted-foreground hover:text-foreground"
              }
            >
              {v.label}
            </Link>
          ))}
        </nav>

        {view === "profitability" ? (
          <ProfitabilityTable
            rows={data.rows}
            sort={sort}
            sortHref={(key) => href({ sort: key })}
            costsHref={href({ view: "costs" })}
          />
        ) : view === "categories" ? (
          <CategoryTable rows={data.rows} maySeeCost={maySeeCost} />
        ) : view === "costs" ? (
          <CostsTable rows={data.rows} storeRevenue={summary.revenue} />
        ) : (
          <div className="relative overflow-x-auto rounded-lg border">
            <table className="w-full min-w-[1000px] text-sm">
              <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 font-medium">Product</th>
                  <th className="px-3 py-2 text-right font-medium">Revenue</th>
                  <th className="px-3 py-2 text-right font-medium">Units</th>
                  <th className="px-3 py-2 text-right font-medium">Trend</th>
                  <th className="px-3 py-2 text-right font-medium">Avg price</th>
                  {maySeeCost ? <th className="px-3 py-2 text-right font-medium">Margin</th> : null}
                  {maySeeCost ? (
                    <th className="px-3 py-2 text-right font-medium">vs market</th>
                  ) : null}
                  <th className="px-3 py-2 font-medium">Studio</th>
                  <th className="px-3 py-2 font-medium">Classification</th>
                  <th className="px-3 py-2 font-medium">Recommended action</th>
                </tr>
              </thead>
              <tbody>
                {rows.slice(0, SHOWN).map((row) => (
                  <Row
                    key={row.productId}
                    row={row}
                    maySeeCost={maySeeCost}
                    maySeeStudio={maySeeStudio}
                  />
                ))}
              </tbody>
            </table>
            {rows.length === 0 ? (
              <p className="px-4 py-6 text-center text-sm text-muted-foreground">
                No products here.
              </p>
            ) : null}
            {rows.length > SHOWN ? (
              <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                Showing the {SHOWN} with the most revenue of {rows.length.toLocaleString()}.
              </p>
            ) : null}
          </div>
        )}

        <details className="rounded-md border px-4 py-3 text-xs">
          <summary className="cursor-pointer font-medium">
            How the classifications are decided
          </summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {CLASSIFICATION_KEYS.map((key) => (
              <li key={key}>
                <span className="font-medium text-foreground">{CLASSIFICATIONS[key].label}:</span>{" "}
                {CLASSIFICATIONS[key].rule}
              </li>
            ))}
            <li>
              A product may carry several; its recommended action is the most pressing one. Trend
              compares the period with the one of the same length before it. Revenue is line sales
              before tax and before order-level discounts, from orders that count as sales
              (cancelled, refunded and failed payments excluded); listings removed from the store
              are left out. A cost is the store&rsquo;s own when every priced variant has one, else
              the supplier price sheet&rsquo;s (heavy-item fee included; an approved sheet before a
              draft, marked &ldquo;draft&rdquo;; lines the update blocked or excluded are not used,
              nor a product whose lines disagree); otherwise it is unknown, never zero, and the
              product is left out of every margin figure. Listing thresholds: fewer than{" "}
              {RULES.minImages} photos or under {RULES.minDescriptionChars} characters.
            </li>
          </ul>
        </details>

        <SourcesPanel sources={data.sources} maySeeCost={maySeeCost} />

        <details className="rounded-md border px-4 py-3 text-xs">
          <summary className="cursor-pointer font-medium">Metric definitions</summary>
          <ul className="mt-2 space-y-1 text-muted-foreground">
            {(Object.keys(METRICS) as MetricKey[])
              .filter((key) => audienceAllows(METRICS[key].audience, reader))
              .map((key) => (
                <li key={key}>
                  <span className="font-medium text-foreground">{METRICS[key].label}:</span>{" "}
                  {METRICS[key].formula}.
                </li>
              ))}
            <li>
              A figure that cannot be computed shows why (not connected, unknown, N/A) and never a
              zero. Ratios are taken from totals, not averaged. Estimates and partial coverage are
              marked beside the figure. Advertising-attributed sales are each platform&rsquo;s own
              claim and are never added to sales.
            </li>
          </ul>
        </details>

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Not yet here: advertising spend and return, product-level traffic and conversion, direct
          selling costs, and stock and lead times. The data sources list above says what each waits
          on.
        </p>
      </div>
    </div>
  );
}

function Row({
  row,
  maySeeCost,
  maySeeStudio,
}: {
  row: ProductRow;
  maySeeCost: boolean;
  maySeeStudio: boolean;
}) {
  const classifications = maySeeCost
    ? row.classifications
    : row.classifications.filter((key) => !PRICING_BASED.includes(key));
  return (
    <tr className="border-t align-top">
      <td className="px-3 py-2">
        <Link
          href={`/products/${row.productId}`}
          className="line-clamp-2 font-medium hover:underline"
        >
          {row.name}
        </Link>
        <span className="text-xs text-muted-foreground">
          {row.sku ? <span className="font-mono">{row.sku}</span> : null}
          {row.sku && row.categoryName ? " · " : ""}
          {row.categoryName}
        </span>
      </td>
      <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(row.revenue)}</td>
      <td className="px-3 py-2 text-right tabular-nums">{row.units.toLocaleString()}</td>
      <td
        className={`px-3 py-2 text-right tabular-nums ${
          row.growth == null
            ? "text-muted-foreground"
            : row.growth >= 0
              ? "text-success"
              : "text-destructive"
        }`}
      >
        {row.growth == null
          ? row.units > 0
            ? "new"
            : "—"
          : `${row.growth >= 0 ? "+" : ""}${(row.growth * 100).toFixed(0)}%`}
      </td>
      <td className="px-3 py-2 text-right tabular-nums">
        {row.averagePrice == null ? "—" : formatCurrency(row.averagePrice)}
      </td>
      {maySeeCost ? (
        <td className="px-3 py-2 text-right tabular-nums">
          {pct(row.margin)}
          <span className="block text-[11px] text-muted-foreground">
            {COST_LABEL[row.costSource]}
            {row.costFromDraft ? " (draft)" : ""}
          </span>
        </td>
      ) : null}
      {maySeeCost ? (
        <td
          className={`px-3 py-2 text-right tabular-nums ${
            row.priceVsMarket == null
              ? "text-muted-foreground"
              : row.priceVsMarket > 0
                ? "text-destructive"
                : "text-success"
          }`}
          title={
            row.marketMedian != null
              ? `Median CAD asking price ${formatCurrency(row.marketMedian)}`
              : undefined
          }
        >
          {row.priceVsMarket == null
            ? "—"
            : `${row.priceVsMarket >= 0 ? "+" : ""}${(row.priceVsMarket * 100).toFixed(0)}%`}
          {row.priceVsMarket != null && row.marketMedian != null ? (
            <span className="block text-[11px] text-muted-foreground">
              median {formatCurrency(row.marketMedian)}
            </span>
          ) : null}
        </td>
      ) : null}
      <td className="px-3 py-2 text-xs">
        {row.studioProjectId && !maySeeStudio ? (
          <span className="text-muted-foreground">
            {(row.studioStatus ?? "project").replaceAll("_", " ")}
          </span>
        ) : row.studioProjectId ? (
          <Link
            href={`/products/studio/${row.studioProjectId}`}
            className="text-primary hover:underline"
          >
            {(row.studioStatus ?? "project").replaceAll("_", " ")}
          </Link>
        ) : maySeeStudio ? (
          <Link
            href={`/products/studio/new?productId=${row.productId}`}
            className="text-primary hover:underline"
          >
            Start
          </Link>
        ) : (
          <span className="text-muted-foreground">—</span>
        )}
      </td>
      <td className="px-3 py-2">
        <span className="flex flex-wrap gap-1">
          {classifications.map((key) => (
            <Badge key={key} variant={TONE[key]}>
              {CLASSIFICATIONS[key].label}
            </Badge>
          ))}
        </span>
      </td>
      <td className="px-3 py-2 text-xs">
        {classifications[0] ? CLASSIFICATIONS[classifications[0]].action : "—"}
        {classifications[0] === "listing_gap" ? (
          <>
            {" "}
            <Link href={`/products/${row.productId}`} className="text-primary hover:underline">
              Open
            </Link>
          </>
        ) : null}
      </td>
    </tr>
  );
}

function Tile({ label, value, note }: { label: string; value: string; note?: string }) {
  return (
    <div className="rounded-lg border bg-card p-3">
      <p className="text-xs text-muted-foreground">{label}</p>
      <p className="mt-1 text-xl font-semibold tabular-nums">{value}</p>
      {note ? <p className="mt-0.5 text-[11px] text-muted-foreground">{note}</p> : null}
    </div>
  );
}

function Pill({
  href,
  active,
  children,
}: {
  href: string;
  active: boolean;
  children: React.ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
          : "rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent"
      }
    >
      {children}
    </Link>
  );
}

/** Products grouped by their store category, largest revenue first. */
function CategoryTable({ rows, maySeeCost }: { rows: readonly ProductRow[]; maySeeCost: boolean }) {
  type Group = {
    name: string;
    products: number;
    revenue: number;
    prior: number;
    costedRevenue: number;
    grossProfit: number;
    growth: number;
    attention: number;
  };
  const groups = new Map<string, Group>();
  for (const row of rows) {
    if (row.units <= 0 && row.priorRevenue <= 0) continue;
    const name = row.categoryName ?? "No category";
    const g = groups.get(name) ?? {
      name,
      products: 0,
      revenue: 0,
      prior: 0,
      costedRevenue: 0,
      grossProfit: 0,
      growth: 0,
      attention: 0,
    };
    if (row.units > 0) g.products += 1;
    g.revenue += row.revenue;
    g.prior += row.priorRevenue;
    if (row.grossProfit != null) {
      g.costedRevenue += row.revenue;
      g.grossProfit += row.grossProfit;
    }
    if (row.classifications.includes("growth")) g.growth += 1;
    if (
      row.classifications.some((key) =>
        (maySeeCost
          ? ["margin_risk", "declining", "listing_gap", "above_market", "cost_unknown"]
          : ["declining", "listing_gap"]
        ).includes(key),
      )
    ) {
      g.attention += 1;
    }
    groups.set(name, g);
  }
  const list = [...groups.values()].sort((a, b) => b.revenue - a.revenue);
  return (
    <div className="relative overflow-x-auto rounded-lg border">
      <table className="w-full min-w-[760px] text-sm">
        <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
          <tr>
            <th className="px-3 py-2 font-medium">Category</th>
            <th className="px-3 py-2 text-right font-medium">Products sold</th>
            <th className="px-3 py-2 text-right font-medium">Revenue</th>
            <th className="px-3 py-2 text-right font-medium">Trend</th>
            {maySeeCost ? (
              <th className="px-3 py-2 text-right font-medium">Margin (est.)</th>
            ) : null}
            <th className="px-3 py-2 text-right font-medium">Growth opportunities</th>
            <th className="px-3 py-2 text-right font-medium">Needing attention</th>
          </tr>
        </thead>
        <tbody>
          {list.map((g) => {
            const trend = g.prior > 0 ? (g.revenue - g.prior) / g.prior : null;
            return (
              <tr key={g.name} className="border-t">
                <td className="px-3 py-2 font-medium">{g.name}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.products}</td>
                <td className="px-3 py-2 text-right tabular-nums">{formatCurrency(g.revenue)}</td>
                <td
                  className={`px-3 py-2 text-right tabular-nums ${
                    trend == null
                      ? "text-muted-foreground"
                      : trend >= 0
                        ? "text-success"
                        : "text-destructive"
                  }`}
                >
                  {trend == null ? "new" : `${trend >= 0 ? "+" : ""}${(trend * 100).toFixed(0)}%`}
                </td>
                {maySeeCost ? (
                  <td className="px-3 py-2 text-right tabular-nums">
                    {g.costedRevenue > 0 ? pct(g.grossProfit / g.costedRevenue) : "—"}
                    <span className="block text-[11px] text-muted-foreground">
                      on {pct(g.revenue > 0 ? g.costedRevenue / g.revenue : 0)} of revenue
                    </span>
                  </td>
                ) : null}
                <td className="px-3 py-2 text-right tabular-nums">{g.growth}</td>
                <td className="px-3 py-2 text-right tabular-nums">{g.attention}</td>
              </tr>
            );
          })}
        </tbody>
      </table>
    </div>
  );
}

/**
 * Products sold with no known cost, largest revenue first, with how much of
 * the store's revenue each would bring into the margin figures.
 */
function CostsTable({ rows, storeRevenue }: { rows: readonly ProductRow[]; storeRevenue: number }) {
  const missing = rows.filter((row) => row.units > 0 && row.costSource === "unknown");
  const total = missing.reduce((sum, row) => sum + row.revenue, 0);
  // Running revenue down the list, worked out before rendering.
  const running = missing.reduce<number[]>((acc, row) => {
    acc.push((acc[acc.length - 1] ?? 0) + row.revenue);
    return acc;
  }, []);
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {missing.length.toLocaleString()} products sold this period have no known cost:{" "}
        {pct(storeRevenue > 0 ? total / storeRevenue : 0)} of revenue. Costs found for the first
        rows bring the most revenue into the margin figures: a supplier&rsquo;s price sheet uploaded
        under Supplier price updates fills them for every listing it matches.
      </p>
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[700px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 font-medium">Supplier marker</th>
              <th className="px-3 py-2 text-right font-medium">Revenue</th>
              <th className="px-3 py-2 text-right font-medium">Share of revenue</th>
              <th className="px-3 py-2 text-right font-medium">Running share</th>
            </tr>
          </thead>
          <tbody>
            {missing.slice(0, SHOWN).map((row, index) => {
              return (
                <tr key={row.productId} className="border-t">
                  <td className="px-3 py-2">
                    <Link
                      href={`/products/${row.productId}`}
                      className="line-clamp-1 hover:underline"
                    >
                      {row.name}
                    </Link>
                    {row.sku ? (
                      <span className="font-mono text-xs text-muted-foreground">{row.sku}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 font-mono text-xs">{row.supplierTag ?? "—"}</td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCurrency(row.revenue)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {pct(storeRevenue > 0 ? row.revenue / storeRevenue : 0, 1)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {pct(storeRevenue > 0 ? (running[index] ?? 0) / storeRevenue : 0, 1)}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

type Reader = { pricing: boolean; marketing: boolean };

/**
 * The metric contract applied to the store (PI-01): commercial figures, then
 * advertising, each shown only to readers its audience allows. A figure that
 * cannot be computed reads as such, in a neutral tone, never as a number.
 */
function EconomicsPanel({
  economics,
  reader,
}: {
  economics: Awaited<ReturnType<typeof getProductIntelligence>>["economics"];
  reader: Reader;
}) {
  const commercial: { key: MetricKey; label?: string; figure: Figure }[] = [
    { key: "net_sales", figure: economics.netSales },
    { key: "contribution_before_ads", figure: economics.contributionBeforeAds },
    {
      key: "break_even_roas",
      label: "Break-even ROAS (floor)",
      figure: economics.breakEvenRoasFloor,
    },
  ];
  const advertising: { key: MetricKey; figure: Figure }[] = [
    { key: "ad_spend", figure: economics.adSpend },
    { key: "attributed_sales", figure: economics.attributedSales },
    { key: "acos", figure: economics.acos },
    { key: "roas", figure: economics.roas },
    { key: "tacos", figure: economics.tacos },
    { key: "blended", figure: economics.blended },
    { key: "contribution_after_ads", figure: economics.contributionAfterAds },
    { key: "contribution_margin_after_ads", figure: economics.contributionMarginAfterAds },
  ];
  const shown = <T extends { key: MetricKey }>(list: T[]) =>
    list.filter((item) => audienceAllows(METRICS[item.key].audience, reader));
  const commercialShown = shown(commercial);
  const advertisingShown = shown(advertising);
  if (commercialShown.length === 0 && advertisingShown.length === 0) return null;
  // While every advertising figure waits on the same missing source, one line
  // says so instead of a row of tiles repeating it.
  const spendFigure = economics.adSpend;
  const waitingOn =
    spendFigure.kind === "unavailable" &&
    spendFigure.reason === "not_connected" &&
    advertisingShown.every((item) => item.figure.kind === "unavailable")
      ? spendFigure.note
      : null;
  return (
    <section aria-label="Commercial and advertising economics" className="space-y-2">
      {commercialShown.length ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-3 xl:grid-cols-6">
          {commercialShown.map((item) => (
            <FigureTile
              key={item.key}
              label={item.label ?? METRICS[item.key].label}
              definition={METRICS[item.key].formula}
              figure={item.figure}
              unit={METRICS[item.key].unit}
            />
          ))}
        </div>
      ) : null}
      {advertisingShown.length && waitingOn ? (
        <p className="rounded-lg border bg-card px-3 py-2 text-xs text-muted-foreground">
          <span className="font-medium text-foreground">Advertising · not connected.</span>{" "}
          {waitingOn}. Shown here once it is:{" "}
          {advertisingShown.map((item) => METRICS[item.key].label).join(", ")}.
        </p>
      ) : advertisingShown.length ? (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4 xl:grid-cols-8">
          {advertisingShown.map((item) => (
            <FigureTile
              key={item.key}
              label={METRICS[item.key].label}
              definition={METRICS[item.key].formula}
              figure={item.figure}
              unit={METRICS[item.key].unit}
            />
          ))}
        </div>
      ) : null}
    </section>
  );
}

function FigureTile({
  label,
  definition,
  figure,
  unit,
}: {
  label: string;
  definition: string;
  figure: Figure;
  unit: (typeof METRICS)[MetricKey]["unit"];
}) {
  const shown = displayFigure(figure, unit);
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
      </p>
      {shown.detail && shown.detail !== shown.text ? (
        <p className="mt-0.5 text-[11px] text-muted-foreground">{shown.detail}</p>
      ) : null}
    </div>
  );
}

const SOURCE_TONE: Record<SourceState, "secondary" | "outline" | "destructive"> = {
  connected: "secondary",
  partial: "outline",
  stale: "destructive",
  not_connected: "outline",
};
const SOURCE_LABEL: Record<SourceState, string> = {
  connected: "Connected",
  partial: "Partial",
  stale: "Stale",
  not_connected: "Not connected",
};

/** Where every source stands; cost sources are pricing data. */
function SourcesPanel({ sources, maySeeCost }: { sources: SourceStatus[]; maySeeCost: boolean }) {
  const COST_SOURCES = ["current_cost", "historical_cost", "direct_costs"];
  const list = sources.filter((s) => maySeeCost || !COST_SOURCES.includes(s.key));
  return (
    <details className="rounded-md border px-4 py-3 text-xs">
      <summary className="cursor-pointer font-medium">
        Data sources · {list.filter((s) => s.state === "not_connected").length} not connected
      </summary>
      <ul className="mt-2 divide-y">
        {list.map((s) => (
          <li key={s.key} className="flex flex-wrap items-baseline gap-x-3 gap-y-1 py-1.5">
            <Badge variant={SOURCE_TONE[s.state]}>{SOURCE_LABEL[s.state]}</Badge>
            <span className="font-medium text-foreground">{s.label}</span>
            <span className="text-muted-foreground">{s.provides}</span>
            <span className="text-muted-foreground">· {s.detail}</span>
          </li>
        ))}
      </ul>
    </details>
  );
}

/**
 * Products sold with a known current cost, by gross profit, margin or sales:
 * a large seller losing money stands apart from a smaller one earning well.
 * Products with no cost are counted and left to Costs to find; they are
 * never ranked here.
 */
function ProfitabilityTable({
  rows,
  sort,
  sortHref,
  costsHref,
}: {
  rows: readonly ProductRow[];
  sort: SortKey;
  sortHref: (key: SortKey) => string;
  costsHref: string;
}) {
  const sold = rows.filter((row) => row.units > 0);
  const costed = sold.filter((row) => row.grossProfit != null && row.margin != null);
  const uncosted = sold.length - costed.length;
  const sorted = [...costed].sort((a, b) => {
    const diff =
      sort === "revenue"
        ? b.revenue - a.revenue
        : sort === "margin"
          ? b.margin! - a.margin!
          : b.grossProfit! - a.grossProfit!;
    return diff || b.revenue - a.revenue || a.productId.localeCompare(b.productId);
  });
  return (
    <div className="space-y-2">
      <p className="text-xs text-muted-foreground">
        {costed.length.toLocaleString()} products sold have a known current cost; gross profit is an
        estimate at that cost, not historical cost of goods.{" "}
        {uncosted > 0 ? (
          <>
            {uncosted.toLocaleString()} without one are not ranked:{" "}
            <Link href={costsHref} className="text-primary hover:underline">
              Costs to find
            </Link>
            .{" "}
          </>
        ) : null}
        Contribution before and after advertising follow when direct selling costs and advertising
        spend are connected. The break-even ROAS floor is on the gross margin; those costs can only
        raise it.
      </p>
      <nav aria-label="Sort" className="flex flex-wrap items-center gap-2 text-xs">
        <span className="text-muted-foreground">Sort by</span>
        {SORTS.map((s) => (
          <Pill key={s.key} href={sortHref(s.key)} active={s.key === sort}>
            {s.label}
          </Pill>
        ))}
      </nav>
      <div className="relative overflow-x-auto rounded-lg border">
        <table className="w-full min-w-[860px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-3 py-2 font-medium">Product</th>
              <th className="px-3 py-2 text-right font-medium">Units</th>
              <th className="px-3 py-2 text-right font-medium">Sales</th>
              <th className="px-3 py-2 text-right font-medium">Unit cost</th>
              <th className="px-3 py-2 text-right font-medium">Gross profit (est.)</th>
              <th className="px-3 py-2 text-right font-medium">Margin (est.)</th>
              <th className="px-3 py-2 text-right font-medium">Break-even ROAS (floor)</th>
            </tr>
          </thead>
          <tbody>
            {sorted.slice(0, SHOWN).map((row) => {
              const breakEven = displayFigure(
                breakEvenRoasFloorOf(productMarginFigure(row)),
                "multiple",
              );
              return (
                <tr key={row.productId} className="border-t align-top">
                  <td className="px-3 py-2">
                    <Link
                      href={`/products/${row.productId}`}
                      className="line-clamp-1 font-medium hover:underline"
                    >
                      {row.name}
                    </Link>
                    {row.sku ? (
                      <span className="font-mono text-xs text-muted-foreground">{row.sku}</span>
                    ) : null}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.units.toLocaleString()}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {formatCurrency(row.revenue)}
                  </td>
                  <td className="px-3 py-2 text-right tabular-nums">
                    {row.unitCost == null ? "—" : formatCurrency(row.unitCost)}
                    <span className="block text-[11px] text-muted-foreground">
                      {COST_LABEL[row.costSource]}
                      {row.costFromDraft ? " (draft)" : ""}
                    </span>
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${row.grossProfit! < 0 ? "text-destructive" : ""}`}
                  >
                    {formatCurrency(row.grossProfit!)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${row.margin! < 0 ? "text-destructive" : ""}`}
                  >
                    {pct(row.margin, 1)}
                  </td>
                  <td
                    className={`px-3 py-2 text-right tabular-nums ${breakEven.available ? "" : "text-muted-foreground"}`}
                  >
                    {breakEven.text}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
        {sorted.length === 0 ? (
          <p className="px-4 py-6 text-center text-sm text-muted-foreground">
            No product sold this period has a known cost.
          </p>
        ) : null}
        {sorted.length > SHOWN ? (
          <p className="border-t px-4 py-2 text-xs text-muted-foreground">
            Showing the first {SHOWN} of {sorted.length.toLocaleString()}.
          </p>
        ) : null}
      </div>
    </div>
  );
}
