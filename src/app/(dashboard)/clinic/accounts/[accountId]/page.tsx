import Link from "next/link";
import { notFound } from "next/navigation";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatDate } from "@/lib/format";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { loadClinicActor } from "@/server/services/clinic/access";
import {
  ClinicAccessError,
  DRAFT_KIND_LABELS,
  DRAFT_STATUS_LABELS,
  TYPED_TEXT_EXCLUSION_LABEL,
  type DraftStatus,
} from "@/server/services/clinic/rules";
import { getClinicAccount } from "@/server/services/clinic/supply-lists";

import { NewSupplyListForm } from "../../forms";

export const metadata = { title: "Clinic account" };
export const dynamic = "force-dynamic";

type Props = { params: Promise<{ accountId: string }> };

const ROLE_LABELS = { admin: "Account admin", buyer: "Buyer" } as const;

export default async function ClinicAccountPage({ params }: Props): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.CLINIC_ACCESS);
  const actor = await loadClinicActor(user);
  const { accountId } = await params;
  const account = await getClinicAccount(actor, accountId).catch((error: unknown) => {
    // An account the actor cannot see answers as one that does not exist.
    if (error instanceof ClinicAccessError) return null;
    throw error;
  });
  if (!account) notFound();

  const editableSites = account.sites.filter((site) => site.canEdit && site.active);

  return (
    <div className="space-y-6">
      <PageHeader
        title={account.name}
        description={`Clinic account on ${account.storeName}. Supply lists are kept per site; a reorder or quote draft is started from a list.`}
        breadcrumb={
          <Link href="/clinic" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Clinic supply
          </Link>
        }
        actions={
          <>
            {account.isSynthetic ? <Badge variant="outline">Demonstration</Badge> : null}
            <Badge variant={account.status === "active" ? "success" : "warning"}>
              {account.status}
            </Badge>
          </>
        }
      />
      <div className="space-y-4 px-4 pb-8 md:px-6">
        <div className="grid gap-4 lg:grid-cols-2">
          <Card>
            <CardHeader>
              <CardTitle>Sites</CardTitle>
              <CardDescription>
                {account.myRole === "buyer"
                  ? "The sites you are assigned to."
                  : "Where this account takes delivery."}
              </CardDescription>
            </CardHeader>
            <CardContent>
              {account.sites.length === 0 ? (
                <p className="text-sm text-muted-foreground">No sites.</p>
              ) : (
                <ul className="space-y-1 text-sm">
                  {account.sites.map((site) => (
                    <li key={site.id} className="flex items-center justify-between gap-2">
                      <span className="min-w-0 break-words">{site.name}</span>
                      {!site.active ? <Badge variant="outline">Inactive</Badge> : null}
                    </li>
                  ))}
                </ul>
              )}
            </CardContent>
          </Card>

          {account.members ? (
            <Card>
              <CardHeader>
                <CardTitle>People</CardTitle>
                <CardDescription>
                  A buyer keeps lists and prepares drafts. The account admin submits them.
                </CardDescription>
              </CardHeader>
              <CardContent>
                {account.members.length === 0 ? (
                  <p className="text-sm text-muted-foreground">No members.</p>
                ) : (
                  <ul className="space-y-1 text-sm">
                    {account.members.map((member, index) => (
                      <li key={index} className="flex items-center justify-between gap-2">
                        <span className="min-w-0 break-words">{member.name}</span>
                        <span className="text-xs text-muted-foreground">
                          {ROLE_LABELS[member.role]}
                        </span>
                      </li>
                    ))}
                  </ul>
                )}
              </CardContent>
            </Card>
          ) : null}
        </div>

        <Card>
          <CardHeader>
            <CardTitle>Supply lists</CardTitle>
            <CardDescription>
              The products a site reorders, with the usual quantity of each.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-4">
            {account.supplyLists.length === 0 ? (
              <p className="text-sm text-muted-foreground">No supply lists yet.</p>
            ) : (
              <ul className="divide-y" data-testid="clinic-supply-lists">
                {account.supplyLists.map((list) => (
                  <li
                    key={list.id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <Link href={`/clinic/lists/${list.id}`} className="font-medium hover:underline">
                      {list.name}
                    </Link>
                    <span className="text-xs text-muted-foreground">
                      {list.siteName} · {list.lines} line{list.lines === 1 ? "" : "s"}
                    </span>
                  </li>
                ))}
              </ul>
            )}
            {editableSites.length > 0 && account.status === "active" ? (
              <NewSupplyListForm
                accountId={account.id}
                sites={editableSites}
                label={TYPED_TEXT_EXCLUSION_LABEL}
              />
            ) : null}
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Drafts</CardTitle>
            <CardDescription>
              Reorder and quote drafts, newest first. A draft is a request for staff to review.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {account.drafts.length === 0 ? (
              <p className="text-sm text-muted-foreground">No drafts yet.</p>
            ) : (
              <ul className="divide-y" data-testid="clinic-drafts">
                {account.drafts.map((draft) => (
                  <li
                    key={draft.id}
                    className="flex flex-col gap-1 py-2 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/clinic/drafts/${draft.id}`}
                        className="font-medium hover:underline"
                      >
                        {DRAFT_KIND_LABELS[draft.kind]}
                        {draft.listName ? `: ${draft.listName}` : ""}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {draft.siteName} · {draft.lines} line{draft.lines === 1 ? "" : "s"} ·
                        changed {formatDate(draft.updatedAt)}
                      </p>
                    </div>
                    <Badge variant={draft.status === "submitted" ? "warning" : "outline"}>
                      {DRAFT_STATUS_LABELS[draft.status as DraftStatus] ?? draft.status}
                    </Badge>
                  </li>
                ))}
              </ul>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
