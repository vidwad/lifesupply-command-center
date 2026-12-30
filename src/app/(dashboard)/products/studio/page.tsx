import Link from "next/link";
import {
  ArrowLeft,
  Copy,
  LayoutGrid,
  List,
  ListOrdered,
  PackagePlus,
  Plus,
  Sparkles,
} from "lucide-react";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { SortHeader } from "@/components/data/SortHeader";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import {
  COMPLETED_STATUS_FILTER_KEYS,
  countProductStudioProjectsByStatus,
  listProductStudioProjects,
  OPEN_STATUS_FILTER_KEYS,
  parseListingFilter,
  parseProjectSort,
  parseProjectStatusFilter,
  PROJECT_STATUS_FILTER_LABELS,
  projectTabFor,
  summarizeProjectAssets,
} from "@/server/services/product-studio";
import {
  getCompletedStorefront,
  parseStorefrontSort,
} from "@/server/services/product-studio/storefront";

import { ProjectActions } from "./project-actions";
import { ReportBar, STUDIO_REPORT_FORM_ID } from "./report-bar";
import { StorefrontView } from "./storefront-view";

export const metadata = { title: "Product Studio" };
export const dynamic = "force-dynamic";

type SearchParams = {
  batch?: string;
  /** Pre-existing projects shown beside the batch (2026-10-28); see studioHrefForBatch. */
  id?: string | string[];
  view?: string;
  sort?: string;
  dir?: string;
  /** A status filter (2026-10-27): draft, in_progress, needs_review, approved or failed. */
  status?: string;
  /** "removed" (2026-11-11): only projects whose product the store no longer lists. */
  listing?: string;
  /** "completed" (2026-12-29): the finished projects; anything else is the open work. */
  tab?: string;
  /** The storefront view of Completed (2026-12-29): store, category, search, order, page. */
  store?: string;
  cat?: string;
  q?: string;
  order?: string;
  page?: string;
};

/** The sort choices offered in both layouts; the list's column headers offer more. */
const SORT_CHOICES = [
  { key: undefined, dir: undefined, label: "Recently updated" },
  { key: "created", dir: "desc", label: "Newest first" },
  { key: "created", dir: "asc", label: "Oldest first" },
  { key: "title", dir: "asc", label: "Title A–Z" },
] as const;

function SelectBox({ id, title }: { id: string; title: string }) {
  return (
    <input
      type="checkbox"
      name="id"
      value={id}
      form={STUDIO_REPORT_FORM_ID}
      aria-label={`Select ${title}`}
      className="h-4 w-4 accent-primary"
    />
  );
}

export default async function ProductStudioPage({
  searchParams,
}: {
  searchParams: Promise<SearchParams>;
}) {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  // Unattended runs (2026-10-27) take the Super Admin-only publish permission.
  const canAutopilot = userHasPermission(user, PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE);
  const params = await searchParams;
  const batchId = params.batch?.trim() || null;
  const includeIds = Array.isArray(params.id) ? params.id : params.id ? [params.id] : [];
  // Two layouts (2026-10-26): the cards, and a condensed list that sorts in
  // the database. The view and the sort are view preferences carried on
  // every link; the batch is a filter.
  const view = params.view === "list" ? "list" : "cards";
  const sort = parseProjectSort(params.sort);
  const dir = params.dir === "desc" ? "desc" : "asc";
  // The removed-listing view (2026-11-11) stands apart from the status
  // pills: a status never shows a project whose product the store removed.
  const listing = parseListingFilter(params.listing);
  const status = listing ? undefined : parseProjectStatusFilter(params.status);
  // Two tabs (product owner, 2026-12-29): the work still open, and what is
  // finished. A status or the removed view names its own tab.
  // A batch reads its counts first, so a batch with nothing open opens on
  // Completed rather than an empty tab.
  const statusCounts = await countProductStudioProjectsByStatus({ batchId, includeIds });
  const tab = projectTabFor({
    tab: params.tab,
    status,
    listing,
    batchCounts: batchId ? statusCounts : undefined,
  });
  // Completed in the cards layout is a storefront (product owner, 2026-12-29);
  // the list layout stays the table.
  const storefront = tab === "completed" && view === "cards";
  const storefrontParams = {
    store: params.store?.trim() || undefined,
    cat: params.cat?.trim() || undefined,
    q: params.q?.trim().slice(0, 100) || undefined,
    order: parseStorefrontSort(params.order),
    page: Number(params.page) || 1,
  };
  const [projects, store] = await Promise.all([
    storefront
      ? Promise.resolve([] as Awaited<ReturnType<typeof listProductStudioProjects>>)
      : listProductStudioProjects({ batchId, includeIds, status, listing, tab, sort, dir }),
    storefront
      ? getCompletedStorefront({
          filter: { batchId, includeIds, status, listing },
          storeId: storefrontParams.store,
          categoryId: storefrontParams.cat,
          query: storefrontParams.q,
          sort: storefrontParams.order,
          page: storefrontParams.page,
        })
      : Promise.resolve(null),
  ]);
  const first = !batchId
    ? null
    : store
      ? store.tiles[0]
        ? { id: store.tiles[0].projectId }
        : null
      : projects[0];
  const carriedTab = !status && !listing ? tab : undefined;
  const carried = { batch: batchId ?? undefined, view, status, listing, tab: carriedTab };
  // One link builder for the layout toggle, the status pills and the sort
  // choices: each changes one thing and keeps the rest.
  const href = (next: {
    view?: "cards" | "list";
    tab?: "open" | "completed";
    status?: string | undefined;
    listing?: string | undefined;
    sort?: string | undefined;
    dir?: string | undefined;
  }) => {
    const qs = new URLSearchParams();
    if (batchId) qs.set("batch", batchId);
    for (const id of includeIds) qs.append("id", id);
    const nextView = "view" in next ? next.view : view;
    if (nextView === "list") qs.set("view", "list");
    const nextListing = "listing" in next ? next.listing : "status" in next ? undefined : listing;
    if (nextListing) qs.set("listing", nextListing);
    const nextStatus = nextListing ? undefined : "status" in next ? next.status : status;
    if (nextStatus) qs.set("status", nextStatus);
    const nextTab = "tab" in next ? next.tab : tab;
    if (!nextStatus && !nextListing && nextTab) qs.set("tab", nextTab);
    const nextSort = "sort" in next ? next.sort : sort;
    const nextDir = "sort" in next ? next.dir : params.dir;
    if (nextSort) qs.set("sort", nextSort);
    if (nextSort && nextDir === "desc") qs.set("dir", "desc");
    const s = qs.toString();
    return `/products/studio${s ? `?${s}` : ""}`;
  };
  const viewHref = (next: "cards" | "list") => href({ view: next });
  const rows = projects.map((project) => ({
    ...project,
    counts: summarizeProjectAssets(project.assets),
    displayTitle: project.confirmedTitle ?? project.title,
  }));

  return (
    <div>
      <PageHeader
        title="Product Studio"
        description="Retailer research, normalized market prices, four image compositions, and human review."
        breadcrumb={
          <Link href="/products" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Products
          </Link>
        }
        actions={
          <div className="flex flex-wrap items-center gap-2">
            <div className="flex rounded-md border" role="group" aria-label="Layout">
              <Button
                asChild
                size="sm"
                variant={view === "cards" ? "secondary" : "ghost"}
                className="rounded-r-none"
              >
                <Link href={viewHref("cards")} aria-current={view === "cards" ? "page" : undefined}>
                  <LayoutGrid /> {tab === "completed" ? "Store" : "Cards"}
                </Link>
              </Button>
              <Button
                asChild
                size="sm"
                variant={view === "list" ? "secondary" : "ghost"}
                className="rounded-l-none"
              >
                <Link href={viewHref("list")} aria-current={view === "list" ? "page" : undefined}>
                  <List /> List
                </Link>
              </Button>
            </div>
            {/* The read-only candidate queue (CAT-01a): a ranking, not a batch. */}
            <Button asChild variant="outline">
              <Link href="/products/studio/queue">
                <ListOrdered /> Candidate queue
              </Link>
            </Button>
            {/* Studio work published to one store, not yet on the other (2026-12-30). */}
            <Button asChild variant="outline">
              <Link href="/products/studio/copy-to-store">
                <Copy /> Copy to other store
              </Link>
            </Button>
            {/* Products created from a supplier's sheet that still need Studio work. */}
            <Button asChild variant="outline">
              <Link href="/products/studio/supplier-new">
                <PackagePlus /> New from supplier
              </Link>
            </Button>
            <Button asChild>
              <Link href="/products/studio/new">
                <Plus /> New product
              </Link>
            </Button>
          </div>
        }
      />
      <div className="space-y-4 p-4 md:p-6">
        {batchId ? (
          <div className="flex flex-wrap items-center gap-3 rounded-md border bg-card p-4 text-sm">
            <p>
              <span className="font-medium">
                Batch of {statusCounts.open + statusCounts.completed}
              </span>
              <span className="text-muted-foreground">
                {" "}
                · created together from the products list. Each project page steps to the next.
              </span>
            </p>
            {first ? (
              <Button asChild size="sm" className="ml-auto">
                <Link href={`/products/studio/${first.id}`}>Open the first project</Link>
              </Button>
            ) : null}
            <Button asChild size="sm" variant="ghost">
              <Link href={view === "list" ? "/products/studio?view=list" : "/products/studio"}>
                All projects
              </Link>
            </Button>
          </div>
        ) : null}

        {/*
         * Status filter and sort (product owner, 2026-10-27). Both are plain
         * links so they work in either layout; the counts honour the batch.
         */}
        {/*
         * The split (product owner, 2026-12-29): the products being worked
         * on come first; approved and removed ones are under their own tab.
         */}
        <nav
          className="flex flex-wrap gap-1 border-b"
          aria-label="Projects in development or completed"
        >
          <TabLink
            href={href({ tab: "open", status: undefined })}
            label="In development"
            count={statusCounts.open}
            active={tab === "open"}
          />
          <TabLink
            href={href({ tab: "completed", status: undefined })}
            label="Completed"
            count={statusCounts.completed}
            active={tab === "completed"}
          />
        </nav>
        <div className="flex flex-wrap items-center gap-2">
          <span className="text-xs font-medium text-muted-foreground">Status</span>
          <FilterPill
            href={href({ status: undefined })}
            label={tab === "open" ? "All open" : "All completed"}
            count={tab === "open" ? statusCounts.open : statusCounts.completed}
            active={!status && !listing}
          />
          {(tab === "open" ? OPEN_STATUS_FILTER_KEYS : COMPLETED_STATUS_FILTER_KEYS).map((key) => (
            <FilterPill
              key={key}
              href={href({ status: key })}
              label={PROJECT_STATUS_FILTER_LABELS[key]}
              count={statusCounts[key]}
              active={status === key}
            />
          ))}
          {/* Projects whose product the store no longer lists (2026-11-11):
              out of every status pill, found here and in All completed. */}
          {tab === "completed" ? (
            <FilterPill
              href={href({ listing: "removed" })}
              label="Removed from store"
              count={statusCounts.removed}
              active={listing === "removed"}
            />
          ) : null}
        </div>
        <div className={storefront ? "hidden" : "flex flex-wrap items-center gap-2"}>
          <span className="text-xs font-medium text-muted-foreground">Sort</span>
          {SORT_CHOICES.map((choice) => {
            const active =
              choice.key === sort &&
              (choice.key == null || (choice.dir === "desc") === (dir === "desc"));
            return (
              <FilterPill
                key={choice.label}
                href={href({ sort: choice.key, dir: choice.dir })}
                label={choice.label}
                active={active}
              />
            );
          })}
          {sort && !SORT_CHOICES.some((choice) => choice.key === sort) ? (
            <span className="text-xs text-muted-foreground">
              Sorted by the {sort} column, {dir === "desc" ? "descending" : "ascending"}.
            </span>
          ) : null}
        </div>

        {/* Kept when the list empties, so "N deleted" still shows; keyed on
            the view, so a selection never carries over to another tab. */}
        {projects.length > 0 || statusCounts.all + statusCounts.removed > 0 ? (
          <ReportBar
            key={`${tab}:${status ?? ""}:${listing ?? ""}:${view}:${
              storefront ? JSON.stringify(storefrontParams) : ""
            }`}
            total={store ? store.tiles.length : projects.length}
            canAutopilot={canAutopilot}
          />
        ) : null}

        {store ? (
          <StorefrontView
            result={store}
            params={storefrontParams}
            base={[
              ...(batchId ? [["batch", batchId] as [string, string]] : []),
              ...includeIds.map((id) => ["id", id] as [string, string]),
              ...(status
                ? [["status", status] as [string, string]]
                : listing
                  ? [["listing", listing] as [string, string]]
                  : [["tab", "completed"] as [string, string]]),
            ]}
          />
        ) : projects.length === 0 ? (
          <EmptyState
            icon={Sparkles}
            title={
              listing
                ? "No projects for removed listings"
                : status
                  ? "No projects with this status"
                  : tab === "completed"
                    ? "No completed projects"
                    : "No products in development"
            }
            description={
              listing
                ? "Every project's catalogue product is still listed on its store."
                : status
                  ? "Choose another status above."
                  : tab === "completed"
                    ? "Approved projects, and projects whose product the store removed, are listed here."
                    : "Use New product to start one with one to four authoritative product photographs."
            }
          />
        ) : view === "list" ? (
          <DataTable>
            <THead>
              <tr>
                <TH>
                  <span className="sr-only">Select</span>
                </TH>
                <SortHeader
                  label="Project"
                  sortKey="title"
                  activeKey={sort}
                  activeDir={dir}
                  basePath="/products/studio"
                  params={carried}
                />
                <SortHeader
                  label="Catalogue product"
                  sortKey="product"
                  activeKey={sort}
                  activeDir={dir}
                  basePath="/products/studio"
                  params={carried}
                />
                <SortHeader
                  label="Status"
                  sortKey="status"
                  activeKey={sort}
                  activeDir={dir}
                  basePath="/products/studio"
                  params={carried}
                />
                {/* Counts come from the project's asset rows after the query,
                    so these headers stay inert, like the derived columns on
                    the products list. */}
                <TH align="right">Photos</TH>
                <TH align="right">Approved</TH>
                <TH align="right">On store</TH>
                <TH align="right">Sources</TH>
                <SortHeader
                  label="Updated"
                  sortKey="updated"
                  activeKey={sort}
                  activeDir={dir}
                  basePath="/products/studio"
                  params={carried}
                />
                <SortHeader
                  label="Created"
                  sortKey="created"
                  activeKey={sort}
                  activeDir={dir}
                  basePath="/products/studio"
                  params={carried}
                />
              </tr>
            </THead>
            <TBody>
              {rows.map((project) => (
                <TR key={project.id}>
                  <TD>
                    <SelectBox id={project.id} title={project.displayTitle} />
                  </TD>
                  <TD>
                    <Link
                      href={`/products/studio/${project.id}`}
                      className="font-medium hover:underline"
                    >
                      {project.displayTitle}
                    </Link>
                  </TD>
                  <TD className="text-muted-foreground">
                    {project.product ? (
                      <>
                        {project.product.name}
                        {project.product.sku ? (
                          <span className="font-mono text-xs"> · {project.product.sku}</span>
                        ) : null}
                        {project.product.store?.name ? (
                          <span className="text-xs"> · {project.product.store.name}</span>
                        ) : null}
                        {project.product.deletedAt ? (
                          <Badge variant="destructive" className="ml-2">
                            Removed from store
                          </Badge>
                        ) : null}
                      </>
                    ) : (
                      "—"
                    )}
                  </TD>
                  <TD>
                    <Badge variant="outline">{project.status.replaceAll("_", " ")}</Badge>
                  </TD>
                  <TD align="right" className="tabular-nums">
                    {project.counts.sourceCount}
                  </TD>
                  <TD align="right" className="tabular-nums">
                    {project.counts.approvedSlots}/4
                  </TD>
                  <TD align="right" className="tabular-nums">
                    {project.counts.publishedSlots}
                  </TD>
                  <TD align="right" className="tabular-nums">
                    {project._count.researchSources}
                  </TD>
                  <TD className="text-xs text-muted-foreground">
                    {project.updatedAt.toLocaleDateString("en-CA")}
                  </TD>
                  <TD className="text-xs text-muted-foreground">
                    {project.createdAt.toLocaleDateString("en-CA")}
                  </TD>
                </TR>
              ))}
            </TBody>
          </DataTable>
        ) : (
          <div className="grid gap-4 lg:grid-cols-2 xl:grid-cols-3">
            {rows.map((project) => (
              <Card key={project.id} className="h-full">
                <CardContent className="space-y-3 p-5">
                  <div className="flex items-start justify-between gap-3">
                    <div className="flex items-start gap-3">
                      <div className="pt-1">
                        <SelectBox id={project.id} title={project.displayTitle} />
                      </div>
                      <div>
                        <h2 className="font-semibold leading-snug">
                          <Link href={`/products/studio/${project.id}`} className="hover:underline">
                            {project.displayTitle}
                          </Link>
                        </h2>
                        {project.product ? (
                          <p className="mt-1 text-xs text-muted-foreground">
                            Catalog: {project.product.name}{" "}
                            {project.product.sku ? `· ${project.product.sku}` : ""}
                            {project.product.store?.name ? ` · ${project.product.store.name}` : ""}
                          </p>
                        ) : null}
                      </div>
                    </div>
                    {project.product?.deletedAt ? (
                      <Badge variant="destructive">Removed from store</Badge>
                    ) : (
                      <Badge variant="outline">{project.status.replaceAll("_", " ")}</Badge>
                    )}
                  </div>
                  <p className="line-clamp-2 text-sm text-muted-foreground">
                    {project.finalDescription ?? project.shortDescription}
                  </p>
                  <div className="flex flex-wrap gap-4 text-xs text-muted-foreground">
                    <span>{project.counts.sourceCount} photos</span>
                    <span>{project.counts.approvedSlots}/4 approved</span>
                    <span>{project.counts.publishedSlots} on store</span>
                    <span>{project._count.researchSources} sources</span>
                  </div>
                  <ProjectActions projectId={project.id} assetCount={project._count.assets} />
                </CardContent>
              </Card>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

function TabLink({
  href,
  label,
  count,
  active,
}: {
  href: string;
  label: string;
  count: number;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "-mb-px inline-flex items-center gap-2 border-b-2 border-primary px-4 py-2 text-sm font-semibold"
          : "-mb-px inline-flex items-center gap-2 border-b-2 border-transparent px-4 py-2 text-sm font-medium text-muted-foreground hover:text-foreground"
      }
    >
      {label}
      <span className="rounded bg-muted px-1.5 py-0.5 text-xs tabular-nums text-foreground/70">
        {count.toLocaleString()}
      </span>
    </Link>
  );
}

function FilterPill({
  href,
  label,
  count,
  active,
}: {
  href: string;
  label: string;
  count?: number;
  active: boolean;
}) {
  return (
    <Link
      href={href}
      aria-current={active ? "page" : undefined}
      className={
        active
          ? "inline-flex items-center gap-1.5 rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
          : "inline-flex items-center gap-1.5 rounded-md border bg-background px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent"
      }
    >
      {label}
      {count != null ? (
        <span
          className={
            active
              ? "rounded bg-primary-foreground/20 px-1.5 py-0.5 tabular-nums"
              : "rounded bg-muted px-1.5 py-0.5 tabular-nums text-foreground/70"
          }
        >
          {count.toLocaleString()}
        </span>
      ) : null}
    </Link>
  );
}
