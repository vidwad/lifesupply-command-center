/**
 * Importing advertising figures from the platforms' own exports (MI-01b,
 * docs/49 §8). Record an account, upload a campaign export, check the
 * preview, confirm it or discard it; reverse a confirmed import with a
 * reason. Nothing here calls a platform.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { PermissionDeniedError, requirePermission } from "@/server/permissions";
import { AD_PLATFORMS, type ImportPreview } from "@/server/services/marketing-intelligence/import";
import {
  getImportRun,
  listAdAccountsWithRuns,
} from "@/server/services/marketing-intelligence/reads";
import { listIntelligenceStores } from "@/server/services/product-intelligence";

import {
  confirmAdImportAction,
  createAdAccountAction,
  discardAdImportAction,
  reverseAdImportAction,
  stageAdImportAction,
} from "./actions";
import { FLASH_COOKIE, readFlash } from "./flash";

export const metadata = { title: "Import advertising data" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const day = (d: Date | null) => (d ? d.toISOString().slice(0, 10) : "—");

const STATUS_TONE: Record<string, "secondary" | "outline" | "destructive" | "warning"> = {
  confirmed: "secondary",
  pending: "warning",
  discarded: "outline",
  reversed: "destructive",
};

const input = "rounded-md border bg-background px-2 py-1.5 text-sm";
const button = "rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground";

export default async function ImportAdDataPage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_VIEW);
  if (!user.permissions.includes(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS)) {
    throw new PermissionDeniedError(PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS);
  }
  const params = await searchParams;
  const [stores, accounts] = await Promise.all([
    listIntelligenceStores(),
    listAdAccountsWithRuns(),
  ]);
  const runId = one(params.run);
  const run = runId ? await getImportRun(runId) : null;
  const preview = (run?.preview ?? null) as ImportPreview | null;
  // A sum over a column the file lacks is "not in the file", never zero.
  const has = (key: keyof ImportPreview["present"]) => preview?.present?.[key] ?? false;
  const { error, ok } = readFlash((await cookies()).get(FLASH_COOKIE)?.value, one(params.m));

  return (
    <div className="space-y-4">
      <PageHeader
        title="Import advertising data"
        description="Campaign figures from a platform's own export. Nothing counts until you confirm the preview; a confirmed import can be reversed, and nothing is deleted."
        breadcrumb="Marketing Intelligence"
        actions={
          <Link
            href="/marketing/intelligence"
            className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
          >
            Back to Marketing Intelligence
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

      {run && preview ? (
        <Card>
          <CardHeader>
            <CardTitle className="text-base">
              Preview: {run.fileName}{" "}
              <Badge variant={STATUS_TONE[run.status] ?? "outline"}>{run.status}</Badge>
            </CardTitle>
            <CardDescription>
              {AD_PLATFORMS[preview.platform]} {run.adAccount.name ?? run.adAccount.externalId} for{" "}
              {run.store.name}, in {preview.currency}.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-3 text-sm">
            <dl className="grid gap-x-6 gap-y-1 sm:grid-cols-2">
              <dt className="text-muted-foreground">Days</dt>
              <dd>
                {preview.dateFrom} to {preview.dateTo}
              </dd>
              <dt className="text-muted-foreground">Rows read / rejected</dt>
              <dd>
                {preview.rowsRead} / {preview.rowsRejected}
              </dd>
              <dt className="text-muted-foreground">What the file holds</dt>
              <dd>
                {preview.grain === "campaign_daily"
                  ? "Spend by campaign and day"
                  : preview.grain === "item_daily"
                    ? "Spend and conversions by product item (kept apart from campaign totals)"
                    : "Conversions by action (no spend)"}
              </dd>
              <dt className="text-muted-foreground">Spend</dt>
              <dd className="tabular-nums">
                {has("spend")
                  ? `${formatCurrency(preview.sums.spend, preview.currency)} ${preview.currency}`
                  : "Not in the file"}
              </dd>
              <dt className="text-muted-foreground">Impressions / clicks</dt>
              <dd className="tabular-nums">
                {has("impressions") ? preview.sums.impressions.toLocaleString() : "Not in the file"}{" "}
                / {has("clicks") ? preview.sums.clicks.toLocaleString() : "Not in the file"}
              </dd>
              <dt className="text-muted-foreground">Reported conversions / value</dt>
              <dd className="tabular-nums">
                {has("conversions") ? preview.sums.conversions.toLocaleString() : "Not in the file"}{" "}
                /{" "}
                {has("conversionValue")
                  ? formatCurrency(preview.sums.conversionValue, preview.currency)
                  : "Not in the file"}
              </dd>
              <dt className="text-muted-foreground">The file&apos;s own totals</dt>
              <dd>
                {preview.fileTotals.status === "match"
                  ? `Match (${preview.fileTotals.label})`
                  : preview.fileTotals.status === "mismatch"
                    ? "Do not match the rows read: check the export before confirming"
                    : "No totals row in the file"}
              </dd>
              <dt className="text-muted-foreground">Campaigns</dt>
              <dd>
                {preview.campaigns.total} ({preview.campaigns.new} new)
              </dd>
              <dt className="text-muted-foreground">Account named in the file</dt>
              <dd>
                {preview.accountIdentity === "column"
                  ? "Yes, and it matches"
                  : "No: make sure this is the right account"}
              </dd>
              <dt className="text-muted-foreground">Replaces</dt>
              <dd>
                {preview.supersedes.keys === 0
                  ? "Nothing already held"
                  : `${preview.supersedes.keys} ${preview.grain === "item_daily" ? "item-days" : "campaign-days"} already held${
                      preview.grain !== "conversion_daily"
                        ? ` (spend ${formatCurrency(preview.supersedes.spendBefore, preview.currency)} becomes ${formatCurrency(preview.supersedes.spendAfter, preview.currency)})`
                        : ""
                    }`}
                {preview.supersedes.heldNotInFile
                  ? `; ${preview.supersedes.heldNotInFile} held days in this span are not in the file and keep their figures`
                  : ""}
              </dd>
            </dl>
            {preview.rejects.length ? (
              <details>
                <summary className="cursor-pointer text-muted-foreground">
                  Rejected rows ({preview.rowsRejected}
                  {preview.rowsRejected > preview.rejects.length
                    ? `, first ${preview.rejects.length} shown`
                    : ""}
                  )
                </summary>
                <ul className="mt-1 list-disc pl-5 text-xs">
                  {preview.rejects.map((r) => (
                    <li key={r.line}>
                      Line {r.line}: {r.reason}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}
            {run.status === "pending" ? (
              <div className="flex flex-wrap gap-2">
                <form action={confirmAdImportAction}>
                  <input type="hidden" name="runId" value={run.id} />
                  <button type="submit" className={button}>
                    Confirm: these figures count
                  </button>
                </form>
                <form action={discardAdImportAction}>
                  <input type="hidden" name="runId" value={run.id} />
                  <button type="submit" className="rounded-md border px-3 py-1.5 text-sm">
                    Discard
                  </button>
                </form>
              </div>
            ) : null}
          </CardContent>
        </Card>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Upload a campaign export</CardTitle>
          <CardDescription>
            A Google Ads or Microsoft Advertising campaign report by day, with the Campaign ID
            column, exported with a point as the decimal mark. Split by nothing else (no device,
            network or hour). Up to 5 MB.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {accounts.length === 0 ? (
            <p className="text-sm text-muted-foreground">Record an account below first.</p>
          ) : (
            <form action={stageAdImportAction} className="flex flex-wrap items-end gap-3">
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs text-muted-foreground">Account</span>
                <select name="adAccountId" required className={input}>
                  {accounts.map((a) => (
                    <option key={a.id} value={a.id}>
                      {a.store.name}:{" "}
                      {AD_PLATFORMS[a.platform as keyof typeof AD_PLATFORMS] ?? a.platform}{" "}
                      {a.name ?? a.externalId} ({a.currency})
                    </option>
                  ))}
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs text-muted-foreground">Dates like 01/02/2026 mean</span>
                <select name="slashDateOrder" defaultValue="" className={input}>
                  <option value="">Work it out from the file</option>
                  <option value="MDY">Month/day/year</option>
                  <option value="DMY">Day/month/year</option>
                </select>
              </label>
              <label className="flex flex-col gap-1 text-sm">
                <span className="text-xs text-muted-foreground">File (.csv)</span>
                <input
                  type="file"
                  name="file"
                  accept=".csv,text/csv"
                  required
                  className="text-sm"
                />
              </label>
              <button type="submit" className={button}>
                Preview
              </button>
            </form>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Accounts and imports</CardTitle>
          <CardDescription>
            Each account belongs to one store; its campaigns cannot be imported under another.
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-4">
          {accounts.map((a) => (
            <div key={a.id} className="rounded-md border p-3">
              <p className="text-sm font-medium">
                {a.store.name}:{" "}
                {AD_PLATFORMS[a.platform as keyof typeof AD_PLATFORMS] ?? a.platform} {a.name ?? ""}{" "}
                <span className="text-muted-foreground">
                  {a.externalId} • {a.currency}
                  {a.timeZone ? ` • ${a.timeZone}` : ""}
                </span>
              </p>
              {a.importRuns.length === 0 ? (
                <p className="text-xs text-muted-foreground">No imports yet.</p>
              ) : (
                <ul className="mt-2 space-y-2 text-xs">
                  {a.importRuns.map((r) => (
                    <li key={r.id} className="flex flex-wrap items-center gap-2">
                      <Badge variant={STATUS_TONE[r.status] ?? "outline"}>{r.status}</Badge>
                      <Link
                        href={`/marketing/intelligence/import?run=${r.id}`}
                        className="underline"
                      >
                        {r.fileName}
                      </Link>
                      <span className="text-muted-foreground">
                        {r.grain === "item_daily"
                          ? "Product items"
                          : r.grain === "conversion_daily"
                            ? "Conversions"
                            : "Campaigns"}{" "}
                        • {day(r.dateFrom)} to {day(r.dateTo)} • {r.rowsStored} rows
                        {r.rowsRejected ? `, ${r.rowsRejected} rejected` : ""}
                        {r.reverseReason ? ` • reversed: ${r.reverseReason}` : ""}
                      </span>
                      {r.status === "confirmed" ? (
                        <form action={reverseAdImportAction} className="flex items-center gap-1">
                          <input type="hidden" name="runId" value={r.id} />
                          <input
                            name="reason"
                            required
                            minLength={5}
                            placeholder="Why reverse it"
                            aria-label={`Reason for reversing ${r.fileName}`}
                            className="rounded border px-1.5 py-0.5"
                          />
                          <button type="submit" className="rounded border px-2 py-0.5">
                            Reverse
                          </button>
                        </form>
                      ) : null}
                    </li>
                  ))}
                </ul>
              )}
            </div>
          ))}

          <form
            action={createAdAccountAction}
            className="flex flex-wrap items-end gap-3 border-t pt-3"
          >
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Store</span>
              <select name="storeId" required className={input}>
                {stores.map((s) => (
                  <option key={s.id} value={s.id}>
                    {s.name}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Platform</span>
              <select name="platform" required className={input}>
                {Object.entries(AD_PLATFORMS).map(([key, label]) => (
                  <option key={key} value={key}>
                    {label}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Account id</span>
              <input
                name="externalId"
                required
                maxLength={64}
                placeholder="123-456-7890"
                className={input}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Name (optional)</span>
              <input name="name" maxLength={100} className={input} />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Currency</span>
              <input
                name="currency"
                required
                defaultValue="CAD"
                maxLength={3}
                className={`${input} w-20 uppercase`}
              />
            </label>
            <label className="flex flex-col gap-1 text-sm">
              <span className="text-xs text-muted-foreground">Time zone (optional)</span>
              <input
                name="timeZone"
                maxLength={64}
                placeholder="America/Toronto"
                className={input}
              />
            </label>
            <button type="submit" className={button}>
              Record account
            </button>
          </form>
        </CardContent>
      </Card>
    </div>
  );
}
