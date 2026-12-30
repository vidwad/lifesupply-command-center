/**
 * The product's Product Intelligence view on its own page (phase 2,
 * 2026-12-30): its classifications and recommended action over the last 90
 * days, from the same shared figures as /products/intelligence. Rendered in
 * its own Suspense boundary, so a cold load of those figures never holds up
 * the rest of the page.
 */
import Link from "next/link";
import { Lightbulb } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import {
  CLASSIFICATIONS,
  getProductIntelligence,
  type Classification,
} from "@/server/services/product-intelligence";

const PRICING_BASED: Classification[] = [
  "margin_risk",
  "cost_unknown",
  "above_market",
  "room_to_raise",
];
const pct = (value: number | null) => (value == null ? "—" : `${(value * 100).toFixed(0)}%`);

export async function ProductIntelligenceCard({
  productId,
  storeId,
  maySeeCost,
  maySeeStudio = false,
}: {
  productId: string;
  storeId: string;
  maySeeCost: boolean;
  maySeeStudio?: boolean;
}): Promise<React.JSX.Element | null> {
  // The figures are a side view: if they cannot be loaded, the card is left
  // out rather than taking the product page down with it.
  let data: Awaited<ReturnType<typeof getProductIntelligence>>;
  try {
    data = await getProductIntelligence(storeId, "90d");
  } catch {
    return null;
  }
  const row = data.rows.find((r) => r.productId === productId);
  const classifications = row
    ? maySeeCost
      ? row.classifications
      : row.classifications.filter((key) => !PRICING_BASED.includes(key))
    : [];
  return (
    <Card>
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <Lightbulb className="h-4 w-4" aria-hidden /> Product Intelligence
        </CardTitle>
      </CardHeader>
      <CardContent className="space-y-3 text-sm">
        {!row ? (
          <p className="text-muted-foreground">No sales on its store in the last year.</p>
        ) : (
          <>
            {classifications.length > 0 ? (
              <div className="flex flex-wrap gap-1">
                {classifications.map((key) => (
                  <Badge key={key} variant="outline">
                    {CLASSIFICATIONS[key].label}
                  </Badge>
                ))}
              </div>
            ) : null}
            <p>
              <span className="font-medium">Recommended: </span>
              {classifications[0] ? CLASSIFICATIONS[classifications[0]].action : "nothing pressing"}
              .
            </p>
            <dl className="grid grid-cols-2 gap-x-3 gap-y-1 text-xs">
              <dt className="text-muted-foreground">Revenue, 90 days</dt>
              <dd className="text-right tabular-nums">{formatCurrency(row.revenue)}</dd>
              <dt className="text-muted-foreground">Trend</dt>
              <dd className="text-right tabular-nums">
                {row.growth == null
                  ? row.units > 0
                    ? "new"
                    : "—"
                  : `${row.growth >= 0 ? "+" : ""}${(row.growth * 100).toFixed(0)}%`}
              </dd>
              <dt className="text-muted-foreground">Buyers in two or more orders (year)</dt>
              <dd className="text-right tabular-nums">{row.repeatCustomers}</dd>
              {maySeeCost ? (
                <>
                  <dt className="text-muted-foreground">Margin (est.)</dt>
                  <dd className="text-right tabular-nums">
                    {pct(row.margin)}{" "}
                    <span className="text-muted-foreground">
                      {row.costSource === "store"
                        ? "store cost"
                        : row.costSource === "supplier_sheet"
                          ? `supplier sheet${row.costFromDraft ? " (draft)" : ""}`
                          : "no cost"}
                    </span>
                  </dd>
                  <dt className="text-muted-foreground">Price vs market (CAD)</dt>
                  <dd className="text-right tabular-nums">
                    {row.priceVsMarket == null
                      ? "—"
                      : `${row.priceVsMarket >= 0 ? "+" : ""}${(row.priceVsMarket * 100).toFixed(0)}%`}
                  </dd>
                </>
              ) : null}
            </dl>
            <p className="flex flex-wrap gap-3 text-xs">
              {row.studioProjectId && maySeeStudio ? (
                <Link
                  href={`/products/studio/${row.studioProjectId}`}
                  className="text-primary hover:underline"
                >
                  Studio project ({(row.studioStatus ?? "").replaceAll("_", " ")})
                </Link>
              ) : null}
              <Link
                href={`/products/intelligence?store=${storeId}&period=90d`}
                className="text-primary hover:underline"
              >
                All products
              </Link>
            </p>
          </>
        )}
      </CardContent>
    </Card>
  );
}
