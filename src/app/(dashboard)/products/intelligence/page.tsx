import Link from "next/link";
import { Info } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  CLASSIFICATION_KEYS,
  CLASSIFICATIONS,
  getProductIntelligence,
  listIntelligenceStores,
  parseClassification,
  parsePeriod,
  PERIODS,
  RULES,
  type Classification,
  type CostSource,
  type ProductRow,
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
};

export default async function ProductIntelligencePage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string; period?: string; c?: string }>;
}) {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_VIEW);
  // Costs and margins are pricing data: shown to those who may see pricing.
  const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];
  const period = parsePeriod(params.period);
  // Classifications that reveal a margin are pricing data, as costs are.
  const COST_BASED: Classification[] = ["margin_risk", "cost_unknown"];
  const requested = parseClassification(params.c);
  const filter =
    requested && (maySeeCost || !COST_BASED.includes(requested)) ? requested : undefined;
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
  const href = (next: { store?: string; period?: string; c?: string | null }) => {
    const qs = new URLSearchParams();
    qs.set("store", next.store ?? store.id);
    qs.set("period", next.period ?? period.key);
    const c = next.c === undefined ? filter : next.c;
    if (c) qs.set("c", c);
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
            label="Product revenue"
            value={formatCurrency(summary.revenue)}
            note="ex tax, sales only"
          />
          {maySeeCost ? (
            <>
              <Tile
                label="Gross profit (est.)"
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

        <nav aria-label="Classifications" className="flex flex-wrap gap-2">
          <Pill href={href({ c: null })} active={!filter}>
            All · {data.rows.length.toLocaleString()}
          </Pill>
          {CLASSIFICATION_KEYS.filter(
            (key) => maySeeCost || (key !== "margin_risk" && key !== "cost_unknown"),
          ).map((key) => (
            <Pill key={key} href={href({ c: key })} active={filter === key}>
              {CLASSIFICATIONS[key].label} · {summary.counts[key].toLocaleString()}
            </Pill>
          ))}
        </nav>

        {filter ? (
          <p className="text-xs text-muted-foreground">
            <span className="font-medium text-foreground">{CLASSIFICATIONS[filter].label}:</span>{" "}
            {CLASSIFICATIONS[filter].rule} Suggested: {CLASSIFICATIONS[filter].action.toLowerCase()}
            .
          </p>
        ) : null}

        <div className="relative overflow-x-auto rounded-lg border">
          <table className="w-full min-w-[900px] text-sm">
            <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
              <tr>
                <th className="px-3 py-2 font-medium">Product</th>
                <th className="px-3 py-2 text-right font-medium">Revenue</th>
                <th className="px-3 py-2 text-right font-medium">Units</th>
                <th className="px-3 py-2 text-right font-medium">Trend</th>
                <th className="px-3 py-2 text-right font-medium">Avg price</th>
                {maySeeCost ? <th className="px-3 py-2 text-right font-medium">Margin</th> : null}
                <th className="px-3 py-2 font-medium">Classification</th>
                <th className="px-3 py-2 font-medium">Recommended action</th>
              </tr>
            </thead>
            <tbody>
              {rows.slice(0, SHOWN).map((row) => (
                <Row key={row.productId} row={row} maySeeCost={maySeeCost} />
              ))}
            </tbody>
          </table>
          {rows.length === 0 ? (
            <p className="px-4 py-6 text-center text-sm text-muted-foreground">No products here.</p>
          ) : null}
          {rows.length > SHOWN ? (
            <p className="border-t px-4 py-2 text-xs text-muted-foreground">
              Showing the {SHOWN} with the most revenue of {rows.length.toLocaleString()}.
            </p>
          ) : null}
        </div>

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

        <p className="flex items-start gap-2 text-xs text-muted-foreground">
          <Info className="mt-0.5 h-3.5 w-3.5 shrink-0" aria-hidden />
          Not yet here: product-level traffic and conversion (needs the GA4 item report),
          advertising spend and return (needs the Google and Microsoft Ads data), and stock and lead
          times. Those classifications follow when the data does.
        </p>
      </div>
    </div>
  );
}

function Row({ row, maySeeCost }: { row: ProductRow; maySeeCost: boolean }) {
  const classifications = maySeeCost
    ? row.classifications
    : row.classifications.filter((key) => key !== "margin_risk" && key !== "cost_unknown");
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
