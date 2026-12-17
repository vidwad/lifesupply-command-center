import Link from "next/link";
import { ArrowLeft } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { FEATURE_FLAGS } from "@/lib/feature-flags";
import { PERMISSIONS } from "@/lib/permissions";
import { prisma } from "@/server/db/client";
import { requirePermission } from "@/server/permissions";
import { requireFeature } from "@/server/services/feature-flags";
import {
  DEFAULT_REVIEW_THRESHOLD_PCT,
  ROUNDING_LABELS,
  ROUNDING_MODES,
} from "@/server/services/pricing/supplier-price-update/cost-plus";

import { SupplierPriceUpdateUploadForm } from "../forms";

export const metadata = { title: "Upload a supplier price sheet" };
export const dynamic = "force-dynamic";

export default async function NewSupplierPriceUpdatePage() {
  await requirePermission(PERMISSIONS.PRICING_CREATE_RUNS);
  await requireFeature(FEATURE_FLAGS.PRICING_INTELLIGENCE);
  const [stores, suppliers] = await Promise.all([
    prisma.store.findMany({
      where: { platform: "bigcommerce" },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
    prisma.supplier.findMany({
      where: { deletedAt: null },
      select: { id: true, name: true },
      orderBy: { name: "asc" },
    }),
  ]);

  return (
    <div>
      <PageHeader
        title="Upload a supplier price sheet"
        description="Each line is matched to the store's listings by SKU and given a proposed regular price of cost times the store's multiplier. You review the result before approving anything."
        breadcrumb={
          <Link
            href="/products/pricing/supplier-updates"
            className="inline-flex items-center gap-1 hover:underline"
          >
            <ArrowLeft className="h-3 w-3" /> Supplier price updates
          </Link>
        }
      />
      <div className="mx-auto max-w-3xl p-4 md:p-6">
        <Card>
          <CardHeader>
            <CardTitle>Sheet and pricing</CardTitle>
            <CardDescription>
              Lines that cannot be priced are kept and marked with the reason, so nothing drops out
              of sight. Large changes wait for you rather than going straight to ready.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <SupplierPriceUpdateUploadForm
              stores={stores}
              suppliers={suppliers}
              roundingOptions={ROUNDING_MODES.map((mode) => ({
                value: mode,
                label: ROUNDING_LABELS[mode],
              }))}
              defaultThreshold={DEFAULT_REVIEW_THRESHOLD_PCT}
            />
          </CardContent>
        </Card>
      </div>
    </div>
  );
}
