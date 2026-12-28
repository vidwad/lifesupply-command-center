import Link from "next/link";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { loadClinicActor } from "@/server/services/clinic/access";
import { listClinicAccounts } from "@/server/services/clinic/supply-lists";

export const metadata = { title: "Clinic supply" };
export const dynamic = "force-dynamic";

export default async function ClinicSupplyPage(): Promise<React.JSX.Element> {
  const user = await requirePermission(PERMISSIONS.CLINIC_ACCESS);
  const actor = await loadClinicActor(user);
  const accounts = await listClinicAccounts(actor);

  return (
    <div className="space-y-6">
      <PageHeader
        title="Clinic supply"
        description="Standing supply lists and reorder drafts for clinic accounts. A draft is a request that staff review. Nothing on these pages places an order, changes a price or contacts a store or a supplier."
      />
      <div className="space-y-4 px-4 pb-8 md:px-6">
        <Card>
          <CardContent className="space-y-1 pt-6 text-sm">
            <p className="font-medium">This is a working demonstration.</p>
            <p className="text-muted-foreground">
              It runs on demonstration accounts. Prices shown are the storefront&apos;s list prices
              and are not verified account prices. An approved draft is a reviewed request: a person
              places any order on the storefront.
            </p>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>{actor.isStaff ? "Clinic accounts" : "Your clinic accounts"}</CardTitle>
            <CardDescription>
              {actor.isStaff
                ? "Every clinic account. Open one to see its sites, supply lists and drafts."
                : "The accounts you work for. You see the sites you are assigned to."}
            </CardDescription>
          </CardHeader>
          <CardContent>
            {accounts.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                {actor.isStaff
                  ? "There are no clinic accounts yet."
                  : "You are not a member of a clinic account yet. Ask LifeSupply staff to add you."}
              </p>
            ) : (
              <ul className="divide-y" data-testid="clinic-accounts">
                {accounts.map((account) => (
                  <li
                    key={account.id}
                    className="flex flex-col gap-2 py-3 sm:flex-row sm:items-center sm:justify-between"
                  >
                    <div className="min-w-0">
                      <Link
                        href={`/clinic/accounts/${account.id}`}
                        className="font-medium hover:underline"
                      >
                        {account.name}
                      </Link>
                      <p className="text-xs text-muted-foreground">
                        {account.storeName} · {account.sites} site{account.sites === 1 ? "" : "s"} ·{" "}
                        {account.supplyLists} supply list{account.supplyLists === 1 ? "" : "s"}
                      </p>
                    </div>
                    <div className="flex flex-wrap gap-2">
                      {account.isSynthetic ? <Badge variant="outline">Demonstration</Badge> : null}
                      {account.status !== "active" ? (
                        <Badge variant="warning">{account.status}</Badge>
                      ) : null}
                      {account.draftsOpen > 0 ? (
                        <Badge variant="secondary">{account.draftsOpen} open</Badge>
                      ) : null}
                      {account.draftsWaiting > 0 ? (
                        <Badge variant="warning">{account.draftsWaiting} waiting for review</Badge>
                      ) : null}
                    </div>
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
