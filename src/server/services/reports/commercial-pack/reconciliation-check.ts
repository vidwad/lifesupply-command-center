/**
 * The pack's reconciliation check (RPT-01d, December 11, 2026). Pure.
 *
 * Holds three of a store-month's pack figures against BigCommerce's own
 * figures for the same store and month, as the latest Admin → Reconciliation
 * report read them from the store:
 *   - every order in the month   ↔ `orders.range.count`
 *   - sale orders                ↔ `orders.range.sales.count`
 *   - gross sales of sale orders ↔ `orders.range.sales.revenue`
 * under the reconciliation's own tolerances (`evaluateMetric`), so "differs"
 * here means what "material" means on the reconciliation page.
 *
 * The reconciliation runs on UTC calendar months, so a pack in another
 * timezone is never compared. A pack read after the report can differ
 * because the store changed in between (a refund, a cancellation); the
 * report's time is printed beside the result for that reason.
 */
import { evaluateMetric } from "@/server/integrations/bigcommerce/sync/reconciliation-evaluator";

import type {
  PackPeriod,
  ReconciliationCheck,
  ReconciliationCheckRow,
  StorePack,
} from "./contract";

const cents = (n: number): number => Math.round(n * 100) / 100;

/** The stored report, as `reconciliation_reports` holds it. */
export type StoredReconciliationReport = {
  id: string;
  createdAt: Date;
  rangeStart: Date;
  rangeEnd: Date;
  metrics: unknown;
};

const COMPARED: {
  metric: string;
  key: ReconciliationCheckRow["key"];
  label: string;
  kind: "count" | "money";
  pick: (p: Pick<StorePack, "sales" | "excluded">) => number | null;
}[] = [
  {
    metric: "orders.range.count",
    key: "allOrders",
    label: "All orders in the month",
    kind: "count",
    pick: (p) => p.excluded.allOrders.value,
  },
  {
    metric: "orders.range.sales.count",
    key: "saleOrders",
    label: "Sale orders",
    kind: "count",
    pick: (p) => p.sales.orders.value,
  },
  {
    metric: "orders.range.sales.revenue",
    key: "grossSales",
    label: "Gross sales",
    kind: "money",
    pick: (p) => p.sales.grossSales.value,
  },
];

/**
 * Whether a stored report covers exactly the pack's month: the same start,
 * and an end within a second before the pack's exclusive end (the
 * reconciliation stores the month's last millisecond).
 */
export function reportCoversPeriod(
  report: Pick<StoredReconciliationReport, "rangeStart" | "rangeEnd">,
  period: Pick<PackPeriod, "rangeStart" | "rangeEnd">,
): boolean {
  const start = Date.parse(period.rangeStart);
  const end = Date.parse(period.rangeEnd);
  const gap = end - report.rangeEnd.getTime();
  return report.rangeStart.getTime() === start && gap > 0 && gap <= 1000;
}

/** The report's BigCommerce value for one metric, or null when absent or unreadable. */
export function storeValue(metrics: unknown, metric: string): number | null {
  if (!Array.isArray(metrics)) return null;
  for (const m of metrics) {
    if (m && typeof m === "object" && (m as { metric?: unknown }).metric === metric) {
      const v = (m as { bcValue?: unknown }).bcValue;
      return typeof v === "number" && Number.isFinite(v) ? v : null;
    }
  }
  return null;
}

export function reconciliationCheck(
  pack: Pick<StorePack, "period" | "sales" | "excluded" | "operations">,
  report: StoredReconciliationReport | null,
): ReconciliationCheck {
  if (pack.period.timezone !== "UTC") {
    return {
      status: "none",
      reason: `The reconciliation compares UTC months; this pack uses ${pack.period.timezone}.`,
    };
  }
  if (!report || !reportCoversPeriod(report, pack.period)) {
    return {
      status: "none",
      reason:
        "No reconciliation has been run for this store and month. An integrations administrator runs one from Admin → Reconciliation.",
    };
  }
  const rows: ReconciliationCheckRow[] = COMPARED.map((c) => {
    const raw = c.pick(pack) ?? 0;
    const packValue = c.kind === "money" ? cents(raw) : raw;
    const store = storeValue(report.metrics, c.metric);
    const evaluated = evaluateMetric({
      metric: c.metric,
      label: c.label,
      kind: c.kind,
      ccValue: packValue,
      bcValue: store,
    });
    return {
      key: c.key,
      label: c.label,
      kind: c.kind,
      pack: packValue,
      store,
      delta:
        evaluated.delta == null
          ? null
          : c.kind === "money"
            ? cents(evaluated.delta)
            : evaluated.delta,
      differs: evaluated.material,
    };
  });
  if (rows.every((r) => r.store == null)) {
    return {
      status: "none",
      reason:
        "The reconciliation for this month could not read the store's month totals; run it again.",
    };
  }
  return {
    status: rows.some((r) => r.differs) ? "differs" : "matches",
    reportId: report.id,
    reconciledAt: report.createdAt.toISOString(),
    packComputedAt: pack.operations.asAt,
    rows,
  };
}
