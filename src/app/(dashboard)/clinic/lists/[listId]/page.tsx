import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft, Search } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { loadClinicActor } from "@/server/services/clinic/access";
import {
  ClinicAccessError,
  MAX_LIST_LINES,
  MIN_SEARCH_CHARS,
  PRICE_SOURCE_LABELS,
} from "@/server/services/clinic/rules";
import { getSupplyList, searchListableVariants } from "@/server/services/clinic/supply-lists";

import { AddListLineForm, ListLineForm, StartDraftForm } from "../../forms";

export const metadata = { title: "Supply list" };
export const dynamic = "force-dynamic";

type Props = {
  params: Promise<{ listId: string }>;
  searchParams: Promise<{ q?: string | string[] }>;
};

export default async function SupplyListPage({
  params,
  searchParams,
}: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.CLINIC_ACCESS);
  const actor = await loadClinicActor(user);
  const { listId } = await params;
  const { q } = await searchParams;
  const query = (Array.isArray(q) ? q[0] : q)?.trim().slice(0, 80) ?? "";

  const list = await getSupplyList(actor, listId).catch((error: unknown) => {
    // A list the actor cannot see answers as one that does not exist.
    if (error instanceof ClinicAccessError) return null;
    throw error;
  });
  if (!list) notFound();
  const results =
    list.canEdit && query.length >= MIN_SEARCH_CHARS
      ? await searchListableVariants(actor, listId, query)
      : [];
  const gone = list.lines.filter((line) => !line.available).length;

  return (
    <div className="space-y-6">
      <PageHeader
        title={list.name}
        description={`Supply list for ${list.siteName}, ${list.accountName}. Products come from the ${list.storeName} catalogue.`}
        breadcrumb={
          <Link
            href={`/clinic/accounts/${list.accountId}`}
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> {list.accountName}
          </Link>
        }
      />
      <div className="space-y-4 px-4 pb-8 md:px-6">
        <Card>
          <CardHeader>
            <CardTitle>Products on this list</CardTitle>
            <CardDescription>
              {`${list.lines.length} of up to ${MAX_LIST_LINES} lines.`} The price shown is the
              storefront&apos;s list price today:{" "}
              {PRICE_SOURCE_LABELS.list_unverified.toLowerCase()}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {gone > 0 ? (
              <p role="status" className="text-sm text-destructive">
                {gone} line{gone === 1 ? " is" : "s are"} no longer in the catalogue and cannot be
                reordered. Remove {gone === 1 ? "it" : "them"} or ask staff about a replacement.
              </p>
            ) : null}
            {list.lines.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                Nothing on this list yet. Search the catalogue below to add products.
              </p>
            ) : (
              <ul className="divide-y" data-testid="supply-list-lines">
                {list.lines.map((line) => (
                  <li
                    key={line.id}
                    className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between"
                  >
                    <div className="min-w-0">
                      <p className="break-words font-medium">{line.productName}</p>
                      <p className="break-words text-xs text-muted-foreground">
                        SKU {line.sku}
                        {line.packDescription ? ` · ${line.packDescription}` : ""}
                        {line.listPrice != null ? ` · ${formatCurrency(line.listPrice)} list` : ""}
                      </p>
                      {!line.available ? (
                        <Badge variant="destructive" className="mt-1">
                          No longer in the catalogue
                        </Badge>
                      ) : null}
                    </div>
                    {list.canEdit ? (
                      <ListLineForm lineId={line.id} sku={line.sku} defaultQty={line.defaultQty} />
                    ) : (
                      <span className="text-sm tabular-nums">Usual quantity {line.defaultQty}</span>
                    )}
                  </li>
                ))}
              </ul>
            )}
            {list.canEdit && list.lines.length > 0 ? <StartDraftForm listId={list.id} /> : null}
          </CardContent>
        </Card>

        {list.canEdit ? (
          <Card>
            <CardHeader>
              <CardTitle>Add a product</CardTitle>
              <CardDescription>
                Search the {list.storeName} catalogue by SKU or by words in the name, at least{" "}
                {MIN_SEARCH_CHARS} characters.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              <form method="get" className="flex flex-wrap items-center gap-2">
                <label htmlFor="clinic-product-search" className="sr-only">
                  Search the catalogue
                </label>
                <input
                  id="clinic-product-search"
                  name="q"
                  defaultValue={query}
                  minLength={MIN_SEARCH_CHARS}
                  maxLength={80}
                  placeholder="SKU or product name"
                  className="h-9 w-64 max-w-full rounded-md border border-input bg-background px-2 text-sm"
                />
                <Button type="submit" variant="outline">
                  <Search />
                  Search
                </Button>
              </form>
              {query.length >= MIN_SEARCH_CHARS && results.length === 0 ? (
                <p className="text-sm text-muted-foreground">
                  No product in this catalogue matches &ldquo;{query}&rdquo;.
                </p>
              ) : null}
              {results.length > 0 ? (
                <ul className="divide-y" data-testid="clinic-search-results">
                  {results.map((result) => (
                    <li
                      key={result.variantId}
                      className="flex flex-col gap-2 py-3 lg:flex-row lg:items-center lg:justify-between"
                    >
                      <div className="min-w-0">
                        <p className="break-words font-medium">{result.productName}</p>
                        <p className="break-words text-xs text-muted-foreground">
                          SKU {result.sku}
                          {result.packDescription ? ` · ${result.packDescription}` : ""} ·{" "}
                          {formatCurrency(result.listPrice)} list
                        </p>
                      </div>
                      {result.onList ? (
                        <Badge variant="outline">On this list</Badge>
                      ) : (
                        <AddListLineForm
                          listId={list.id}
                          variantId={result.variantId}
                          sku={result.sku}
                        />
                      )}
                    </li>
                  ))}
                </ul>
              ) : null}
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
