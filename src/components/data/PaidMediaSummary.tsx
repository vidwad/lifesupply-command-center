/**
 * Paid media on the executive dashboard (MI-04f, docs/49 §16): per store,
 * the last 30 days' advertising spend, TACoS on net sales, and the campaigns
 * the Marketing Intelligence worklist holds, with links. A figure that is
 * not known says why; nothing is shown as zero.
 */
import Link from "next/link";
import { TrendingUp } from "lucide-react";

import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency } from "@/lib/format";
import {
  getMarketingSummary,
  type MarketingSummary,
} from "@/server/services/marketing-intelligence/dashboard-summary";
import { displayFigure, type Figure } from "@/server/services/product-intelligence/metrics";

const CURRENCY = "CAD";

/** The figure's text and its qualifier (partial days, why it is withheld), as the screen shows. */
function shown(figure: Figure, unit: "currency" | "percent") {
  const base = displayFigure(figure, unit);
  const text =
    unit === "currency" && figure.kind === "value"
      ? formatCurrency(figure.value, CURRENCY)
      : base.text;
  return {
    text,
    available: base.available,
    detail: base.detail && base.detail !== text ? base.detail : null,
  };
}

export function PaidMediaSummary({ summary }: { summary: MarketingSummary }) {
  // "Nothing yet" only when every store was read and none has an account;
  // a store that could not be read is never taken for one with nothing.
  const nothingYet = summary.stores.every((s) => s.read && s.accounts === 0);
  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <TrendingUp className="h-4 w-4" /> Paid media
        </CardTitle>
        <CardDescription className="text-xs">
          {summary.from} to {summary.to}. Spend from accounts in {CURRENCY}; TACoS on net sales.
        </CardDescription>
      </CardHeader>
      <CardContent className="flex-1 space-y-3">
        {nothingYet ? (
          <p className="text-sm text-muted-foreground">
            No advertising figures yet: no platform is connected and no export has been imported.{" "}
            <Link href="/marketing/intelligence?view=health" className="underline">
              Data Health
            </Link>
          </p>
        ) : (
          <ul className="divide-y">
            {summary.stores.map((store) => {
              const spend = shown(store.spend, "currency");
              const tacos = shown(store.tacos, "percent");
              if (!store.read) {
                return (
                  <li key={store.storeId} className="py-2 text-sm">
                    <div className="flex flex-wrap items-baseline justify-between gap-2">
                      <span className="font-medium">{store.storeName}</span>
                      <span className="text-muted-foreground">Could not be read just now</span>
                    </div>
                  </li>
                );
              }
              return (
                <li key={store.storeId} className="py-2 text-sm">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <Link
                      href={`/marketing/intelligence?store=${store.storeId}`}
                      className="font-medium hover:underline"
                    >
                      {store.storeName}
                    </Link>
                    <span
                      className={
                        spend.available ? "font-semibold tabular-nums" : "text-muted-foreground"
                      }
                    >
                      {spend.text}
                    </span>
                  </div>
                  {spend.detail ? (
                    <p className="text-[11px] text-muted-foreground">{spend.detail}</p>
                  ) : null}
                  <div className="mt-0.5 flex flex-wrap justify-between gap-2 text-xs text-muted-foreground">
                    <span>
                      TACoS {tacos.text}
                      {tacos.detail ? (
                        <span className="block text-[11px]">{tacos.detail}</span>
                      ) : null}
                    </span>
                    {store.accounts === 0 ? null : store.worklist == null ? (
                      <span>Worklist could not be read</span>
                    ) : store.worklist > 0 ? (
                      <Link
                        href={`/marketing/intelligence?store=${store.storeId}&view=worklist`}
                        className="text-foreground underline"
                      >
                        {store.worklist} campaign{store.worklist === 1 ? "" : "s"} to look at
                      </Link>
                    ) : (
                      <span>Nothing on the worklist</span>
                    )}
                  </div>
                </li>
              );
            })}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}

/**
 * The card as its own async piece, rendered inside a Suspense boundary so
 * the rest of the dashboard never waits for it; a failed read leaves it out.
 */
export async function PaidMediaCard() {
  const summary = await getMarketingSummary().catch(() => null);
  return summary ? <PaidMediaSummary summary={summary} /> : null;
}

export function PaidMediaCardSkeleton() {
  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="flex items-center gap-2 text-base">
          <TrendingUp className="h-4 w-4" /> Paid media
        </CardTitle>
        <CardDescription className="text-xs">Loading the last 30 days…</CardDescription>
      </CardHeader>
    </Card>
  );
}
