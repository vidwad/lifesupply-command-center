import Link from "next/link";
import { ArrowLeft, Building2 } from "lucide-react";

import { DataTable, TBody, TD, TH, THead, TR } from "@/components/data/DataTable";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { EmptyState } from "@/components/feedback/EmptyState";
import { PageHeader } from "@/components/shell/PageHeader";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";
import {
  PermissionDeniedError,
  requireUser,
  userHasAnyPermission,
  userHasPermission,
} from "@/server/permissions";
import { listPricingCompetitors } from "@/server/services/pricing";
import { isSuperAdmin, superAdminsAmong } from "@/server/services/super-admin";

import { CompetitorForm, RowActions } from "../../products/pricing/setup-forms";

export const metadata = { title: "Competitors" };
export const dynamic = "force-dynamic";

const SITE_TYPE_LABEL: Record<string, string> = {
  manufacturer: "Manufacturer",
  distributor: "Distributor",
  competitor_retailer: "Competitor retailer",
  marketplace: "Marketplace",
};

/**
 * One list of the sites we compare against and take photos and facts from
 * (owner decisions, 2026-12-31): price checks, product comparisons and photo
 * searches all read it. Who added an entry is kept, so a Super Admin's entry
 * is changed only by a Super Admin.
 */
export default async function AdminCompetitorsPage() {
  const user = await requireUser();
  if (
    !userHasAnyPermission(user, [PERMISSIONS.PRICING_MANAGE_COMPETITORS, PERMISSIONS.PRICING_VIEW])
  ) {
    throw new PermissionDeniedError(PERMISSIONS.PRICING_MANAGE_COMPETITORS);
  }
  const canManage = userHasPermission(user, PERMISSIONS.PRICING_MANAGE_COMPETITORS);
  const competitors = await listPricingCompetitors();
  const creatorIds = [
    ...new Set(competitors.map((row) => row.createdById).filter((id): id is string => !!id)),
  ];
  const [creators, superAdmins] = await Promise.all([
    creatorIds.length > 0
      ? prisma.user.findMany({
          where: { id: { in: creatorIds } },
          select: { id: true, name: true },
        })
      : Promise.resolve([]),
    isSuperAdmin(user.permissions)
      ? Promise.resolve(new Set<string>())
      : superAdminsAmong(creatorIds),
  ]);
  // Names only: a colleague's email address is not shown here.
  const creatorName = new Map(creators.map((row) => [row.id, row.name ?? "A colleague"]));
  // The service's own rule (mayChangePricingRecord): a Super Admin may change
  // anything; anyone else what a non-Super Admin added. An entry from before
  // creators were recorded counts as a Super Admin's.
  const mayChange = (createdById: string | null) =>
    isSuperAdmin(user.permissions) || (createdById != null && !superAdmins.has(createdById));

  return (
    <div>
      <PageHeader
        title="Competitors"
        description="The sites we compare prices against and take product photos and facts from. Searches look at these sites first and go to the open web only when none of them has the product."
        breadcrumb={
          <Link href="/admin" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Admin
          </Link>
        }
      />
      <div className="space-y-6 p-4 md:p-6">
        <Card>
          <CardHeader className="pb-3">
            <CardTitle className="text-base">The list</CardTitle>
            <CardDescription>
              A site is contacted for price checks only when it is ticked for them and its terms
              review says it may be. Adding a site contacts nothing.
            </CardDescription>
          </CardHeader>
          <CardContent className="p-0">
            {competitors.length === 0 ? (
              <EmptyState
                icon={Building2}
                title="No sites yet"
                description="Add manufacturers, distributors, competitor stores and marketplaces below."
                className="m-4 border-0 bg-transparent"
              />
            ) : (
              <DataTable className="rounded-none border-0">
                <THead>
                  <tr>
                    <TH>Name</TH>
                    <TH>Kind</TH>
                    <TH>Used for</TH>
                    <TH>Website</TH>
                    <TH>Terms review</TH>
                    <TH>Status</TH>
                    <TH>Added by</TH>
                    {canManage ? <TH>Actions</TH> : null}
                  </tr>
                </THead>
                <TBody>
                  {competitors.map((competitor) => {
                    const changeable = canManage && mayChange(competitor.createdById);
                    const uses = [
                      competitor.useForPriceChecks ? "Prices" : null,
                      competitor.useForComparisons ? "Comparisons" : null,
                      competitor.useForPhotos ? "Photos" : null,
                    ].filter(Boolean);
                    return (
                      <TR key={competitor.id}>
                        <TD className="font-medium">
                          {competitor.name}
                          {changeable ? (
                            <details className="mt-1 text-xs font-normal">
                              <summary className="cursor-pointer text-primary">Edit</summary>
                              <div className="mt-3 max-w-3xl rounded-md border p-4">
                                <CompetitorForm
                                  values={{
                                    id: competitor.id,
                                    name: competitor.name,
                                    siteType: competitor.siteType,
                                    useForPriceChecks: competitor.useForPriceChecks,
                                    useForComparisons: competitor.useForComparisons,
                                    useForPhotos: competitor.useForPhotos,
                                    baseUrl: competitor.baseUrl,
                                    country: competitor.country,
                                    currency: competitor.currency,
                                    searchUrlTemplate: competitor.searchUrlTemplate,
                                    productUrlPattern: competitor.productUrlPattern,
                                    rateLimitPerHour: competitor.rateLimitPerHour,
                                    termsReviewStatus: competitor.termsReviewStatus,
                                    requiresManualUrlMapping: competitor.requiresManualUrlMapping,
                                    enabled: competitor.enabled,
                                    notes: competitor.notes,
                                  }}
                                />
                              </div>
                            </details>
                          ) : null}
                        </TD>
                        <TD>{SITE_TYPE_LABEL[competitor.siteType] ?? competitor.siteType}</TD>
                        <TD className="text-xs">{uses.length > 0 ? uses.join(", ") : "Nothing"}</TD>
                        <TD className="max-w-xs truncate text-muted-foreground">
                          {competitor.baseUrl}
                        </TD>
                        <TD>
                          <Badge
                            variant={
                              competitor.termsReviewStatus === "reviewed_allowed"
                                ? "success"
                                : competitor.termsReviewStatus === "pending"
                                  ? "outline"
                                  : "warning"
                            }
                          >
                            {competitor.termsReviewStatus}
                          </Badge>
                        </TD>
                        <TD>
                          <Badge variant={competitor.enabled ? "success" : "outline"}>
                            {competitor.enabled ? "enabled" : "disabled"}
                          </Badge>
                        </TD>
                        <TD className="text-xs text-muted-foreground">
                          {competitor.createdById
                            ? (creatorName.get(competitor.createdById) ?? "Unknown")
                            : "Before records"}
                        </TD>
                        {canManage ? (
                          <TD>
                            {changeable ? (
                              <RowActions
                                id={competitor.id}
                                enabled={competitor.enabled}
                                kind="competitor"
                              />
                            ) : (
                              <span className="text-xs text-muted-foreground">
                                Super Admin only
                              </span>
                            )}
                          </TD>
                        ) : null}
                      </TR>
                    );
                  })}
                </TBody>
              </DataTable>
            )}
          </CardContent>
        </Card>

        {canManage ? (
          <Card>
            <CardHeader>
              <CardTitle className="text-base">Add a site</CardTitle>
              <CardDescription>
                Tick what the site may be used for. Price checks also need its terms reviewed and
                allowed; a manufacturer is never price-checked.
              </CardDescription>
            </CardHeader>
            <CardContent>
              <CompetitorForm />
            </CardContent>
          </Card>
        ) : null}
      </div>
    </div>
  );
}
