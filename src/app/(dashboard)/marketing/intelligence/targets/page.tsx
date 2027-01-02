/**
 * Marketing Intelligence targets (MI-04b, docs/49 §12; owner instruction,
 * January 1, 2027). Target ROAS, break-even ROAS and target cost per
 * acquisition, for a store, a platform or a campaign, over dates. The
 * campaign classifications judge against them. Setting a target keeps the
 * one it replaces in the history; nothing is deleted.
 *
 * Needs `marketing.manage_targets` only: the page shows targets and campaign
 * names, no customer or sales figures, so the Admin role reaches it without
 * the rest of Marketing.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { CLASSIFICATION_RULES } from "@/server/services/marketing-intelligence/classify";
import {
  listStoreTargets,
  TARGET_METRIC_LABEL,
  TARGET_SCOPES,
  targetScopeOptions,
} from "@/server/services/marketing-intelligence/targets-admin";
import { TIERS } from "@/server/services/marketing-intelligence/tiers";
import { listIntelligenceStores } from "@/server/services/product-intelligence";
import { isSuperAdmin } from "@/server/services/super-admin";

import { readFlash } from "../import/flash";
import { retireTargetAction, setTargetAction } from "./actions";
import { TARGETS_FLASH_COOKIE } from "./flash";

export const metadata = { title: "Marketing targets" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

const input = "rounded-md border bg-background px-2 py-1.5 text-sm";
const button = "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground";
const iso = (d: Date) => d.toISOString().slice(0, 10);

const shownValue = (t: { metric: string; value: number; currency: string | null }) =>
  (t.metric === "cpa" || t.metric === "media_budget") && t.currency
    ? formatCurrency(t.value, t.currency)
    : `${t.value}x`;

export default async function MarketingTargetsPage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const requested = one(params.store);
  const storeId = stores.find((s) => s.id === requested)?.id ?? stores[0]?.id ?? null;
  const { error, ok } = readFlash(
    (await cookies()).get(TARGETS_FLASH_COOKIE)?.value,
    one(params.m),
  );
  const canSeeScreen = user.permissions.includes(PERMISSIONS.MARKETING_VIEW);

  if (!storeId) {
    return <PageHeader title="Marketing targets" description="No store is set up yet." />;
  }
  const [targets, options] = await Promise.all([
    listStoreTargets(storeId),
    targetScopeOptions(storeId),
  ]);
  const now = new Date();
  const superAdmin = isSuperAdmin(user.permissions);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Marketing targets"
        description={`The targets the campaign classifications judge against, over the trailing ${CLASSIFICATION_RULES.windowDays} days (a campaign's own target first, then its platform's, then the store's; a target counts when it is in force on the window's last day), and the media budgets the overview compares spend with, pro rata by day.`}
        breadcrumb="Marketing Intelligence"
        actions={
          <div className="flex flex-wrap gap-2">
            <Link
              href={`/marketing/intelligence/campaign-labels?store=${storeId}`}
              className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Campaign labels
            </Link>
            <Link
              href={`/marketing/intelligence/tiers?store=${storeId}`}
              className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Product tiers
            </Link>
            <Link
              href={`/marketing/intelligence/expenses?store=${storeId}`}
              className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
            >
              Marketing costs
            </Link>
            {canSeeScreen ? (
              <Link
                href="/marketing/intelligence?view=campaigns"
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Back to campaigns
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
          <CardTitle className="text-base">Set a target</CardTitle>
          <CardDescription>
            A new target replaces the same scope and measure&apos;s target for the days it covers;
            the days before and after keep the old one, and the replaced row stays in the history.
            ROAS is a multiple (3 means 3x, platform-reported); break-even ROAS is 1 ÷ contribution
            margin. A target a Super Admin set is replaced or retired only by a Super Admin.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <form action={setTargetAction} className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <input type="hidden" name="storeId" value={storeId} />
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">For</span>
              <select name="scope" required defaultValue="store" className={input}>
                {Object.entries(TARGET_SCOPES).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Platform (when for a platform)</span>
              <select name="platform" defaultValue="" className={input}>
                <option value="">—</option>
                {options.platforms.map((p) => (
                  <option key={p.key} value={p.key}>
                    {p.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Tier (when for a tier)</span>
              <select name="tier" defaultValue="" className={input}>
                <option value="">—</option>
                {Object.entries(TIERS).map(([key, t]) => (
                  <option key={key} value={key}>
                    {t.label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2">
              <span className="text-muted-foreground">Campaign (when for a campaign)</span>
              <select name="campaign" defaultValue="" className={input}>
                <option value="">
                  {options.campaigns.length ? "—" : "No campaigns imported for this store yet"}
                </option>
                {options.campaigns.map((c) => (
                  <option key={c.id} value={c.id}>
                    {c.name} ({c.platform === "microsoft_ads" ? "Microsoft" : "Google"},{" "}
                    {c.currency})
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Measure</span>
              <select name="metric" required defaultValue="roas" className={input}>
                {Object.entries(TARGET_METRIC_LABEL).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">Value</span>
              <input
                name="value"
                required
                inputMode="decimal"
                placeholder="3.5"
                className={input}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-muted-foreground">
                Currency (cost per acquisition and budget)
              </span>
              <input name="currency" maxLength={3} placeholder="CAD" className={input} />
            </label>
            <div className="grid grid-cols-2 gap-2">
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">From</span>
                <input
                  type="date"
                  name="periodStart"
                  required
                  defaultValue={iso(now)}
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-muted-foreground">To</span>
                <input
                  type="date"
                  name="periodEnd"
                  required
                  defaultValue={iso(new Date(now.getTime() + 364 * 86_400_000))}
                  className={input}
                />
              </label>
            </div>
            <label className="flex flex-col gap-1 text-sm sm:col-span-2 lg:col-span-3">
              <span className="text-muted-foreground">Note (optional)</span>
              <input name="comment" maxLength={500} className={input} />
            </label>
            <div className="flex items-end">
              <button type="submit" className={button}>
                Save target
              </button>
            </div>
          </form>
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Targets in force and planned</CardTitle>
        </CardHeader>
        <CardContent>
          {targets.current.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No targets yet. Until one is set, campaigns with enough conversions read &quot;No
              target set&quot;.
            </p>
          ) : (
            <div className="overflow-x-auto">
              <DataTable>
                <THead>
                  <TR>
                    <TH>For</TH>
                    <TH>Measure</TH>
                    <TH className="text-right">Value</TH>
                    <TH>Dates</TH>
                    <TH>Set by</TH>
                    <TH>Note</TH>
                    <TH className="relative">
                      <span className="sr-only">Actions</span>
                    </TH>
                  </TR>
                </THead>
                <TBody>
                  {targets.current.map((t) => (
                    <TR key={t.id}>
                      <TD>
                        <span className="font-medium">{t.scopeLabel}</span>
                        <span className="block text-xs text-muted-foreground">
                          {TARGET_SCOPES[t.scope as keyof typeof TARGET_SCOPES] ?? t.scope}
                        </span>
                      </TD>
                      <TD>{t.metricLabel}</TD>
                      <TD className="text-right tabular-nums">{shownValue(t)}</TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {t.periodStart} to {t.periodEnd}
                      </TD>
                      <TD className="text-xs">
                        {t.createdBy}
                        <span className="block text-muted-foreground">
                          {iso(t.createdAt)} (v{t.version})
                        </span>
                      </TD>
                      <TD className="max-w-64 text-xs text-muted-foreground">{t.comment ?? ""}</TD>
                      <TD className="relative">
                        <form action={retireTargetAction}>
                          <input type="hidden" name="storeId" value={storeId} />
                          <input type="hidden" name="id" value={t.id} />
                          <button
                            type="submit"
                            className="rounded-md border px-2 py-1 text-xs"
                            aria-label={`Retire ${t.metricLabel} for ${t.scopeLabel}`}
                          >
                            Retire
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
              A target a Super Admin set can be replaced or retired only by a Super Admin.
            </p>
          ) : null}
        </CardContent>
      </Card>

      {targets.past.length > 0 ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">History</CardTitle>
            <CardDescription>
              Targets replaced, retired or ended, most recent first.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <div className="overflow-x-auto">
              <DataTable>
                <THead>
                  <TR>
                    <TH>For</TH>
                    <TH>Measure</TH>
                    <TH className="text-right">Value</TH>
                    <TH>Dates</TH>
                    <TH>Set by</TH>
                    <TH>Ended</TH>
                  </TR>
                </THead>
                <TBody>
                  {targets.past.map((t) => (
                    <TR key={t.id}>
                      <TD>{t.scopeLabel}</TD>
                      <TD>{t.metricLabel}</TD>
                      <TD className="text-right tabular-nums">{shownValue(t)}</TD>
                      <TD className="whitespace-nowrap tabular-nums">
                        {t.periodStart} to {t.periodEnd}
                      </TD>
                      <TD className="text-xs">
                        {t.createdBy} (v{t.version})
                      </TD>
                      <TD className="whitespace-nowrap text-xs tabular-nums">
                        {t.supersededAt ? iso(t.supersededAt) : `${t.periodEnd} (ran out)`}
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
