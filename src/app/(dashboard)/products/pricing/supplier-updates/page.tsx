import Link from "next/link";
import { ArrowLeft, Upload } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { listSupplierPriceUpdates } from "@/server/services/pricing/supplier-price-update/service";

export const metadata = { title: "Supplier price updates" };
export const dynamic = "force-dynamic";

const STATUS_VARIANT = { draft: "outline", approved: "success", cancelled: "secondary" } as const;

export default async function SupplierPriceUpdatesPage() {
  const user = await requirePermission(PERMISSIONS.PRICING_VIEW);
  const canCreate = userHasPermission(user, PERMISSIONS.PRICING_CREATE_RUNS);
  const updates = await listSupplierPriceUpdates();

  return (
    <div>
      <PageHeader
        title="Supplier price updates"
        description="Set store prices from a supplier's cost sheet: cost times a multiplier you choose per store, reviewed line by line before anything is approved. This stage changes no price in a store."
        breadcrumb={
          <Link href="/products/pricing" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Pricing Intelligence
          </Link>
        }
        actions={
          canCreate ? (
            <Button asChild>
              <Link href="/products/pricing/supplier-updates/new">
                <Upload /> Upload a price sheet
              </Link>
            </Button>
          ) : null
        }
      />
      <div className="p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Price updates</CardTitle>
            <CardDescription>
              One per sheet and store, newest first. The last hundred are listed.
            </CardDescription>
          </CardHeader>
          <CardContent>
            {updates.length === 0 ? (
              <p className="text-sm text-muted-foreground">
                No supplier price sheet has been uploaded yet.
              </p>
            ) : (
              <div className="overflow-x-auto">
                <table className="w-full min-w-[44rem] text-sm">
                  <thead>
                    <tr className="border-b text-left text-xs text-muted-foreground">
                      <th className="py-2 pr-3 font-medium">Created</th>
                      <th className="py-2 pr-3 font-medium">Store</th>
                      <th className="py-2 pr-3 font-medium">Supplier</th>
                      <th className="py-2 pr-3 font-medium">Sheet</th>
                      <th className="py-2 pr-3 text-right font-medium">Multiplier</th>
                      <th className="py-2 pr-3 text-right font-medium">Lines</th>
                      <th className="py-2 pr-3 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {updates.map((update) => (
                      <tr key={update.id} className="border-b last:border-0">
                        <td className="whitespace-nowrap py-2 pr-3">
                          <Link
                            href={`/products/pricing/supplier-updates/${update.id}`}
                            className="font-medium hover:underline"
                          >
                            {update.createdAt.toISOString().slice(0, 10)}
                          </Link>
                        </td>
                        <td className="py-2 pr-3">{update.store.name}</td>
                        <td className="py-2 pr-3">{update.supplier?.name ?? "—"}</td>
                        <td className="max-w-[16rem] truncate py-2 pr-3" title={update.fileName}>
                          {update.fileName}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {Number(update.multiplier).toFixed(3)}
                        </td>
                        <td className="py-2 pr-3 text-right tabular-nums">
                          {update._count.items.toLocaleString("en-CA")}
                        </td>
                        <td className="py-2 pr-3">
                          <Badge variant={STATUS_VARIANT[update.status]}>{update.status}</Badge>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
