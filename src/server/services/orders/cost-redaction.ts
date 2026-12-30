/**
 * Order cost, margin and gross profit are pricing figures, shown only to
 * pricing.view (owner decision, 2026-12-29). The order pages hide them in
 * the markup; the assistant's order tools return data, so they pass it
 * through these first.
 *
 * It also drops each row's `metadata`: the order sync keeps the store's raw
 * payload there (`metadata.bcRaw`), and a line's raw payload carries its
 * cost (`cost_price_inc_tax`).
 *
 * Pure: no database, so it is tested directly.
 */

type OrderLineCost = {
  metadata?: unknown;
  unitCost?: unknown;
  estimatedGrossProfit?: unknown;
  estimatedGrossMargin?: unknown;
  supplierCost?: unknown;
  supplierProduct?: ({ cost?: unknown } & Record<string, unknown>) | null;
};

type OrderCost = {
  metadata?: unknown;
  estimatedGrossProfit?: unknown;
  estimatedGrossMargin?: unknown;
  items?: OrderLineCost[];
};

export const COST_HIDDEN_NOTE =
  "Cost, margin and gross profit need the pricing.view permission and are left out.";

/** One order (detail shape) without its cost, margin or gross profit. */
export function withoutOrderCost<T extends OrderCost>(order: T): T {
  return {
    ...order,
    ...("estimatedGrossProfit" in order ? { estimatedGrossProfit: null } : {}),
    ...("estimatedGrossMargin" in order ? { estimatedGrossMargin: null } : {}),
    ...("metadata" in order ? { metadata: null } : {}),
    ...(order.items
      ? {
          items: order.items.map((item) => {
            const next: Record<string, unknown> = {
              ...item,
              unitCost: null,
              estimatedGrossProfit: null,
              estimatedGrossMargin: null,
              supplierCost: null,
              metadata: null,
            };
            if (item.supplierProduct) {
              const { cost: _cost, ...rest } = item.supplierProduct;
              void _cost;
              next.supplierProduct = rest;
            }
            return next;
          }),
        }
      : {}),
  };
}

/** List rows (orders list shape) without their margin. */
export function withoutOrderListCost<T extends { estimatedGrossMargin?: unknown }>(
  orders: readonly T[],
): T[] {
  return orders.map((order) => ({ ...order, estimatedGrossMargin: null }));
}
