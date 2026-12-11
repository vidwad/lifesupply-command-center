/**
 * The pack flattened to one row per figure (RPT-01c): what the XLSX export
 * writes and the PDF prints. Pure. Values keep their unit so a renderer can
 * format money, counts and shares; the class and coverage travel with every
 * row so no figure is ever shown without its basis.
 */
import type { CommercialPack, Figure, SalesSection, StorePack } from "./contract";

export type FigureUnit = "money" | "count" | "share";

export type PackFigureRow = {
  store: string;
  section: string;
  figure: string;
  value: number | null;
  unit: FigureUnit;
  currency: string;
  basis: Figure["class"];
  coverage: number | null;
  note: string | null;
  priorMonth: number | null;
  sameMonthLastYear: number | null;
};

function row(
  store: string,
  currency: string,
  section: string,
  figure: string,
  f: Figure,
  unit: FigureUnit,
  compare?: { prior: number | null; lastYear: number | null },
): PackFigureRow {
  return {
    store,
    section,
    figure,
    value: f.value,
    unit,
    currency,
    basis: f.class,
    coverage: f.coverage ?? null,
    note: f.note ?? null,
    priorMonth: compare?.prior ?? null,
    sameMonthLastYear: compare?.lastYear ?? null,
  };
}

export function salesRows(
  store: string,
  currency: string,
  s: SalesSection,
  comparisons?: StorePack["comparisons"],
): PackFigureRow[] {
  const cmp = (k: keyof NonNullable<StorePack["comparisons"]["priorMonth"]>) => ({
    prior: (comparisons?.priorMonth?.[k] as Figure | undefined)?.value ?? null,
    lastYear: (comparisons?.sameMonthLastYear?.[k] as Figure | undefined)?.value ?? null,
  });
  const out: PackFigureRow[] = [
    row(store, currency, "Sales", "Sale orders", s.orders, "count", cmp("orders")),
    row(
      store,
      currency,
      "Sales",
      "Gross sales (inc tax, incl. shipping)",
      s.grossSales,
      "money",
      cmp("grossSales"),
    ),
    row(
      store,
      currency,
      "Sales",
      "Product sales (inc tax)",
      s.productSales,
      "money",
      cmp("productSales"),
    ),
    row(store, currency, "Sales", "Discounts", s.discounts, "money"),
    row(store, currency, "Sales", "Shipping charged", s.shipping, "money"),
    row(store, currency, "Sales", "Tax", s.tax, "money"),
    row(
      store,
      currency,
      "Sales",
      "Partial refunds on sale orders",
      s.partialRefunds,
      "money",
      cmp("partialRefunds"),
    ),
    row(store, currency, "Sales", "Net sales (inc tax)", s.netSales, "money", cmp("netSales")),
    row(
      store,
      currency,
      "Sales",
      "Average order value",
      s.averageOrderValue,
      "money",
      cmp("averageOrderValue"),
    ),
  ];
  for (const m of s.paymentMethods) {
    out.push({
      store,
      section: "Payment methods",
      figure: `${m.method}: orders`,
      value: m.orders,
      unit: "count",
      currency,
      basis: "measured",
      coverage: null,
      note: null,
      priorMonth: null,
      sameMonthLastYear: null,
    });
    out.push({
      store,
      section: "Payment methods",
      figure: `${m.method}: gross sales`,
      value: m.grossSales,
      unit: "money",
      currency,
      basis: "measured",
      coverage: null,
      note: null,
      priorMonth: null,
      sameMonthLastYear: null,
    });
  }
  return out;
}

export function storeRows(p: StorePack): PackFigureRow[] {
  const st = p.storeName;
  const c = p.period.currency;
  const r = (section: string, figure: string, f: Figure, unit: FigureUnit) =>
    row(st, c, section, figure, f, unit);
  const out: PackFigureRow[] = [
    ...salesRows(st, c, p.sales, p.comparisons),
    r("Excluded from sales", "Fully refunded orders", p.excluded.fullyRefunded.count, "count"),
    r("Excluded from sales", "Fully refunded value", p.excluded.fullyRefunded.value, "money"),
    r(
      "Excluded from sales",
      "Cancelled or declined orders",
      p.excluded.cancelledOrDeclined.count,
      "count",
    ),
    r(
      "Excluded from sales",
      "Cancelled or declined value",
      p.excluded.cancelledOrDeclined.value,
      "money",
    ),
    r("Excluded from sales", "Other non-sale orders", p.excluded.otherNonSale.count, "count"),
    r("Excluded from sales", "All orders in the month", p.excluded.allOrders, "count"),
    r("Lines", "Units", p.lines.units, "count"),
    r("Lines", "Line sales ex tax", p.lines.lineSalesExTax, "money"),
    r("Lines", "Line sales inc tax", p.lines.lineSalesIncTax, "money"),
    r("Lines", "Header minus lines (inc tax, orders with lines)", p.lines.headerLineGap, "money"),
    r("Customers", "Customers buying", p.customers.buying, "count"),
    r("Customers", "Sale orders without a customer", p.customers.noCustomer, "count"),
    r("Customers", "New customers", p.customers.newCustomers, "count"),
    r("Customers", "Returning customers", p.customers.returningCustomers, "count"),
    r("Customers", "Guest share of buyers", p.customers.guestShare, "share"),
    r("Customers", "Customer type split", p.customers.customerType, "count"),
    r("Margin and costs", "Gross margin", p.margin.grossMargin, "share"),
    r("Margin and costs", "Selected direct costs", p.margin.directCosts, "money"),
    r("Operations", "Orders with an open exception", p.operations.openExceptions, "count"),
    r("Operations", "Delayed orders", p.operations.delayedOrders, "count"),
    r("Operations", "Awaiting Payment (BigCommerce)", p.operations.awaitingPayment, "count"),
    r("Operations", "Disputed (BigCommerce)", p.operations.disputed, "count"),
    r("Operations", "Incomplete (BigCommerce)", p.operations.incomplete, "count"),
    r("Other sources", "Marketing (Mailchimp)", p.external.marketing, "count"),
    r("Other sources", "Website traffic and conversion (GA4)", p.external.traffic, "count"),
    r("Other sources", "Accounting (QuickBooks)", p.external.accounting, "money"),
  ];
  for (const t of p.products.top) {
    out.push({
      store: st,
      section: "Top products",
      figure: `${t.name}${t.sku ? ` (${t.sku})` : ""}: line sales ex tax`,
      value: t.lineSalesExTax,
      unit: "money",
      currency: c,
      basis: "measured",
      coverage: p.coverage.lineCoverage,
      note: `${t.units} units`,
      priorMonth: null,
      sameMonthLastYear: null,
    });
  }
  for (const m of p.products.categoryMix) {
    out.push({
      store: st,
      section: "Category mix",
      figure: m.category,
      value: m.share,
      unit: "share",
      currency: c,
      basis: "measured",
      coverage: p.products.categoryCoverage,
      note: `line sales ex tax ${m.lineSalesExTax}`,
      priorMonth: null,
      sameMonthLastYear: null,
    });
  }
  return out;
}

/**
 * RPT-01d: the reconciliation check as rows, section "Check against the
 * store". The value is BigCommerce's figure as the report read it; the note
 * carries the pack's figure, the difference and the report's time.
 */
export const RECONCILIATION_SECTION = "Check against the store";

/** What an empty cell says: a check that did not compare is not a source that is not connected. */
export function emptyValueText(r: Pick<PackFigureRow, "section" | "basis">): string {
  if (r.section === RECONCILIATION_SECTION) return "no comparison";
  return r.basis === "missing" ? "not connected" : "—";
}

export function reconciliationRows(p: StorePack): PackFigureRow[] {
  const check = p.reconciliation;
  if (!check) return [];
  const base = { store: p.storeName, section: RECONCILIATION_SECTION, currency: p.period.currency };
  const empty = { coverage: null, priorMonth: null, sameMonthLastYear: null };
  if (check.status === "none") {
    return [
      {
        ...base,
        ...empty,
        figure: "Reconciliation",
        value: null,
        unit: "count",
        basis: "missing",
        note: check.reason,
      },
    ];
  }
  const at = `${check.reconciledAt.slice(0, 16).replace("T", " ")} UTC`;
  return check.rows.map((r) => ({
    ...base,
    ...empty,
    figure: `${r.label} (BigCommerce)`,
    value: r.store,
    unit: r.kind,
    basis: "measured",
    note:
      `This pack ${r.pack}; difference ${r.delta ?? "n/a"}` +
      `${r.differs ? ", outside tolerance" : ", within tolerance"}; reconciliation of ${at}`,
  }));
}

export function packRows(pack: CommercialPack): PackFigureRow[] {
  const out: PackFigureRow[] = [];
  if (pack.stores.length > 1 && !("currency" in pack.consolidated)) {
    out.push(...salesRows("Consolidated", pack.stores[0]!.period.currency, pack.consolidated));
  }
  for (const s of pack.stores) out.push(...storeRows(s), ...reconciliationRows(s));
  return out;
}
