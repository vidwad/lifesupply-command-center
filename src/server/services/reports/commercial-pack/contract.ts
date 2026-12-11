/**
 * The monthly commercial pack's contract (RPT-01a, December 10, 2026;
 * docs/90-day-program/work-packages/RPT-01.md §1). Server-only types: the
 * pack carries store names, product names and SKUs, counts and sums, and
 * never a customer identifier.
 *
 * Every figure carries its classification, from the gap register's
 * vocabulary, and the renderer prints it beside the value:
 *   measured  read from a source record under a stated rule
 *   derived   exact arithmetic on measured inputs
 *   estimated a method with a stated bias
 *   inferred  consistent with evidence but not read
 *   missing   no source (rendered "not connected", never 0)
 */

export type Classification = "measured" | "derived" | "estimated" | "inferred" | "missing";

export type Figure = {
  value: number | null;
  class: Classification;
  /** 0..1 share of the population the figure could be read for, where it applies. */
  coverage?: number | null;
  note?: string;
};

export type PackTimezone = "UTC" | "America/Toronto";

export type PackPeriod = {
  /** `YYYY-MM`. */
  month: string;
  label: string;
  timezone: PackTimezone;
  /** Inclusive start and exclusive end, as UTC instants. */
  rangeStart: string;
  rangeEnd: string;
  /** The single currency of every sale order in the month, or "mixed". */
  currency: string;
};

export type PaymentMethodRow = { method: string; orders: number; grossSales: number };

export type SalesSection = {
  orders: Figure;
  /** `grandTotal` (`total_inc_tax`): includes shipping and tax. */
  grossSales: Figure;
  /** `subtotal` (`subtotal_inc_tax`, falling back to `subtotal_ex_tax` when absent). */
  productSales: Figure;
  discounts: Figure;
  shipping: Figure;
  tax: Figure;
  /** `refundedTotal` over sale orders: partial refunds only. */
  partialRefunds: Figure;
  /** grossSales − partialRefunds. */
  netSales: Figure;
  averageOrderValue: Figure;
  paymentMethods: PaymentMethodRow[];
};

export type ExcludedSection = {
  fullyRefunded: { count: Figure; value: Figure };
  cancelledOrDeclined: { count: Figure; value: Figure };
  /** Non-sale orders in neither row above (e.g. BigCommerce "Refunded" with a partial amount), so every order lands somewhere. */
  otherNonSale: { count: Figure };
  /** Every order in the month, whatever its status: the reconciliation identity. */
  allOrders: Figure;
};

export type LinesSection = {
  units: Figure;
  lineSalesExTax: Figure;
  lineSalesIncTax: Figure;
  /** Header subtotal of orders with lines minus their inc-tax line total. */
  headerLineGap: Figure;
};

export type CustomersSection = {
  buying: Figure;
  noCustomer: Figure;
  newCustomers: Figure;
  returningCustomers: Figure;
  guestShare: Figure;
  customerType: Figure;
};

export type TopProductRow = {
  productId: string;
  name: string;
  sku: string | null;
  lineSalesExTax: number;
  units: number;
};

export type CategoryMixRow = { category: string; lineSalesExTax: number; share: number };

export type ProductsSection = {
  top: TopProductRow[];
  categoryMix: CategoryMixRow[];
  /** Share of line sales ex tax that could be walked to a top-level category. */
  categoryCoverage: number | null;
};

export type MarginSection = { grossMargin: Figure; directCosts: Figure };

export type OperationsSection = {
  /** Operational states are read as at this instant, never "at period end". */
  asAt: string;
  openExceptions: Figure;
  delayedOrders: Figure;
  awaitingPayment: Figure;
  disputed: Figure;
  incomplete: Figure;
};

export type ExternalSection = { marketing: Figure; traffic: Figure; accounting: Figure };

export type CoverageSection = {
  lineCoverage: number | null;
  customerLinkRate: number | null;
  costKnownRate: number | null;
  lastSuccessfulRunByType: Record<string, string>;
  ordersWithoutCustomer: number;
  /** Sale orders whose header subtotal used the ex-tax fallback. */
  subtotalFallbackOrders: number;
};

/** The sales section of a comparison month, or null when the month has no orders. */
export type ComparisonSales = Pick<
  SalesSection,
  "orders" | "grossSales" | "productSales" | "partialRefunds" | "netSales" | "averageOrderValue"
> & { period: PackPeriod };

/** One pack figure held against BigCommerce's figure in a reconciliation report (RPT-01d). */
export type ReconciliationCheckRow = {
  key: "allOrders" | "saleOrders" | "grossSales";
  label: string;
  kind: "count" | "money";
  pack: number;
  /** BigCommerce's figure as the report read it; null when the report has none. */
  store: number | null;
  /** pack − store; null when the store figure is missing. */
  delta: number | null;
  /** Outside the reconciliation's tolerance (the same rule as "material"). */
  differs: boolean;
};

/** The pack against the latest reconciliation report for the same store and month. */
export type ReconciliationCheck =
  | { status: "none"; reason: string }
  | {
      status: "matches" | "differs";
      reportId: string;
      /** When the report read the store; a later change in the store shows as a difference. */
      reconciledAt: string;
      /** When the pack's figures were computed (the pack is cached up to 30 minutes). */
      packComputedAt: string;
      rows: ReconciliationCheckRow[];
    };

export type StorePack = {
  storeId: string;
  storeName: string;
  period: PackPeriod;
  sales: SalesSection;
  excluded: ExcludedSection;
  lines: LinesSection;
  customers: CustomersSection;
  products: ProductsSection;
  margin: MarginSection;
  operations: OperationsSection;
  external: ExternalSection;
  coverage: CoverageSection;
  comparisons: { priorMonth: ComparisonSales | null; sameMonthLastYear: ComparisonSales | null };
  /** Absent on packs stored before RPT-01d (December 11, 2026). */
  reconciliation?: ReconciliationCheck;
};

export type PackDecision = { id: string; question: string; status: string };

export type CommercialPack = {
  generatedAt: string;
  period: PackPeriod;
  stores: StorePack[];
  /** Summed across stores only when every store shares one currency. */
  consolidated: SalesSection | { currency: "mixed" };
  decisions: PackDecision[];
};

/** The open decisions that affect the pack's figures, printed on every page. */
export const PACK_DECISIONS: PackDecision[] = [
  {
    id: "DAT-POL-2",
    question:
      "Awaiting Payment, Disputed and Incomplete orders: excluded or reported as their own rows",
    status: "open; shown as their own rows, counted as the sale rule says",
  },
  {
    id: "DAT-POL-3",
    question: "Seed orders and customers in production",
    status: "open; excluded from every figure here",
  },
  {
    id: "DAT-POL-5",
    question: "Reporting timezone and currency statement",
    status: "open; months are UTC",
  },
  { id: "DAT-POL-6", question: "Cost source for margin", status: "open; margin is missing" },
  {
    id: "DAT-POL-8",
    question: "Orders from channels other than the storefront",
    status: "open; every order counts whatever its channel",
  },
  {
    id: "RPT-DEC-1",
    question: "Net sales definition (PR #58)",
    status: "open; here net sales is gross sales minus partial refunds on sale orders",
  },
];

/** The figure helpers the assembly uses; pure. */
export const figure = {
  measured(value: number | null, coverage?: number | null, note?: string): Figure {
    return {
      value,
      class: "measured",
      ...(coverage !== undefined ? { coverage } : {}),
      ...(note ? { note } : {}),
    };
  },
  derived(value: number | null, note?: string): Figure {
    return { value, class: "derived", ...(note ? { note } : {}) };
  },
  estimated(value: number | null, coverage: number | null, note: string): Figure {
    return { value, class: "estimated", coverage, note };
  },
  missing(note: string): Figure {
    return { value: null, class: "missing", note };
  },
};
