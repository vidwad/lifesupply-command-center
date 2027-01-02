/**
 * Advertised items to place (MI-03b, docs/49 §20). The items of the last 90
 * days that no rule places with certainty, most spend first: map each to a
 * store product (a candidate, or one found by SKU) or record that it is not a
 * store product. Confirmed decisions outrank the automatic rules. Needs
 * `marketing.manage_targets`.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  itemReviewQueue,
  listItemDecisions,
  QUEUE_SIZE,
} from "@/server/services/marketing-intelligence/item-mappings";
import { PLATFORM_LABEL } from "@/server/services/marketing-intelligence/overview";
import { listIntelligenceStores } from "@/server/services/product-intelligence";

import { readFlash } from "../import/flash";
import { PendingSubmitButton } from "../pending-button";
import { clearItemAction, decideItemAction } from "./actions";
import { MAPPINGS_FLASH_COOKIE } from "./flash";

export const metadata = { title: "Advertised items" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const input = "rounded-md border bg-background px-2 py-1.5 text-sm";
const small = "rounded-md border px-2 py-1 text-xs";

const KIND_LABEL = {
  suggested: "Suggested by product id only",
  ambiguous: "Several products match",
  unmatched: "No product matches",
} as const;

export default async function ItemMappingsPage({ searchParams }: Props) {
  await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const requested = one(params.store);
  const storeId = stores.find((s) => s.id === requested)?.id ?? stores[0]?.id ?? null;
  const { error, ok } = readFlash(
    (await cookies()).get(MAPPINGS_FLASH_COOKIE)?.value,
    one(params.m),
  );
  if (!storeId) {
    return <PageHeader title="Advertised items" description="No store is set up yet." />;
  }
  const [queue, decisions] = await Promise.all([
    itemReviewQueue(storeId).catch((e: unknown) => {
      console.warn("marketing-intelligence: item review queue read failed", e);
      return null;
    }),
    listItemDecisions(storeId),
  ]);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Advertised items"
        description="Place each advertised item that no rule places with certainty: map it to a store product, or record that it is not one. A confirmed decision outranks the automatic rules."
        breadcrumb="Marketing Intelligence"
        actions={
          <Link
            href={`/marketing/intelligence?store=${storeId}&view=products`}
            className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Products view
          </Link>
        }
      />

      {error ? (
        <p
          role="alert"
          className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm text-destructive"
        >
          {error}
        </p>
      ) : null}
      {ok ? (
        <p role="status" className="rounded-md border bg-muted/40 p-3 text-sm">
          {ok}
        </p>
      ) : null}

      {stores.length > 1 ? (
        <form method="get" className="flex flex-wrap items-end gap-2">
          <label className="flex flex-col gap-1 text-sm">
            <span className="text-muted-foreground">Store</span>
            <select name="store" defaultValue={storeId} className={input}>
              {stores.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name}
                </option>
              ))}
            </select>
          </label>
          <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">
            Show
          </button>
        </form>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Needs a decision</CardTitle>
          <CardDescription>
            {queue
              ? `Items advertised ${queue.window.from} to ${queue.window.to}, most spend first (up to ${QUEUE_SIZE}).`
              : "The items could not be read just now."}
          </CardDescription>
        </CardHeader>
        <CardContent>
          {!queue ? null : queue.tooMany ? (
            <p className="text-sm text-muted-foreground">
              Too many product-item rows in the last 90 days to list here.
            </p>
          ) : queue.items.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Every advertised item is placed, or none has been imported yet.
            </p>
          ) : (
            <ul className="divide-y">
              {queue.items.map((item) => (
                <li
                  key={`${item.platform}|${item.itemId}`}
                  className="flex flex-col gap-2 py-3 lg:flex-row lg:items-start"
                >
                  <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                    <p className="font-medium">Item {item.itemId}</p>
                    <p className="text-xs text-muted-foreground">
                      {PLATFORM_LABEL[item.platform] ?? item.platform} ·{" "}
                      {formatCurrency(item.spend, item.currency)} spend · {KIND_LABEL[item.kind]}
                    </p>
                  </div>
                  <form action={decideItemAction} className="flex flex-wrap items-center gap-2">
                    <input type="hidden" name="storeId" value={storeId} />
                    <input type="hidden" name="platform" value={item.platform} />
                    <input type="hidden" name="itemId" value={item.itemId} />
                    {/* Enter in the SKU box must not pick another choice. */}
                    <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />
                    {item.candidates.map((c) =>
                      c.removed ? (
                        <span key={c.id} className="text-xs text-muted-foreground">
                          {c.name} (removed from the store)
                        </span>
                      ) : (
                        <PendingSubmitButton
                          key={c.id}
                          name="productId"
                          value={c.id}
                          pendingLabel="Saving…"
                          className={small}
                          ariaLabel={`Map item ${item.itemId} to ${c.name}`}
                        >
                          {c.name}
                          {c.sku ? ` (${c.sku})` : ""}
                        </PendingSubmitButton>
                      ),
                    )}
                    <label className="sr-only" htmlFor={`sku-${item.platform}-${item.itemId}`}>
                      SKU for item {item.itemId}
                    </label>
                    <input
                      id={`sku-${item.platform}-${item.itemId}`}
                      name="sku"
                      maxLength={100}
                      placeholder="Or a product SKU"
                      className={`${input} w-36`}
                    />
                    <PendingSubmitButton
                      name="choice"
                      value="sku"
                      pendingLabel="Saving…"
                      className={small}
                      ariaLabel={`Map item ${item.itemId} to the product with this SKU`}
                    >
                      Map by SKU
                    </PendingSubmitButton>
                    <PendingSubmitButton
                      name="choice"
                      value="not_a_product"
                      pendingLabel="Saving…"
                      className={small}
                      ariaLabel={`Record item ${item.itemId} as not a store product`}
                    >
                      Not a store product
                    </PendingSubmitButton>
                  </form>
                </li>
              ))}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Decisions</CardTitle>
          <CardDescription>
            Current decisions, newest first. Clearing one lets the automatic rules apply again; a
            Super Admin&apos;s decision is changed only by a Super Admin.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {decisions.length === 0 ? (
            <p className="text-sm text-muted-foreground">No decisions yet.</p>
          ) : (
            <DataTable>
              <THead>
                <TR>
                  <TH>Item</TH>
                  <TH>Decision</TH>
                  <TH className="relative">
                    <span className="sr-only">Actions</span>
                  </TH>
                </TR>
              </THead>
              <TBody>
                {decisions.map((d) => (
                  <TR key={d.id}>
                    <TD className="[overflow-wrap:anywhere]">
                      {d.itemId}
                      <span className="block text-xs text-muted-foreground">
                        {PLATFORM_LABEL[d.platform] ?? d.platform}
                        {d.reviewedAt ? ` · ${d.reviewedAt.toISOString().slice(0, 10)}` : ""}
                      </span>
                    </TD>
                    <TD className="text-sm [overflow-wrap:anywhere]">
                      {d.status === "mapped" && d.product ? (
                        <Link href={`/products/${d.product.id}`} className="hover:underline">
                          {d.product.name}
                        </Link>
                      ) : d.status === "mapped" ? (
                        "A product no longer in this store"
                      ) : (
                        "Not a store product"
                      )}
                    </TD>
                    <TD className="relative">
                      <form action={clearItemAction}>
                        <input type="hidden" name="storeId" value={storeId} />
                        <input type="hidden" name="mappingId" value={d.id} />
                        <PendingSubmitButton
                          pendingLabel="Clearing…"
                          className={small}
                          ariaLabel={`Clear the decision for item ${d.itemId}`}
                        >
                          Clear
                        </PendingSubmitButton>
                      </form>
                    </TD>
                  </TR>
                ))}
              </TBody>
            </DataTable>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
