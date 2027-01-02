/**
 * Product tiers, A to E, with approval (MI-04h, docs/49 §18). Propose a tier
 * for a product; another person approves or rejects it (a Super Admin may
 * approve their own). Only approved tiers count. Needs
 * `marketing.manage_targets`.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  listOpenProposals,
  listTierProducts,
  TIERS,
  type Tier,
} from "@/server/services/marketing-intelligence/tiers";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import { isSuperAdmin } from "@/server/services/super-admin";

import { readFlash } from "../import/flash";
import { PendingSubmitButton } from "../pending-button";
import { decideTierAction, proposeTierAction } from "./actions";
import { TIERS_FLASH_COOKIE } from "./flash";

export const metadata = { title: "Product tiers" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const input = "rounded-md border bg-background px-2 py-1.5 text-sm";
const small = "rounded-md border px-2 py-1 text-xs";
const tierLabel = (t: string) => (Object.hasOwn(TIERS, t) ? TIERS[t as Tier].label : t);

export default async function ProductTiersPage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const requested = one(params.store);
  const storeId = stores.find((s) => s.id === requested)?.id ?? stores[0]?.id ?? null;
  const q = (one(params.q) ?? "").slice(0, 100);
  const { error, ok } = readFlash((await cookies()).get(TIERS_FLASH_COOKIE)?.value, one(params.m));
  if (!storeId) {
    return <PageHeader title="Product tiers" description="No store is set up yet." />;
  }
  const [products, proposals] = await Promise.all([
    listTierProducts({ storeId, query: q }),
    listOpenProposals(storeId),
  ]);
  const superAdmin = isSuperAdmin(user.permissions);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Product tiers"
        description="A strategic tier for each product, from A (advertise most) to E (do not advertise). A tier is proposed by one person and approved by another; only approved tiers count."
        breadcrumb="Marketing Intelligence"
        actions={
          <Link
            href={`/marketing/intelligence/targets?store=${storeId}`}
            className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Targets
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

      <Card>
        <CardHeader>
          <CardTitle className="text-base">The tiers</CardTitle>
        </CardHeader>
        <CardContent>
          <dl className="grid gap-x-4 gap-y-1 text-sm sm:grid-cols-[max-content_1fr]">
            {Object.values(TIERS).map((t) => (
              <div key={t.label} className="contents">
                <dt className="font-medium">{t.label}</dt>
                <dd className="text-muted-foreground">{t.meaning}</dd>
              </div>
            ))}
          </dl>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Waiting for a decision</CardTitle>
          <CardDescription>
            Someone other than the proposer decides; a Super Admin may decide their own, and a Super
            Admin&apos;s proposal is decided only by a Super Admin. A rejection needs a reason.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {proposals.length === 0 ? (
            <p className="text-sm text-muted-foreground">No proposals are waiting.</p>
          ) : (
            <ul className="divide-y">
              {proposals.map((p) => {
                const own = p.proposedById === user.id && !superAdmin;
                return (
                  <li key={p.id} className="flex flex-col gap-2 py-3 lg:flex-row lg:items-start">
                    <div className="min-w-0 flex-1 text-sm [overflow-wrap:anywhere]">
                      <p className="font-medium">
                        {p.product.name}{" "}
                        <span className="text-xs text-muted-foreground">{p.product.sku ?? ""}</span>
                      </p>
                      <p className="text-xs text-muted-foreground">
                        Proposed {tierLabel(p.tier)} by {p.proposedBy} on{" "}
                        {p.proposedAt.toISOString().slice(0, 10)}
                        {p.reason ? ` · ${p.reason}` : ""}
                      </p>
                    </div>
                    {own ? (
                      <p className="text-xs text-muted-foreground">
                        Your proposal: someone else decides.
                      </p>
                    ) : (
                      <form action={decideTierAction} className="flex flex-wrap items-center gap-2">
                        <input type="hidden" name="storeId" value={storeId} />
                        <input type="hidden" name="q" value={q} />
                        <input type="hidden" name="tierId" value={p.id} />
                        <label className="sr-only" htmlFor={`note-${p.id}`}>
                          Note for {p.product.name}
                        </label>
                        <input
                          id={`note-${p.id}`}
                          name="note"
                          maxLength={500}
                          placeholder="Note (needed to reject)"
                          className={`${input} w-48`}
                        />
                        {/* Enter in the note must not approve: a disabled first
                            submit button makes Enter submit nothing. */}
                        <button type="submit" disabled hidden aria-hidden="true" tabIndex={-1} />
                        <PendingSubmitButton
                          name="decision"
                          value="approve"
                          pendingLabel="Saving…"
                          className={small}
                          ariaLabel={`Approve tier ${p.tier} for ${p.product.name}`}
                        >
                          Approve
                        </PendingSubmitButton>
                        <PendingSubmitButton
                          name="decision"
                          value="reject"
                          pendingLabel="Saving…"
                          className={small}
                          ariaLabel={`Reject tier ${p.tier} for ${p.product.name}`}
                        >
                          Reject
                        </PendingSubmitButton>
                      </form>
                    )}
                  </li>
                );
              })}
            </ul>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Products</CardTitle>
          <CardDescription>
            Search by name or SKU; with no search, the products already tiered or proposed are
            listed. Up to 50 are shown.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          <form method="get" className="flex flex-wrap items-end gap-2">
            {stores.length > 1 ? (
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
            ) : (
              <input type="hidden" name="store" value={storeId} />
            )}
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Name or SKU</span>
              <input name="q" defaultValue={q} maxLength={100} className={input} />
            </label>
            <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">
              Search
            </button>
          </form>
          {products.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              {q ? "No product matches." : "No product has a tier or a proposal yet."}
            </p>
          ) : (
            <DataTable>
              <THead>
                <TR>
                  <TH>Product</TH>
                  <TH>Tier</TH>
                  <TH>Propose</TH>
                </TR>
              </THead>
              <TBody>
                {products.map((p) => (
                  <TR key={p.id}>
                    <TD className="[overflow-wrap:anywhere]">
                      <span className="font-medium">{p.name}</span>
                      <span className="block text-xs text-muted-foreground">{p.sku ?? ""}</span>
                    </TD>
                    <TD className="text-xs">
                      {p.approved ? tierLabel(p.approved) : "None"}
                      {p.proposal ? (
                        <span className="block text-muted-foreground">
                          Proposed {tierLabel(p.proposal.tier)}
                        </span>
                      ) : null}
                    </TD>
                    <TD className="relative">
                      <form
                        action={proposeTierAction}
                        className="flex flex-wrap items-center gap-2"
                      >
                        <input type="hidden" name="storeId" value={storeId} />
                        <input type="hidden" name="q" value={q} />
                        <input type="hidden" name="productId" value={p.id} />
                        <label className="sr-only" htmlFor={`tier-${p.id}`}>
                          Tier for {p.name}
                        </label>
                        <select
                          id={`tier-${p.id}`}
                          name="tier"
                          defaultValue={p.approved ?? "C"}
                          className={input}
                        >
                          {Object.entries(TIERS).map(([key, t]) => (
                            <option key={key} value={key}>
                              {t.label}
                            </option>
                          ))}
                        </select>
                        <label className="sr-only" htmlFor={`reason-${p.id}`}>
                          Reason for {p.name}
                        </label>
                        <input
                          id={`reason-${p.id}`}
                          name="reason"
                          maxLength={500}
                          placeholder="Reason (optional)"
                          className={`${input} w-40`}
                        />
                        <PendingSubmitButton pendingLabel="Proposing…" className={small}>
                          Propose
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
