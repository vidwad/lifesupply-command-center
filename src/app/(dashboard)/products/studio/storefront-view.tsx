/**
 * The Completed tab as a storefront (product owner, 2026-12-29): a category
 * menu, a search box, sorting, and a grid of product tiles with the published
 * photo, the store price and the store category. Server-rendered; every
 * control is a plain link or a GET form. The tile checkboxes join the
 * selection bar's form, so the report, the unattended run and "Delete
 * selected" work here as on the cards.
 */
import Link from "next/link";
import { ChevronLeft, ChevronRight, ExternalLink, ImageOff, Search } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { formatCurrency } from "@/lib/format";
import {
  STOREFRONT_SORTS,
  type StorefrontResult,
  type StorefrontSort,
  type StorefrontTile,
} from "@/server/services/product-studio/storefront";

import { STUDIO_REPORT_FORM_ID } from "./report-bar";

export type StorefrontParams = {
  store?: string;
  cat?: string;
  q?: string;
  order?: StorefrontSort;
  page?: number;
};

export function StorefrontView({
  result,
  params,
  base,
}: {
  result: StorefrontResult;
  params: StorefrontParams;
  /** The list's own parameters (tab, status, listing, batch), kept on every link. */
  base: [string, string][];
}): React.JSX.Element {
  const href = (next: Partial<Record<keyof StorefrontParams, string | number | undefined>>) => {
    const merged = { ...params, page: undefined, ...next };
    const qs = new URLSearchParams(base);
    if (merged.store) qs.set("store", String(merged.store));
    if (merged.cat) qs.set("cat", String(merged.cat));
    if (merged.q) qs.set("q", String(merged.q));
    if (merged.order && merged.order !== "recent") qs.set("order", String(merged.order));
    if (merged.page && Number(merged.page) > 1) qs.set("page", String(merged.page));
    return `/products/studio?${qs.toString()}`;
  };
  const activeDepartment = result.menu.find(
    (entry) => entry.id === params.cat || entry.children.some((c) => c.id === params.cat),
  );
  const menuTotal = result.menu.reduce((sum, e) => sum + e.count, 0) + result.uncategorised;

  const menu = (suffix: string) => (
    <nav aria-label="Categories" className="space-y-4 text-sm">
      <form method="GET" action="/products/studio" role="search" className="flex gap-1">
        {base.map(([key, value], index) => (
          <input key={`${key}-${index}`} type="hidden" name={key} value={value} />
        ))}
        {params.store ? <input type="hidden" name="store" value={params.store} /> : null}
        {params.cat ? <input type="hidden" name="cat" value={params.cat} /> : null}
        {params.order && params.order !== "recent" ? (
          <input type="hidden" name="order" value={params.order} />
        ) : null}
        <label className="sr-only" htmlFor={`storefront-q-${suffix}`}>
          Search completed products
        </label>
        <input
          id={`storefront-q-${suffix}`}
          name="q"
          defaultValue={params.q ?? ""}
          placeholder="Search name or SKU"
          className="h-9 w-full min-w-0 rounded-md border bg-background px-3 text-sm"
        />
        <Button type="submit" size="sm" variant="outline" aria-label="Search">
          <Search className="h-4 w-4" />
        </Button>
      </form>

      {result.stores.length > 1 ? (
        <div>
          <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
            Store
          </p>
          <ul className="space-y-0.5">
            <MenuLink href={href({ store: undefined, cat: undefined })} active={!params.store}>
              All stores
            </MenuLink>
            {result.stores.map((store) => (
              <MenuLink
                key={store.id}
                href={href({ store: store.id, cat: undefined })}
                active={params.store === store.id}
                count={store.count}
              >
                {store.name}
              </MenuLink>
            ))}
          </ul>
        </div>
      ) : null}

      <div>
        <p className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">
          Categories
        </p>
        <ul className="space-y-0.5">
          <MenuLink href={href({ cat: undefined })} active={!params.cat} count={menuTotal}>
            All categories
          </MenuLink>
          {result.menu.map((entry) => (
            <li key={entry.id}>
              <ul className="space-y-0.5">
                <MenuLink
                  href={href({ cat: entry.id })}
                  active={params.cat === entry.id}
                  count={entry.count}
                >
                  {entry.name}
                </MenuLink>
                {activeDepartment?.id === entry.id && entry.children.length > 0 ? (
                  <li>
                    <ul className="ml-3 space-y-0.5 border-l pl-2">
                      {entry.children.map((child) => (
                        <MenuLink
                          key={child.id}
                          href={href({ cat: child.id })}
                          active={params.cat === child.id}
                          count={child.count}
                        >
                          {child.name}
                        </MenuLink>
                      ))}
                    </ul>
                  </li>
                ) : null}
              </ul>
            </li>
          ))}
          {result.uncategorised > 0 ? (
            <MenuLink
              href={href({ cat: "none" })}
              active={params.cat === "none"}
              count={result.uncategorised}
            >
              No category
            </MenuLink>
          ) : null}
        </ul>
      </div>
    </nav>
  );

  const grouped = params.order === "category";

  return (
    <div className="grid gap-6 md:grid-cols-[220px_minmax(0,1fr)]">
      {/* The menu: a column beside the grid, folded away on a phone. */}
      <aside className="hidden md:block">{menu("side")}</aside>
      <details className="rounded-md border p-3 md:hidden">
        <summary className="cursor-pointer text-sm font-medium">Search and categories</summary>
        <div className="mt-3">{menu("panel")}</div>
      </details>

      <div className="min-w-0 space-y-4">
        <div className="flex flex-wrap items-center gap-2">
          <p className="mr-auto text-sm text-muted-foreground">
            {result.total.toLocaleString()} product{result.total === 1 ? "" : "s"}
            {params.q ? ` matching “${params.q}”` : ""}
          </p>
          <span className="text-xs font-medium text-muted-foreground">Sort</span>
          {(Object.keys(STOREFRONT_SORTS) as StorefrontSort[]).map((key) => (
            <Link
              key={key}
              href={href({ order: key })}
              aria-current={(params.order ?? "recent") === key ? "page" : undefined}
              className={
                (params.order ?? "recent") === key
                  ? "rounded-md bg-primary px-2.5 py-1 text-xs font-medium text-primary-foreground"
                  : "rounded-md border px-2.5 py-1 text-xs font-medium text-muted-foreground hover:bg-accent"
              }
            >
              {STOREFRONT_SORTS[key]}
            </Link>
          ))}
        </div>

        {result.tiles.length === 0 ? (
          <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
            No completed products here. Choose another category, store or search.
          </p>
        ) : (
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 xl:grid-cols-4 2xl:grid-cols-5">
            {result.tiles.map((tile, index) => {
              const heading =
                grouped &&
                (index === 0 || result.tiles[index - 1]?.departmentId !== tile.departmentId) ? (
                  <li
                    key={`h-${tile.departmentId ?? "none"}`}
                    className="col-span-full border-b pb-1 pt-3 text-sm font-semibold first:pt-0"
                  >
                    <h3 className="text-sm font-semibold">
                      {tile.departmentName ?? "No category"}
                    </h3>
                  </li>
                ) : null;
              return [heading, <ProductTile key={tile.projectId} tile={tile} />];
            })}
          </ul>
        )}

        {result.pageCount > 1 ? (
          <nav aria-label="Pages" className="flex items-center justify-center gap-3 text-sm">
            {result.page > 1 ? (
              <Button asChild size="sm" variant="outline">
                <Link href={href({ page: result.page - 1 })}>
                  <ChevronLeft className="h-4 w-4" /> Previous
                </Link>
              </Button>
            ) : null}
            <span className="text-muted-foreground">
              Page {result.page} of {result.pageCount}
            </span>
            {result.page < result.pageCount ? (
              <Button asChild size="sm" variant="outline">
                <Link href={href({ page: result.page + 1 })}>
                  Next <ChevronRight className="h-4 w-4" />
                </Link>
              </Button>
            ) : null}
          </nav>
        ) : null}
      </div>
    </div>
  );
}

function MenuLink({
  href,
  active,
  count,
  children,
}: {
  href: string;
  active: boolean;
  count?: number;
  children: React.ReactNode;
}) {
  return (
    <li>
      <Link
        href={href}
        aria-current={active ? "page" : undefined}
        className={
          active
            ? "flex items-center justify-between gap-2 rounded px-2 py-1 font-semibold text-primary"
            : "flex items-center justify-between gap-2 rounded px-2 py-1 text-muted-foreground hover:bg-accent hover:text-foreground"
        }
      >
        <span className="min-w-0 truncate">{children}</span>
        {count != null ? <span className="text-xs tabular-nums">{count}</span> : null}
      </Link>
    </li>
  );
}

function ProductTile({ tile }: { tile: StorefrontTile }) {
  const projectHref = `/products/studio/${tile.projectId}`;
  return (
    <li className="group relative flex flex-col overflow-hidden rounded-lg border bg-card">
      <div className="absolute left-2 top-2 z-10 rounded bg-background/90 p-1 shadow-sm">
        <input
          type="checkbox"
          name="id"
          value={tile.projectId}
          form={STUDIO_REPORT_FORM_ID}
          aria-label={`Select ${tile.title}`}
          className="block h-4 w-4 accent-primary"
        />
      </div>
      <Link
        href={projectHref}
        className="block aspect-square bg-white"
        tabIndex={-1}
        aria-hidden="true"
      >
        {tile.imageAssetId ? (
          // eslint-disable-next-line @next/next/no-img-element -- an authenticated API route
          <img
            src={`/api/product-studio/assets/${tile.imageAssetId}?size=thumb`}
            alt=""
            loading="lazy"
            className="h-full w-full object-contain p-2 transition-transform group-hover:scale-[1.02]"
          />
        ) : (
          <span className="flex h-full w-full items-center justify-center text-muted-foreground">
            <ImageOff className="h-8 w-8" aria-hidden />
            <span className="sr-only">No image</span>
          </span>
        )}
      </Link>
      <div className="flex flex-1 flex-col gap-1 border-t p-3">
        <p className="truncate text-xs text-muted-foreground">
          {tile.categoryName ?? "No category"}
        </p>
        <Link
          href={projectHref}
          className="line-clamp-2 text-sm font-medium leading-snug hover:underline"
        >
          {tile.title}
        </Link>
        {tile.sku ? <p className="font-mono text-xs text-muted-foreground">{tile.sku}</p> : null}
        <div className="mt-auto flex flex-wrap items-baseline gap-x-2 pt-1">
          {tile.price == null ? (
            <span className="text-sm text-muted-foreground">No price</span>
          ) : tile.salePrice != null ? (
            <>
              <span className="text-base font-semibold text-primary">
                {formatCurrency(tile.salePrice)}
              </span>
              <span className="text-xs text-muted-foreground line-through">
                {formatCurrency(tile.price)}
              </span>
            </>
          ) : (
            <span className="text-base font-semibold">
              {tile.priceFrom ? "From " : ""}
              {formatCurrency(tile.price)}
            </span>
          )}
        </div>
        <div className="flex flex-wrap items-center gap-1 pt-1">
          {tile.removed ? <Badge variant="destructive">Removed from store</Badge> : null}
          {!tile.removed && tile.listingState === "hidden" ? (
            <Badge variant="outline">Hidden on store</Badge>
          ) : null}
          {!tile.removed && tile.listingState === "not_purchasable" ? (
            <Badge variant="outline">Not purchasable</Badge>
          ) : null}
          {tile.status === "archived" ? <Badge variant="outline">Archived</Badge> : null}
          {tile.storeName ? (
            <span className="text-xs text-muted-foreground">{tile.storeName}</span>
          ) : null}
          {tile.storeUrl && !tile.removed ? (
            <a
              href={tile.storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="ml-auto inline-flex items-center gap-0.5 text-xs text-primary hover:underline"
            >
              View on store <ExternalLink className="h-3 w-3" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : null}
        </div>
      </div>
    </li>
  );
}
