/**
 * Campaign brand labels (MI-04g, docs/49 §17). Mark each campaign brand,
 * non-brand or mixed, so the overview can split spend and ROAS and brand
 * returns do not flatter advertising as a whole. A suggestion from the
 * campaign's name is shown beside each; nothing is labelled without a person.
 * Needs `marketing.manage_targets`.
 */
import { cookies } from "next/headers";
import Link from "next/link";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import {
  BRAND_CLASSES,
  LABEL_PAGE_SIZE,
  listCampaignLabels,
} from "@/server/services/marketing-intelligence/brand";
import { PLATFORM_LABEL } from "@/server/services/marketing-intelligence/overview";
import { listIntelligenceStores } from "@/server/services/product-intelligence";

import { readFlash } from "../import/flash";
import { PendingSubmitButton } from "../pending-button";
import { saveCampaignLabelsAction } from "./actions";
import { LABELS_FLASH_COOKIE } from "./flash";

export const metadata = { title: "Campaign labels" };
export const dynamic = "force-dynamic";

type Props = { searchParams: Promise<Record<string, string | string[] | undefined>> };
const one = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);
const input = "rounded-md border bg-background px-2 py-1.5 text-sm";

export default async function CampaignLabelsPage({ searchParams }: Props) {
  const user = await requirePermission(PERMISSIONS.MARKETING_MANAGE_TARGETS);
  const params = await searchParams;
  const stores = await listIntelligenceStores();
  const requested = one(params.store);
  const storeId = stores.find((s) => s.id === requested)?.id ?? stores[0]?.id ?? null;
  const { error, ok } = readFlash((await cookies()).get(LABELS_FLASH_COOKIE)?.value, one(params.m));
  if (!storeId) {
    return <PageHeader title="Campaign labels" description="No store is set up yet." />;
  }
  const { campaigns, truncated } = await listCampaignLabels(storeId);
  const canSeeScreen = user.permissions.includes(PERMISSIONS.MARKETING_VIEW);

  return (
    <div className="space-y-4">
      <PageHeader
        title="Campaign labels"
        description="Mark each campaign brand (bidding on the store's own name), non-brand or mixed. Brand campaigns mostly reach people already looking for the store, so the overview shows their spend and ROAS apart."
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
                href={`/marketing/intelligence?store=${storeId}`}
                className="inline-flex items-center rounded-md border border-input bg-background px-3 py-2 text-sm font-medium hover:bg-accent"
              >
                Back to Marketing Intelligence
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
          <CardTitle className="text-base">Campaigns</CardTitle>
          <CardDescription>
            The suggestion reads the campaign&apos;s name only: &quot;brand&quot; suggests brand;
            &quot;non-brand&quot;, &quot;NB&quot; or &quot;generic&quot; suggests non-brand. It is
            never applied on its own: choose and save. Only rows you change are saved.
          </CardDescription>
        </CardHeader>
        <CardContent>
          {campaigns.length === 0 ? (
            <p className="text-sm text-muted-foreground">
              No campaigns yet: they appear once a campaign export is imported.
            </p>
          ) : (
            <form action={saveCampaignLabelsAction} className="space-y-3">
              <input type="hidden" name="storeId" value={storeId} />
              <DataTable>
                <THead>
                  <TR>
                    <TH>Campaign</TH>
                    <TH>Account</TH>
                    <TH>Suggestion</TH>
                    <TH>Label</TH>
                  </TR>
                </THead>
                <TBody>
                  {campaigns.map((c) => (
                    <TR key={c.id}>
                      <TD className="[overflow-wrap:anywhere]">
                        <span className="font-medium">{c.name}</span>
                        <span className="block text-xs text-muted-foreground">{c.externalId}</span>
                      </TD>
                      <TD className="text-xs">
                        {PLATFORM_LABEL[c.platform] ?? c.platform} {c.account}
                      </TD>
                      <TD className="text-xs text-muted-foreground">
                        {c.suggestion ? BRAND_CLASSES[c.suggestion] : "—"}
                      </TD>
                      <TD className="relative">
                        <label className="sr-only" htmlFor={`label-${c.id}`}>
                          Label for {c.name}
                        </label>
                        <input type="hidden" name={`was:${c.id}`} value={c.brandClass} />
                        <select
                          id={`label-${c.id}`}
                          name={`label:${c.id}`}
                          defaultValue={c.brandClass}
                          className={input}
                        >
                          {Object.entries(BRAND_CLASSES).map(([key, label]) => (
                            <option key={key} value={key}>
                              {label}
                            </option>
                          ))}
                        </select>
                      </TD>
                    </TR>
                  ))}
                </TBody>
              </DataTable>
              {truncated ? (
                <p className="text-xs text-muted-foreground">
                  Showing the first {LABEL_PAGE_SIZE.toLocaleString()} campaigns, unlabelled first.
                </p>
              ) : null}
              <PendingSubmitButton
                pendingLabel="Saving…"
                className="rounded-md bg-primary px-3 py-1.5 text-sm font-medium text-primary-foreground"
              >
                Save labels
              </PendingSubmitButton>
            </form>
          )}
        </CardContent>
      </Card>
    </div>
  );
}
