import Link from "next/link";
import { AlertTriangle, CheckCircle2, ExternalLink, Store } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/format";
import { projectMatchesListing } from "@/server/services/product-studio/listing-identity";
import {
  getStoreListings,
  twinAdvice,
  type ListingRow,
} from "@/server/services/product-studio/store-listings";
import { getTwinPanel, type TwinPanelRow } from "@/server/services/product-studio/twin-links";

import { TwinLinkButton, TwinPublishPanel, TwinUnlinkButton } from "./twin-controls";

/**
 * The store listings this project belongs to (product owner, 2026-12-29),
 * one row per store: the main listing and the same SKU on the other stores,
 * with each one's state and, for another store's listing, what it needs.
 * Made compact at the owner's request the same day: the product's name and
 * SKU are said once, and the publish controls appear only when there is
 * something to send.
 */
export async function StoreListingsCard({
  projectId,
  productId,
  projectTitle,
  confirmedTitle,
  mayPublish = false,
}: {
  projectId: string;
  productId: string;
  /** The project's recorded and researched titles, to see the listing is still its product. */
  projectTitle: string;
  confirmedTitle: string | null;
  /** A Super Admin: may approve and publish to a linked listing. */
  mayPublish?: boolean;
}): Promise<React.JSX.Element | null> {
  const [rows, twinRows] = await Promise.all([
    getStoreListings({ projectId, productId }),
    getTwinPanel(projectId),
  ]);
  const main = rows[0];
  if (!main) return null;
  const twinFor = (id: string) => twinRows.find((row) => row.productId === id) ?? null;
  const mismatch = !projectMatchesListing({ title: projectTitle, confirmedTitle }, main.name);
  const pending = twinRows.filter(
    (row) =>
      row.linked &&
      !row.blockedBecause &&
      row.plan &&
      (row.plan.images.length > 0 || row.plan.descriptionHtml),
  );

  return (
    <section
      aria-labelledby="store-listings-heading"
      className="mx-4 mt-4 rounded-lg border bg-card md:mx-6 md:mt-6"
    >
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1 border-b px-4 py-3">
        <Store className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 id="store-listings-heading" className="text-sm font-semibold">
          Store listings
        </h2>
        <span className="min-w-0 truncate text-xs text-muted-foreground">
          {main.sku ? <span className="font-mono">{main.sku}</span> : null}
          {main.sku ? " · " : ""}
          {main.name}
        </span>
      </div>
      {mismatch ? (
        <div
          role="alert"
          className="flex gap-2 border-b border-destructive/40 bg-destructive/10 px-4 py-3 text-xs"
        >
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
          <p>
            <span className="font-semibold">
              This project&rsquo;s listing does not look like its product.
            </span>{" "}
            The project was made for &ldquo;{confirmedTitle ?? projectTitle}&rdquo;, but the listing
            it points at is &ldquo;{main.name}&rdquo;. A listing can change products this way
            through the store mix-up fixed on December 10, or a project can have been linked to the
            wrong product. Nothing can be published from this project, and its listing&rsquo;s
            photos are not offered. Start a new project from the right product (its research and
            images here can guide it), then delete this one.
          </p>
        </div>
      ) : null}
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[680px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Store</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 text-right font-medium">
                Photos <span className="normal-case">(last sync)</span>
              </th>
              <th className="px-4 py-2 text-right font-medium">Description</th>
              <th className="px-4 py-2 font-medium">From Studio</th>
              <th className="px-4 py-2 font-medium">Status</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ListingTableRow
                key={row.productId}
                row={row}
                main={main}
                twin={row.linked ? null : twinFor(row.productId)}
                projectId={projectId}
              />
            ))}
          </tbody>
        </table>
      </div>
      {pending.map((row) => (
        <TwinPublishPanel
          key={row.productId}
          projectId={projectId}
          row={row}
          mayPublish={mayPublish}
        />
      ))}
    </section>
  );
}

function ListingTableRow({
  row,
  main,
  twin,
  projectId,
}: {
  row: ListingRow;
  main: ListingRow;
  twin: TwinPanelRow | null;
  projectId: string;
}) {
  return (
    <tr className="border-t align-top">
      <td className="px-4 py-2">
        <span className="flex flex-wrap items-center gap-2">
          <span className="font-medium">{row.storeName ?? "—"}</span>
          {row.storeUrl ? (
            <a
              href={row.storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center text-primary hover:underline"
              title="View on the store"
            >
              <ExternalLink className="h-3.5 w-3.5" aria-hidden />
              <span className="sr-only">View {row.storeName} listing (opens in a new tab)</span>
            </a>
          ) : null}
          {row.removed ? <Badge variant="destructive">Removed from store</Badge> : null}
          {!row.removed && row.listingState === "hidden" ? (
            <Badge variant="outline">Hidden</Badge>
          ) : null}
          {!row.removed && row.listingState === "not_purchasable" ? (
            <Badge variant="outline">Not purchasable</Badge>
          ) : null}
        </span>
        {/* Said only when it differs: the heading names the product once. */}
        {!row.linked && (row.name !== main.name || row.sku !== main.sku) ? (
          <span className="block text-xs text-muted-foreground">
            {row.sku ? <span className="font-mono">{row.sku}</span> : null}
            {row.sku ? " · " : ""}
            {row.name}
          </span>
        ) : null}
      </td>
      <td className="px-4 py-2 text-right tabular-nums">
        {row.price == null ? (
          "—"
        ) : row.salePrice != null ? (
          <>
            {formatCurrency(row.salePrice)}{" "}
            <span className="text-xs text-muted-foreground line-through">
              <span className="sr-only">was </span>
              {formatCurrency(row.price)}
            </span>
          </>
        ) : (
          formatCurrency(row.price)
        )}
      </td>
      <td className="px-4 py-2 text-right tabular-nums">{row.imageCount}</td>
      <td className="px-4 py-2 text-right tabular-nums">
        {row.descriptionLength > 0 ? `${row.descriptionLength.toLocaleString()} chars` : "None"}
      </td>
      <td className="px-4 py-2 text-xs">
        {row.studioImagesPublished > 0 || row.studioDescriptionPublished ? (
          [
            row.studioImagesPublished > 0
              ? `${row.studioImagesPublished} image${row.studioImagesPublished === 1 ? "" : "s"}`
              : null,
            row.studioDescriptionPublished ? "description" : null,
          ]
            .filter(Boolean)
            .join(" · ")
        ) : (
          <span className="text-muted-foreground">Nothing yet</span>
        )}
      </td>
      <td className="px-4 py-2 text-xs">
        <StatusCell row={row} main={main} twin={twin} projectId={projectId} />
      </td>
    </tr>
  );
}

function StatusCell({
  row,
  main,
  twin,
  projectId,
}: {
  row: ListingRow;
  main: ListingRow;
  twin: TwinPanelRow | null;
  projectId: string;
}) {
  if (row.linked) return <Badge variant="secondary">Main listing</Badge>;
  if (!twin) return <span className="text-muted-foreground">{twinAdvice(main, row)}</span>;
  if (!twin.linked) {
    if (twin.blockedBecause) {
      return (
        <span className="text-muted-foreground">
          {twin.blockedBecause}
          {row.otherProjectId ? (
            <>
              {" "}
              <Link
                href={`/products/studio/${row.otherProjectId}`}
                className="text-primary hover:underline"
              >
                Open that project
              </Link>
            </>
          ) : null}
        </span>
      );
    }
    const advice = twinAdvice(main, row);
    return (
      <span className="flex flex-col items-start gap-1">
        <TwinLinkButton projectId={projectId} productId={row.productId} />
        {advice !== "Comparable to the linked listing." ? (
          <span className="text-muted-foreground">{advice}</span>
        ) : null}
      </span>
    );
  }
  if (twin.blockedBecause) {
    return (
      <span className="flex flex-wrap items-center gap-2">
        <span className="text-muted-foreground">{twin.blockedBecause}</span>
        <TwinUnlinkButton projectId={projectId} productId={row.productId} />
      </span>
    );
  }
  const plan = twin.plan;
  const toSend = plan ? plan.images.length + (plan.descriptionHtml ? 1 : 0) : 0;
  return (
    <span className="flex flex-wrap items-center gap-2">
      {toSend === 0 ? (
        <span className="inline-flex items-center gap-1 text-success">
          <CheckCircle2 className="h-3.5 w-3.5" aria-hidden /> Up to date
        </span>
      ) : (
        <span className="font-medium">
          {toSend} item{toSend === 1 ? "" : "s"} to send
        </span>
      )}
      <TwinUnlinkButton projectId={projectId} productId={row.productId} />
    </span>
  );
}
