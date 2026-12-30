import Link from "next/link";
import { ExternalLink, Store } from "lucide-react";

import { Badge } from "@/components/ui/badge";
import { formatCurrency } from "@/lib/format";
import {
  getStoreListings,
  twinAdvice,
  type ListingRow,
} from "@/server/services/product-studio/store-listings";

import { TwinControls } from "./twin-controls";

/**
 * The store listings this project belongs to (product owner, 2026-12-29):
 * the linked listing and the same SKU on the other stores, compared. Reads
 * only; nothing here writes to a store.
 */
export async function StoreListingsCard({
  projectId,
  productId,
  mayPublish = false,
}: {
  projectId: string;
  productId: string;
  /** A Super Admin: may approve and publish to a linked listing. */
  mayPublish?: boolean;
}): Promise<React.JSX.Element | null> {
  const rows = await getStoreListings({ projectId, productId });
  const linked = rows[0];
  if (!linked) return null;
  const twins = rows.slice(1);
  return (
    <section
      aria-labelledby="store-listings-heading"
      className="mx-4 mt-4 rounded-lg border bg-card md:mx-6 md:mt-6"
    >
      <div className="flex flex-wrap items-center gap-2 border-b px-4 py-3">
        <Store className="h-4 w-4 text-muted-foreground" aria-hidden />
        <h2 id="store-listings-heading" className="text-sm font-semibold">
          Store listings
        </h2>
        <span className="text-xs text-muted-foreground">
          {twins.length === 0
            ? "Linked to one listing. No other store lists this SKU."
            : `Linked to the ${linked.storeName ?? "store"} listing. ${twins.length} other store${
                twins.length === 1 ? " lists" : "s list"
              } the same SKU.`}
        </span>
      </div>
      <div className="relative overflow-x-auto">
        <table className="w-full min-w-[720px] text-sm">
          <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
            <tr>
              <th className="px-4 py-2 font-medium">Store</th>
              <th className="px-4 py-2 font-medium">Listing</th>
              <th className="px-4 py-2 text-right font-medium">Price</th>
              <th className="px-4 py-2 text-right font-medium">Store photos</th>
              <th className="px-4 py-2 text-right font-medium">Description</th>
              <th className="px-4 py-2 font-medium">From Studio</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <ListingTableRow key={row.productId} row={row} />
            ))}
          </tbody>
        </table>
      </div>
      {twins.length > 0 ? (
        <ul className="space-y-1 border-t px-4 py-3 text-xs text-muted-foreground">
          {twins.map((twin) => (
            <li key={twin.productId}>
              <span className="font-medium text-foreground">{twin.storeName}:</span>{" "}
              {twinAdvice(linked, twin)}
              {twin.otherProjectId ? (
                <>
                  {" "}
                  <Link
                    href={`/products/studio/${twin.otherProjectId}`}
                    className="text-primary hover:underline"
                  >
                    Open that project
                  </Link>
                </>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
      {twins.length > 0 ? <TwinControls projectId={projectId} mayPublish={mayPublish} /> : null}
    </section>
  );
}

function ListingTableRow({ row }: { row: ListingRow }) {
  return (
    <tr className="border-t align-top">
      <td className="px-4 py-2">
        <span className="font-medium">{row.storeName ?? "—"}</span>
        {row.linked ? (
          <Badge variant="secondary" className="ml-2">
            Linked
          </Badge>
        ) : null}
      </td>
      <td className="px-4 py-2">
        <span className="line-clamp-2">{row.name}</span>
        <span className="flex flex-wrap items-center gap-2 text-xs text-muted-foreground">
          {row.sku ? <span className="font-mono">{row.sku}</span> : null}
          {row.removed ? <Badge variant="destructive">Removed from store</Badge> : null}
          {!row.removed && row.listingState === "hidden" ? (
            <Badge variant="outline">Hidden</Badge>
          ) : null}
          {!row.removed && row.listingState === "not_purchasable" ? (
            <Badge variant="outline">Not purchasable</Badge>
          ) : null}
          {row.storeUrl ? (
            <a
              href={row.storeUrl}
              target="_blank"
              rel="noopener noreferrer"
              className="inline-flex items-center gap-0.5 text-primary hover:underline"
            >
              View <ExternalLink className="h-3 w-3" aria-hidden />
              <span className="sr-only">(opens in a new tab)</span>
            </a>
          ) : null}
        </span>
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
          <>
            {row.studioImagesPublished > 0
              ? `${row.studioImagesPublished} image${row.studioImagesPublished === 1 ? "" : "s"}`
              : null}
            {row.studioImagesPublished > 0 && row.studioDescriptionPublished ? " · " : null}
            {row.studioDescriptionPublished ? "description" : null}
          </>
        ) : (
          <span className="text-muted-foreground">Nothing yet</span>
        )}
      </td>
    </tr>
  );
}
