/**
 * The product page's "Sales — last 90 days" figures, from the product's sale
 * lines (2026-12-29).
 *
 * Revenue, units and order lines count every line. Gross profit and margin
 * are taken only over lines whose cost is known, because an unknown cost is
 * not a free item: the store sends a cost of zero when it has none (on
 * production 4 of 2,876 recent lines carried a cost above zero, and none an
 * estimated gross profit), and summing those as zero put a margin of 0% or
 * 100% on every product. A line's cost is known when it carries an estimated
 * gross profit, or else a unit cost above zero. When no line is costed, gross
 * profit and margin are null and the page shows a dash.
 *
 * Caveat: the order sync seeds a line's unit cost from BigCommerce's
 * `cost_price_inc_tax` while its subtotal is `total_ex_tax`, so where a store
 * records cost with tax the fallback understates the margin. These are the
 * order's own historical costs, not the current cost the Product
 * Intelligence card estimates from, so the two cards can differ.
 *
 * Pure: no database, so it is tested directly.
 */

export type SaleLine = {
  lineSubtotal: number;
  quantity: number;
  unitCost: number | null;
  estimatedGrossProfit: number | null;
};

export type SaleLineSummary = {
  revenue: number;
  quantity: number;
  orderLines: number;
  /** Revenue of the lines whose cost is known. */
  costedRevenue: number;
  costedLines: number;
  /** Over costed lines only; null when none is costed. */
  grossProfit: number | null;
  /** grossProfit / costedRevenue; null when unknown. */
  margin: number | null;
};

/** The cost a store sends for "none" is zero, so only a positive cost is known. */
export function knownCost(cost: number | null | undefined): number | null {
  return cost != null && Number.isFinite(cost) && cost > 0 ? cost : null;
}

export function lineGrossProfit(line: SaleLine): number | null {
  if (line.estimatedGrossProfit != null && Number.isFinite(line.estimatedGrossProfit)) {
    return line.estimatedGrossProfit;
  }
  const cost = knownCost(line.unitCost);
  if (cost == null) return null;
  return line.lineSubtotal - cost * line.quantity;
}

export function summarizeSaleLines(lines: readonly SaleLine[]): SaleLineSummary {
  let revenue = 0;
  let quantity = 0;
  let costedRevenue = 0;
  let costedLines = 0;
  let grossProfit = 0;
  for (const line of lines) {
    revenue += line.lineSubtotal;
    quantity += line.quantity;
    const profit = lineGrossProfit(line);
    if (profit == null) continue;
    costedLines += 1;
    costedRevenue += line.lineSubtotal;
    grossProfit += profit;
  }
  const round = (n: number) => Math.round(n * 100) / 100;
  return {
    revenue: round(revenue),
    quantity,
    orderLines: lines.length,
    costedRevenue: round(costedRevenue),
    costedLines,
    grossProfit: costedLines > 0 ? round(grossProfit) : null,
    margin: costedLines > 0 && costedRevenue > 0 ? grossProfit / costedRevenue : null,
  };
}

/** A variant's margin at its price, or null when its cost is unknown. */
export function variantMargin(price: number, costPrice: number | null): number | null {
  const cost = knownCost(costPrice);
  if (cost == null || !(price > 0)) return null;
  return (price - cost) / price;
}
