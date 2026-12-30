import { Suspense } from "react";
import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Camera, ShieldAlert, Star } from "lucide-react";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardHeader, CardTitle } from "@/components/ui/card";
import { AssistantPageContext } from "@/components/ai/assistant/page-context";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatCurrency, formatDate, formatPercent } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { getProductById } from "@/server/services/products";
import { knownCost, variantMargin } from "@/server/services/products/sale-lines";
import { requirePermission, userHasPermission } from "@/server/permissions";

import { ProductIntelligenceCard } from "./intelligence-card";

export const dynamic = "force-dynamic";

type Props = { params: Promise<{ id: string }> };

export async function generateMetadata({ params }: Props) {
  const { id } = await params;
  const product = await getProductById(id);
  return { title: product ? product.name : "Product" };
}

export default async function ProductDetailPage({ params }: Props) {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_VIEW);
  const { id } = await params;
  const product = await getProductById(id);
  if (!product) notFound();

  // Cost, margin and gross profit are pricing figures: shown only to
  // pricing.view, as on Product Intelligence (2026-12-29).
  const maySeeCost = userHasPermission(user, PERMISSIONS.PRICING_VIEW);
  const sales = product.sales90d;
  // The store no longer lists this product (store-removal.ts, 2026-11-11).
  // The row stays for its history; the page says so and offers no new work.
  const removed = product.deletedAt;
  const storeName = product.store?.name ?? "its store";

  return (
    <div>
      <AssistantPageContext
        value={{
          route: "/products/[id]",
          title: product.name,
          entity: { type: "product", id: product.id, label: product.name },
          storeId: product.store?.id,
          figures: [
            { label: "SKU", value: product.sku ?? "—" },
            { label: "Category", value: product.category?.name ?? "Uncategorized" },
            {
              label: "Price",
              value: product.variants[0] ? formatCurrency(product.variants[0].price) : "—",
            },
            { label: "Revenue, 90 days", value: formatCurrency(product.sales90d.revenue) },
            { label: "Units, 90 days", value: String(product.sales90d.quantity) },
            ...(maySeeCost
              ? [
                  {
                    label: "Margin, 90 days",
                    value:
                      sales.orderLines === 0
                        ? "no sales"
                        : sales.margin != null
                          ? formatPercent(sales.margin, 1)
                          : "unknown cost",
                  },
                ]
              : []),
          ],
        }}
      />
      <PageHeader
        title={product.name}
        description={`${product.category?.name ?? "Uncategorized"} • ${product.store?.name ?? "—"}`}
        breadcrumb={
          <Link href="/products" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Products
          </Link>
        }
        actions={
          <div className="flex flex-wrap gap-2">
            {!removed &&
            userHasPermission(user, PERMISSIONS.PRODUCTS_UPDATE) &&
            userHasPermission(user, PERMISSIONS.AI_USE) ? (
              <Button asChild size="sm" variant="outline">
                <Link href={`/products/studio/new?productId=${product.id}`}>
                  <Camera /> Open in Product Studio
                </Link>
              </Button>
            ) : null}
            {removed ? (
              <Badge variant="destructive">Removed from store</Badge>
            ) : (
              <Badge variant="outline">{product.status}</Badge>
            )}
            {product.isFeatured && (
              <Badge variant="warning">
                <Star className="mr-1 h-3 w-3" /> Featured
              </Badge>
            )}
          </div>
        }
      />

      {removed ? (
        <div className="mx-4 mt-4 flex gap-3 rounded-md border border-destructive/40 bg-destructive/5 p-4 text-sm text-destructive md:mx-6">
          <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0" />
          <div>
            <p className="font-medium">This product is no longer listed on {storeName}.</p>
            <p className="mt-1">
              The store removed the listing; the Command Center noticed on {formatDate(removed)}.
              Its order history, supplier mappings and Product Studio projects are kept. It no
              longer appears in the products list and nothing can be published to it. If the item is
              still sold under another listing, that listing is a separate product here.
            </p>
          </div>
        </div>
      ) : null}

      <div className="grid grid-cols-1 gap-6 p-4 md:p-6 lg:grid-cols-3">
        <div className="space-y-6 lg:col-span-2">
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Variants & inventory</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              <DataTable className="rounded-none border-0">
                <THead>
                  <tr>
                    <TH>SKU</TH>
                    <TH>Option</TH>
                    <TH align="right">Price</TH>
                    {maySeeCost ? (
                      <>
                        <TH align="right">Cost</TH>
                        <TH align="right">Margin</TH>
                      </>
                    ) : null}
                    <TH align="right">Stock</TH>
                  </tr>
                </THead>
                <TBody>
                  {product.variants.map((v) => {
                    const cost = knownCost(v.costPrice);
                    const m = variantMargin(v.price, v.costPrice);
                    return (
                      <TR key={v.id}>
                        <TD className="font-mono text-xs">{v.sku}</TD>
                        <TD>{v.optionSummary ?? "Default"}</TD>
                        <TD align="right" className="tabular-nums">
                          {formatCurrency(v.price)}
                        </TD>
                        {maySeeCost ? (
                          <>
                            <TD align="right" className="tabular-nums text-muted-foreground">
                              {cost != null ? formatCurrency(cost) : "—"}
                            </TD>
                            <TD align="right" className="tabular-nums">
                              {m != null ? formatPercent(m, 1) : "—"}
                            </TD>
                          </>
                        ) : null}
                        <TD align="right" className="tabular-nums">
                          {v.stockLevel != null ? v.stockLevel : "—"}
                        </TD>
                      </TR>
                    );
                  })}
                </TBody>
              </DataTable>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Supplier mappings</CardTitle>
            </CardHeader>
            <CardContent className="p-0">
              {product.supplierProducts.length === 0 ? (
                <p className="p-6 text-sm text-muted-foreground">No suppliers mapped.</p>
              ) : (
                <DataTable className="rounded-none border-0">
                  <THead>
                    <tr>
                      <TH>Supplier</TH>
                      <TH>Supplier SKU</TH>
                      {maySeeCost ? <TH align="right">Cost</TH> : null}
                      <TH>Availability</TH>
                      <TH>Preferred</TH>
                    </tr>
                  </THead>
                  <TBody>
                    {product.supplierProducts.map((sp) => (
                      <TR key={sp.id}>
                        <TD>
                          <span className="font-medium">{sp.supplier.name}</span>
                          <div className="text-xs text-muted-foreground">{sp.supplier.code}</div>
                        </TD>
                        <TD className="font-mono text-xs">{sp.supplierSku}</TD>
                        {maySeeCost ? (
                          <TD align="right" className="tabular-nums">
                            {formatCurrency(sp.cost, sp.currency)}
                          </TD>
                        ) : null}
                        <TD className="text-muted-foreground">{sp.availabilityStatus}</TD>
                        <TD>
                          {sp.isPreferred ? (
                            <Badge variant="success">Preferred</Badge>
                          ) : (
                            <span className="text-xs text-muted-foreground">—</span>
                          )}
                        </TD>
                      </TR>
                    ))}
                  </TBody>
                </DataTable>
              )}
            </CardContent>
          </Card>

          {product.description && (
            <Card>
              <CardHeader className="pb-3">
                <CardTitle className="text-base">Description</CardTitle>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-muted-foreground">
                  {product.description}
                </p>
              </CardContent>
            </Card>
          )}
        </div>

        <div className="space-y-6">
          {!removed && product.store?.id ? (
            <Suspense fallback={null}>
              <ProductIntelligenceCard
                productId={product.id}
                storeId={product.store.id}
                maySeeCost={maySeeCost}
                maySeeStudio={
                  userHasPermission(user, PERMISSIONS.PRODUCTS_UPDATE) &&
                  userHasPermission(user, PERMISSIONS.AI_USE)
                }
              />
            </Suspense>
          ) : null}
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Sales — last 90 days</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label="Revenue" value={formatCurrency(sales.revenue)} emphasis />
                <Row label="Units sold" value={String(sales.quantity)} />
                {maySeeCost ? (
                  <>
                    <Row
                      label="Gross profit"
                      value={sales.grossProfit != null ? formatCurrency(sales.grossProfit) : "—"}
                    />
                    <Row
                      label="Margin (order cost)"
                      value={sales.margin != null ? formatPercent(sales.margin, 1) : "—"}
                    />
                  </>
                ) : null}
                <Row label="Order lines" value={String(sales.orderLines)} />
              </dl>
              <p className="mt-3 text-xs text-muted-foreground">
                Cancelled, refunded and declined orders are not counted. Margin here is from the
                cost recorded on each order line.
                {maySeeCost && sales.orderLines > 0
                  ? sales.costedLines === 0
                    ? " No line has a known cost, so gross profit and margin are not shown."
                    : sales.costedLines < sales.orderLines
                      ? ` Gross profit and margin cover the ${sales.costedLines} of ${sales.orderLines} lines with a known cost.`
                      : ""
                  : ""}
              </p>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Catalog quality</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label="Image" value={product.imageStatus.replace("_", " ")} />
                <Row label="Description" value={product.descriptionStatus.replace("_", " ")} />
                <Row label="Status" value={product.status} />
                <Row label="Featured" value={product.isFeatured ? "Yes" : "No"} />
              </dl>
            </CardContent>
          </Card>

          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Source</CardTitle>
            </CardHeader>
            <CardContent>
              <dl className="space-y-2 text-sm">
                <Row label="Brand" value={product.brand ?? "—"} />
                <Row label="Source" value={product.sourceSystem ?? "—"} />
                <Row label="Source ID" value={product.sourceId ?? "—"} />
              </dl>
            </CardContent>
          </Card>
        </div>
      </div>
    </div>
  );
}

function Row({ label, value, emphasis }: { label: string; value: string; emphasis?: boolean }) {
  return (
    <div className="flex items-baseline justify-between gap-2">
      <dt className="text-xs uppercase tracking-wide text-muted-foreground">{label}</dt>
      <dd
        className={emphasis ? "text-base font-semibold tabular-nums" : "font-medium tabular-nums"}
      >
        {value}
      </dd>
    </div>
  );
}
