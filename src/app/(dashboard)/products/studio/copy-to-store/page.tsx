import Link from "next/link";
import { ArrowLeft, Copy } from "lucide-react";

import { PageHeader } from "@/components/shell/PageHeader";
import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission, userHasPermission } from "@/server/permissions";
import { TWIN_BACKLOG_BATCH_SIZES } from "@/server/services/product-studio/publish-eligibility";
import {
  getTwinBacklogStores,
  listTwinBacklog,
} from "@/server/services/product-studio/twin-backlog";

import { BacklogForm } from "./backlog-form";

export const metadata = { title: "Copy Studio work to the other store" };
export const dynamic = "force-dynamic";

/** How many candidates the table lists; the batch takes from the top. */
const SHOWN = 100;

export default async function CopyToStorePage({
  searchParams,
}: {
  searchParams: Promise<{ store?: string }>;
}) {
  const user = await requirePermission(PERMISSIONS.PRODUCTS_UPDATE);
  await requirePermission(PERMISSIONS.AI_USE);
  const mayPublish = userHasPermission(user, PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE);
  const params = await searchParams;
  const stores = await getTwinBacklogStores();
  const store = stores.find((s) => s.storeId === params.store) ?? stores[0] ?? null;
  const candidates = store ? await listTwinBacklog(store.storeId) : [];

  return (
    <div>
      <PageHeader
        title="Copy Studio work to the other store"
        description="Projects whose images and description were published to one store, and the same product on the other store that has received none of it."
        breadcrumb={
          <Link href="/products/studio" className="inline-flex items-center gap-1 hover:underline">
            <ArrowLeft className="h-3 w-3" /> Product Studio
          </Link>
        }
      />
      <div className="space-y-4 p-4 md:p-6">
        {stores.length === 0 || !store ? (
          <p className="rounded-md border p-6 text-center text-sm text-muted-foreground">
            Nothing to copy: every project&rsquo;s published work is already on the same product in
            the other store, or that store does not list it.
          </p>
        ) : (
          <>
            <nav className="flex flex-wrap gap-2" aria-label="Target store">
              {stores.map((s) => (
                <Link
                  key={s.storeId}
                  href={`/products/studio/copy-to-store?store=${s.storeId}`}
                  aria-current={s.storeId === store.storeId ? "page" : undefined}
                  className={
                    s.storeId === store.storeId
                      ? "rounded-md bg-primary px-3 py-1.5 text-xs font-medium text-primary-foreground"
                      : "rounded-md border px-3 py-1.5 text-xs font-medium text-muted-foreground hover:bg-accent"
                  }
                >
                  To {s.storeName} · {s.count}
                </Link>
              ))}
            </nav>

            <section className="space-y-3 rounded-lg border bg-card p-4">
              <h2 className="flex items-center gap-2 text-sm font-semibold">
                <Copy className="h-4 w-4" aria-hidden />
                {candidates.length.toLocaleString()} project
                {candidates.length === 1 ? "" : "s"} to copy to {store.storeName}
              </h2>
              <p className="text-xs text-muted-foreground">
                {`Each one is linked to its listing on ${store.storeName} and published there under the same checks as publishing one by one: the store must still list the product under the same SKU and a name that agrees, the project must still match its own listing, and a listing with its own Studio project is left alone. Images are added after the store’s own and the description is replaced. A batch takes the projects from the top of the list and stops at the first write that fails. A project already refused or failed since its last publish is left for a person, and one whose main listing was restored is not offered.`}
              </p>
              {mayPublish ? (
                <BacklogForm
                  storeId={store.storeId}
                  storeName={store.storeName}
                  sizes={TWIN_BACKLOG_BATCH_SIZES}
                />
              ) : (
                <p className="text-xs text-muted-foreground">A Super Admin can copy these.</p>
              )}
            </section>

            <div className="relative overflow-x-auto rounded-lg border">
              <table className="w-full min-w-[640px] text-sm">
                <thead className="text-left text-xs uppercase tracking-wide text-muted-foreground">
                  <tr>
                    <th className="px-4 py-2 font-medium">Project</th>
                    <th className="px-4 py-2 font-medium">SKU</th>
                    <th className="px-4 py-2 font-medium">Receiving listing</th>
                    <th className="px-4 py-2 font-medium">Last published to the main listing</th>
                  </tr>
                </thead>
                <tbody>
                  {candidates.slice(0, SHOWN).map((c) => (
                    <tr key={c.projectId} className="border-t">
                      <td className="px-4 py-2">
                        <Link href={`/products/studio/${c.projectId}`} className="hover:underline">
                          {c.projectTitle}
                        </Link>
                      </td>
                      <td className="px-4 py-2 font-mono text-xs">{c.sku}</td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">{c.twinName}</td>
                      <td className="px-4 py-2 text-xs text-muted-foreground">
                        {c.lastPublishedAt ? c.lastPublishedAt.toISOString().slice(0, 10) : "—"}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {candidates.length > SHOWN ? (
                <p className="border-t px-4 py-2 text-xs text-muted-foreground">
                  Showing the first {SHOWN} of {candidates.length.toLocaleString()}.
                </p>
              ) : null}
            </div>
          </>
        )}
      </div>
    </div>
  );
}
