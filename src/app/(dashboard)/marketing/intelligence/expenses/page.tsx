/**
 * Marketing costs other than media (MI-04j, docs/49 §22): agency fees,
 * creative, tools and other marketing, per store over dates, and "confirmed
 * complete" for dates whose costs are all in. The overview adds them to imported media
 * spend for all-in marketing and the marketing cost ratio. Entries are voided,
 * never deleted.
 *
 * Needs `marketing.manage_targets`, as the targets page does.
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
  EXPENSE_CATEGORIES,
  listStoreExpenses,
} from "@/server/services/marketing-intelligence/expenses";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import { isSuperAdmin } from "@/server/services/super-admin";

import { readFlash } from "../import/flash";
import { recordExpenseAction, voidExpenseAction } from "./actions";
import { EXPENSES_FLASH_COOKIE } from "./flash";

export const metadata = { title: "Marketing costs" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const input = "rounded-md border bg-background px-2 py-1.5 text-sm";
const button = "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground";
const iso = (d: Date) => d.toISOString().slice(0, 10);

const shownAmount = (e: { category: string; amount: number; currency: string }) =>
  e.category === "complete" ? "—" : formatCurrency(e.amount, e.currency);

export default async function MarketingExpensesPage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const requested = one(params.store);
  const storeId = stores.find((s) => s.id === requested)?.id ?? stores[0]?.id ?? null;
  const { error, ok } = readFlash(
    (await cookies()).get(EXPENSES_FLASH_COOKIE)?.value,
    one(params.m),
  );
  const canSeeScreen = user.permissions.includes(PERMISSIONS.MARKETING_VIEW);

  if (!storeId) {
    return <PageHeader title="Marketing costs" description="No store is set up yet." />;
  }
  const expenses = await listStoreExpenses(storeId);
  const now = new Date();
  const monthStart = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 1, 1));
  const monthEnd = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), 0));
  const superAdmin = isSuperAdmin(user.permissions);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Marketing costs"
        description="Marketing costs other than advertising spend: agency and management fees, creative, tools and other marketing. The overview adds them to imported media spend for all-in marketing and the marketing cost ratio, pro rata by day. Until every day of a period is confirmed complete, those figures are withheld, never shown as a number."
        breadcrumb="Marketing Intelligence"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/marketing/intelligence/targets?store=${storeId}`}
              className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Targets
            </Link>
            {canSeeScreen ? (
              <Link
                href="/marketing/intelligence"
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Back to overview
              </Link>
            ) : null}
          </div>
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
          <CardTitle className="text-base">Enter a cost, or confirm dates complete</CardTitle>
          <CardDescription>
            Enter each invoice or cost over the dates it covers (usually a month). Enter an
            agency&apos;s fee without the media it passes through: media spend comes from the ad
            imports. Tick &quot;includes media&quot; only if the amount cannot be split; the all-in
            figures are then withheld rather than counting media twice. Once every cost for some
            dates is in, add &quot;Confirmed complete&quot; for those dates (with no amount): only
            then do the overview&apos;s figures count them, so a missing invoice never reads as a
            lower cost. Confirmed complete with no costs entered records a zero.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={recordExpenseAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="storeId" value={storeId} />
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Kind</span>
              <select name="category" required defaultValue="agency" className={input}>
                {Object.entries(EXPENSE_CATEGORIES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Amount (empty for confirmed complete)</span>
              <input name="amount" inputMode="decimal" placeholder="2500" className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Currency</span>
              <input name="currency" maxLength={3} placeholder="CAD" className={input} />
            </label>
            <label className="flex items-center gap-2 self-end pb-1.5 text-sm">
              <input type="checkbox" name="includesMedia" />
              <span>Includes media spend</span>
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">From</span>
                <input
                  type="date"
                  name="periodStart"
                  required
                  defaultValue={iso(monthStart)}
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">To</span>
                <input
                  type="date"
                  name="periodEnd"
                  required
                  defaultValue={iso(monthEnd)}
                  className={input}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-2">
              <span className="text-muted-foreground">Note (optional, e.g. invoice number)</span>
              <input name="note" maxLength={500} className={input} />
            </label>
            <div className="flex items-end">
              <button type="submit" className={button}>
                Save
              </button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Entries</CardTitle>
        </CardHeader>
        <CardContent>
          {expenses.current.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              Nothing entered yet, so all-in marketing and the marketing cost ratio read &quot;not
              entered&quot; on the overview.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <DataTable>
                <THead>
                  <TR>
                    <TH>Kind</TH>
                    <TH className="text-right">Amount</TH>
                    <TH>Dates</TH>
                    <TH>Entered by</TH>
                    <TH>Note</TH>
                    <TH className="relative">
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {expenses.current.map((e) => (
                    <TR key={e.id}>
                      <TD>
                        {e.categoryLabel}
                        {e.includesMedia ? (
                          <span className="block text-xs text-muted-foreground">
                            Includes media spend
                          </span>
                        ) : null}
                      </TD>
                      <TD className="text-right tabular-nums">{shownAmount(e)}</TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {e.periodStart} to {e.periodEnd}
                      </TD>
                      <TD className="text-xs">
                        {e.createdBy}
                        <span className="block text-muted-foreground">{iso(e.createdAt)}</span>
                      </TD>
                      <TD className="max-w-64 text-xs text-muted-foreground">{e.note ?? ""}</TD>
                      <TD className="relative">
                        <form action={voidExpenseAction}>
                          <input type="hidden" name="storeId" value={storeId} />
                          <input type="hidden" name="id" value={e.id} />
                          <button
                            type="submit"
                            className="rounded-md border px-2 py-1 text-xs"
                            aria-label={`Void ${e.categoryLabel}, ${e.periodStart} to ${e.periodEnd}`}
                          >
                            Void
                          </button>
                        </form>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </DataTable>
            </div>
          )}
          {!superAdmin ? (
            <p className="mt-2 text-xs text-muted-foreground">
              An entry a Super Admin made can be voided only by a Super Admin.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {expenses.voided.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">Voided</CardTitle>
            <CardDescription>
              Entries that no longer count, most recently voided first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <DataTable>
                <THead>
                  <TR>
                    <TH>Kind</TH>
                    <TH className="text-right">Amount</TH>
                    <TH>Dates</TH>
                    <TH>Voided</TH>
                  </TR>
                </THead>
                <TBody>
                  {expenses.voided.map((e) => (
                    <TR key={e.id}>
                      <TD>{e.categoryLabel}</TD>
                      <TD className="text-right tabular-nums">{shownAmount(e)}</TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {e.periodStart} to {e.periodEnd}
                      </TD>
                      <TD className="text-xs">
                        {e.voidedAt ? iso(e.voidedAt) : ""} by {e.voidedBy}
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </DataTable>
            </div>
          </CardContent>
        </Card>
      ) : null}
    </div>
  );
}
