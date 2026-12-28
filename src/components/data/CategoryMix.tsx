import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { formatCurrency, formatPercent } from "@/lib/format";

type Props = {
  categories: { name: string; sales: number; share: number }[];
  description?: string;
};

/**
 * Sales by product category as horizontal bars, largest first. The bar is
 * drawn against the largest category, and the share beside it is of the
 * whole, so the two are not the same number.
 */
export function CategoryMix({ categories, description }: Props) {
  const largest = categories.reduce((max, row) => Math.max(max, row.sales), 0);
  return (
    <Card className="flex h-full flex-col">
      <CardHeader className="pb-3">
        <CardTitle className="text-base">Category mix</CardTitle>
        {description && <CardDescription className="text-xs">{description}</CardDescription>}
      </CardHeader>
      <CardContent className="flex-1 pt-0">
        {categories.length === 0 ? (
          <p className="py-8 text-center text-sm text-muted-foreground">
            No categorised sales in this window.
          </p>
        ) : (
          <ul className="space-y-3.5">
            {categories.map((row, index) => (
              <li key={row.name} className="space-y-1.5 text-sm">
                <div className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 truncate" title={row.name}>
                    {row.name}
                  </span>
                  <span className="shrink-0 whitespace-nowrap tabular-nums">
                    <span className="font-semibold">{formatPercent(row.share, 0)}</span>{" "}
                    <span className="text-muted-foreground">({formatCurrency(row.sales)})</span>
                  </span>
                </div>
                <div className="h-2.5 overflow-hidden rounded-full bg-muted" aria-hidden="true">
                  <div
                    className="h-full rounded-full bg-brand"
                    style={{
                      width: `${largest > 0 ? Math.max(2, (row.sales / largest) * 100) : 0}%`,
                      opacity: Math.max(0.35, 1 - index * 0.13),
                    }}
                  />
                </div>
              </li>
            ))}
          </ul>
        )}
      </CardContent>
    </Card>
  );
}
