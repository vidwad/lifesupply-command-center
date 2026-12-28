import Link from "next/link";
import { ArrowLeft, PackagePlus } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { formatDate, formatNumber } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { listCandidateQueueStores } from "@/server/services/product-studio/candidate-queue";
import { MAX_BATCH_SIZE } from "@/server/services/product-studio/limits";
import {
  listSupplierNewProducts,
  SUPPLIER_NEW_PRODUCT_LIMIT,
} from "@/server/services/product-studio/supplier-new-products";

import { BULK_STUDIO_FORM_ID, BulkStudioBar } from "../../bulk-studio-bar";

export const metadata = { title: "New from a supplier's sheet" };
export const dynamic = "force-dynamic";

type SearchParams = { store?: string };

/**
 * Products created from a supplier's sheet (docs/46 §5.5): hidden drafts with
 * the supplier's own words and no image, flagged here until each has a
 * Studio project. Ticking and opening uses the products list's bulk action,
 * which creates projects and queues no research or generation.
 */
export default async function SupplierNewProductsPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  // The same two permissions as the Product Studio list page.
  await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  const params = await searchParams;
  const stores = await listCandidateQueueStores();
  const store = stores.find((s) => s.id === params.store) ?? stores[0];

  if (!store) {
    return (
      <div>
        <PageHeader title="New from a supplier's sheet" />
        <div className="p-4 md:p-6">
          <EmptyState
            icon={PackagePlus}
            title="No stores"
            description="Create a store under Admin → Stores first."
          />
        </div>
      </div>
    );
  }

  const list = await listSupplierNewProducts(store.id);

  return (
    <div>
      <PageHeader
        title="New from a supplier's sheet"
        description={`Products created on ${store.name} from a supplier's price sheet. Each is a hidden draft carrying the supplier's description and no image, and needs images and a full description before it is shown.`}
        breadcrumb={
          <Link href="/products/studio" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Product Studio
          </Link>
        }
        actions={
          stores.length > 1 ? (
            <nav aria-label="Store" className="flex flex-wrap items-center gap-2">
              {stores.map((s) => (
                <Link
                  key={s.id}
                  href={`/products/studio/supplier-new?store=${encodeURIComponent(s.id)}`}
                  aria-current={s.id === store.id ? "page" : undefined}
                  className={
                    s.id === store.id
                      ? "rounded-md bg-primary px-3 py-2 text-sm font-medium text-primary-foreground"
                      : "rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
                  }
                >
                  {s.name}
                </Link>
              ))}
            </nav>
          ) : undefined
        }
      />

      <div className="space-y-6 p-4 md:p-6">
        <div
          className="flex flex-wrap items-center gap-2 text-xs"
          data-testid="supplier-new-summary"
        >
          <Badge variant="warning" className="tabular-nums">
            {formatNumber(list.ready)} need Product Studio
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(list.inStudio)} in Product Studio
          </Badge>
          <Badge variant="outline" className="tabular-nums">
            {formatNumber(list.waitingForSync)} waiting for the product sync
          </Badge>
        </div>

        {list.rows.length === 0 ? (
          <EmptyState
            icon={PackagePlus}
            title="Nothing created yet"
            description={`No product has been created on ${store.name} from a supplier's sheet. Products marked to add in an approved supplier price update appear here once they are created.`}
          />
        ) : (
          <Card>
            <CardHeader className="pb-3">
              <CardTitle className="text-base">Created products</CardTitle>
              <CardDescription className="text-xs">
                Tick products and open them in Product Studio, at most {MAX_BATCH_SIZE} at a time. A
                product can be ticked once a product sync has read it from the store.
                {list.truncated
                  ? ` Showing the newest ${formatNumber(SUPPLIER_NEW_PRODUCT_LIMIT)}.`
                  : ""}
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-3 p-0">
              {list.ready > 0 ? (
                <div className="px-4 md:px-6">
                  <BulkStudioBar />
                </div>
              ) : null}
              <DataTable className="rounded-none border-0">
                <THead>
                  <TR>
                    <TH className="w-10">
                      <span className="sr-only">Select</span>
                    </TH>
                    <TH>Product</TH>
                    <TH>Created</TH>
                    <TH>Product Studio</TH>
                  </TR>
                </THead>
                <TBody>
                  {list.rows.map((row) => (
                    <TR key={`${row.supplierPriceUpdateId}:${row.sku}`}>
                      <TD className="relative">
                        {row.productId && !row.studioProjectId ? (
                          <input
                            type="checkbox"
                            name="productId"
                            value={row.productId}
                            form={BULK_STUDIO_FORM_ID}
                            aria-label={`Select ${row.name} for Product Studio`}
                            className="h-4 w-4 accent-primary"
                          />
                        ) : null}
                      </TD>
                      <TD className="min-w-[14rem]">
                        {row.productId ? (
                          <Link
                            href={`/products/${row.productId}`}
                            className="font-medium hover:underline"
                          >
                            {row.name}
                          </Link>
                        ) : (
                          <span className="font-medium">{row.name}</span>
                        )}
                        <div className="font-mono text-xs text-muted-foreground">{row.sku}</div>
                      </TD>
                      <TD className="whitespace-nowrap text-muted-foreground">
                        {row.createdAt ? formatDate(row.createdAt) : "not recorded"}
                      </TD>
                      <TD className="whitespace-nowrap">
                        {row.studioProjectId ? (
                          <Link
                            href={`/products/studio/${row.studioProjectId}`}
                            className="hover:underline"
                          >
                            {(row.studioStatus ?? "project").replaceAll("_", " ")}
                          </Link>
                        ) : row.productId ? (
                          <Badge variant="warning">needs Product Studio</Badge>
                        ) : (
                          <span className="text-muted-foreground">
                            waiting for the product sync
                          </span>
                        )}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </DataTable>
            </CardContent>
          </Card>
        )}
      </div>
    </div>
  );
}
