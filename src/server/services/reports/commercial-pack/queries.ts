/**
 * The pack's queries (RPT-01b). Each is one bounded statement per store and
 * month, in the style of the data-quality scorecard: rows narrowed in a
 * fenced subquery before grouping, `orderDate` bounded, sale rule applied
 * from the shared constants, seed rows excluded. They are run one after
 * another by the loader; nothing here runs concurrently or writes.
 */
import { Prisma } from "@prisma/client";

import {
  NON_SALE_ORDER_STATUSES,
  NON_SALE_PAYMENT_STATUSES,
} from "@/server/services/orders/sale-rule";
import { OPEN_EXCEPTION_STATUSES } from "@/server/services/orders/open-exceptions";

/** Enum values as a quoted SQL list. Our own constants, never user input. */
function literalList(values: readonly string[]): Prisma.Sql {
  return Prisma.raw(values.map((value) => `'${value}'`).join(", "));
}

const SALE = Prisma.sql`(o.status NOT IN (${literalList(NON_SALE_ORDER_STATUSES)}) AND o."paymentStatus" NOT IN (${literalList(NON_SALE_PAYMENT_STATUSES)}))`;

/** The orders of one store in one month, excluding seed rows. */
function orderScope(storeId: string, start: Date, end: Date): Prisma.Sql {
  // Retired orders (DAT-01q: the store no longer has them) are in no figure.
  return Prisma.sql`o."storeId" = ${storeId} AND o."orderDate" >= ${start} AND o."orderDate" < ${end} AND o."deletedAt" IS NULL AND COALESCE(o."sourceSystem", '') <> 'seed'`;
}

export type OrdersRow = {
  allOrders: number;
  saleOrders: number;
  grossSales: number;
  productSales: number;
  discounts: number;
  shipping: number;
  tax: number;
  partialRefunds: number;
  saleOrdersWithCustomer: number;
  saleOrdersWithLines: number;
  productSalesOrdersWithLines: number;
  subtotalFallbackOrders: number;
  currencies: string | null;
  fullyRefundedCount: number;
  fullyRefundedValue: number;
  cancelledOrDeclinedCount: number;
  cancelledOrDeclinedValue: number;
  awaitingPaymentCount: number;
  awaitingPaymentValue: number;
  disputedCount: number;
  disputedValue: number;
  incompleteCount: number;
  incompleteValue: number;
  openExceptions: number;
};

export function ordersSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      count(*)::int AS "allOrders",
      count(*) FILTER (WHERE x.is_sale)::int AS "saleOrders",
      COALESCE(sum(x.grand) FILTER (WHERE x.is_sale), 0)::float AS "grossSales",
      COALESCE(sum(x.sub) FILTER (WHERE x.is_sale), 0)::float AS "productSales",
      COALESCE(sum(x.discount) FILTER (WHERE x.is_sale), 0)::float AS discounts,
      COALESCE(sum(x.shipping) FILTER (WHERE x.is_sale), 0)::float AS shipping,
      COALESCE(sum(x.tax) FILTER (WHERE x.is_sale), 0)::float AS tax,
      COALESCE(sum(x.refunded) FILTER (WHERE x.is_sale), 0)::float AS "partialRefunds",
      count(*) FILTER (WHERE x.is_sale AND x.has_customer)::int AS "saleOrdersWithCustomer",
      count(*) FILTER (WHERE x.is_sale AND x.has_lines)::int AS "saleOrdersWithLines",
      COALESCE(sum(x.sub) FILTER (WHERE x.is_sale AND x.has_lines), 0)::float AS "productSalesOrdersWithLines",
      count(*) FILTER (WHERE x.is_sale AND x.sub_fallback)::int AS "subtotalFallbackOrders",
      string_agg(DISTINCT x.currency, ',') FILTER (WHERE x.is_sale) AS currencies,
      count(*) FILTER (WHERE x.payment = 'refunded')::int AS "fullyRefundedCount",
      COALESCE(sum(x.grand) FILTER (WHERE x.payment = 'refunded'), 0)::float AS "fullyRefundedValue",
      count(*) FILTER (WHERE x.payment <> 'refunded' AND (x.status = 'cancelled' OR x.payment = 'failed'))::int AS "cancelledOrDeclinedCount",
      COALESCE(sum(x.grand) FILTER (WHERE x.payment <> 'refunded' AND (x.status = 'cancelled' OR x.payment = 'failed')), 0)::float AS "cancelledOrDeclinedValue",
      count(*) FILTER (WHERE x.bc_status = '7')::int AS "awaitingPaymentCount",
      COALESCE(sum(x.grand) FILTER (WHERE x.bc_status = '7'), 0)::float AS "awaitingPaymentValue",
      count(*) FILTER (WHERE x.bc_status = '13')::int AS "disputedCount",
      COALESCE(sum(x.grand) FILTER (WHERE x.bc_status = '13'), 0)::float AS "disputedValue",
      count(*) FILTER (WHERE x.bc_status = '0')::int AS "incompleteCount",
      COALESCE(sum(x.grand) FILTER (WHERE x.bc_status = '0'), 0)::float AS "incompleteValue",
      count(*) FILTER (WHERE x.exception_open)::int AS "openExceptions"
    FROM (
      SELECT
        ${SALE} AS is_sale,
        o.status::text AS status,
        o."paymentStatus"::text AS payment,
        o."grandTotal" AS grand,
        o.subtotal AS sub,
        o."discountTotal" AS discount,
        o."shippingTotal" AS shipping,
        o."taxTotal" AS tax,
        o."refundedTotal" AS refunded,
        o.currency AS currency,
        (o."customerId" IS NOT NULL) AS has_customer,
        EXISTS (SELECT 1 FROM order_items i WHERE i."orderId" = o.id) AS has_lines,
        (o.metadata -> 'bcRaw' ->> 'subtotal_inc_tax') IS NULL AS sub_fallback,
        o.metadata -> 'bcRaw' ->> 'status_id' AS bc_status,
        (o."exceptionStatus" IN (${literalList(OPEN_EXCEPTION_STATUSES)})) AS exception_open
      FROM orders o
      WHERE ${orderScope(storeId, start, end)}
      OFFSET 0
    ) x
  `;
}

export type PaymentMethodRow = { method: string | null; orders: number; grossSales: number };

export function paymentMethodsSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT o."paymentMethod" AS method, count(*)::int AS orders, COALESCE(sum(o."grandTotal"), 0)::float AS "grossSales"
    FROM orders o
    WHERE ${orderScope(storeId, start, end)} AND ${SALE}
    GROUP BY 1
    ORDER BY 3 DESC
  `;
}

export type LinesRow = {
  lines: number;
  units: number;
  lineSalesExTax: number;
  lineSalesIncTax: number;
  linesWithProduct: number;
  linesWithCost: number;
};

export function linesSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      count(*)::int AS lines,
      COALESCE(sum(i.quantity), 0)::int AS units,
      COALESCE(sum(i."lineSubtotal"), 0)::float AS "lineSalesExTax",
      COALESCE(sum(i."lineTotal"), 0)::float AS "lineSalesIncTax",
      count(i."productId")::int AS "linesWithProduct",
      count(*) FILTER (WHERE i."unitCost" > 0)::int AS "linesWithCost"
    FROM order_items i
    JOIN orders o ON o.id = i."orderId"
    WHERE ${orderScope(storeId, start, end)} AND ${SALE}
  `;
}

export type TopProductRow = {
  productId: string;
  name: string;
  sku: string | null;
  lineSalesExTax: number;
  units: number;
};

export function topProductsSql(storeId: string, start: Date, end: Date, limit = 20): Prisma.Sql {
  return Prisma.sql`
    SELECT p.id AS "productId", p.name AS name, p.sku AS sku,
      COALESCE(sum(i."lineSubtotal"), 0)::float AS "lineSalesExTax",
      COALESCE(sum(i.quantity), 0)::int AS units
    FROM order_items i
    JOIN orders o ON o.id = i."orderId"
    JOIN products p ON p.id = i."productId"
    WHERE ${orderScope(storeId, start, end)} AND ${SALE}
    GROUP BY p.id, p.name, p.sku
    ORDER BY 4 DESC
    LIMIT ${limit}
  `;
}

export type CategoryMixRow = { category: string | null; lineSalesExTax: number };

/** Each line's product walked to its top-level category; null when it cannot be walked. */
export function categoryMixSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    WITH RECURSIVE walk AS (
      SELECT c.id AS leaf, c.id AS node, c."parentCategoryId" AS parent, c.name AS name, 1 AS depth
      FROM categories c
      UNION ALL
      SELECT w.leaf, c.id, c."parentCategoryId", c.name, w.depth + 1
      FROM walk w JOIN categories c ON c.id = w.parent
      WHERE w.depth < 10
    ),
    top AS (
      SELECT leaf, name FROM walk WHERE parent IS NULL
    )
    SELECT t.name AS category, COALESCE(sum(i."lineSubtotal"), 0)::float AS "lineSalesExTax"
    FROM order_items i
    JOIN orders o ON o.id = i."orderId"
    LEFT JOIN products p ON p.id = i."productId"
    LEFT JOIN top t ON t.leaf = p."categoryId"
    WHERE ${orderScope(storeId, start, end)} AND ${SALE}
    GROUP BY 1
    ORDER BY 2 DESC
  `;
}

export type CustomersRow = {
  buying: number;
  guests: number;
  newCustomers: number;
  returningCustomers: number;
  /** Linked buyers whose firstOrderAt is null (not yet recomputed); in neither new nor returning. */
  unknownFirstOrder: number;
};

export function customersSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT
      count(*)::int AS buying,
      count(*) FILTER (WHERE c."sourceSystem" = 'bigcommerce_guest')::int AS guests,
      count(*) FILTER (WHERE c."firstOrderAt" >= ${start} AND c."firstOrderAt" < ${end})::int AS "newCustomers",
      count(*) FILTER (WHERE c."firstOrderAt" < ${start})::int AS "returningCustomers",
      count(*) FILTER (WHERE c."firstOrderAt" IS NULL)::int AS "unknownFirstOrder"
    FROM (
      SELECT DISTINCT o."customerId" AS id
      FROM orders o
      WHERE ${orderScope(storeId, start, end)} AND ${SALE} AND o."customerId" IS NOT NULL
    ) b
    JOIN customers c ON c.id = b.id
    WHERE COALESCE(c."sourceSystem", '') <> 'seed' AND c."deletedAt" IS NULL
  `;
}

export type OpenOrderRow = {
  id: string;
  status: string;
  orderDate: Date;
  shipmentDates: (Date | null)[];
};

/**
 * Orders in the period the delay rules can still flag, with their shipment
 * dates: shipped orders stay in, since a shipped-but-undelivered order is
 * one of the rules' kinds. Month-bounded, so no row limit.
 */
export function openOrdersSql(storeId: string, start: Date, end: Date): Prisma.Sql {
  return Prisma.sql`
    SELECT o.id, o.status::text AS status, o."orderDate" AS "orderDate",
      COALESCE(array_agg(s."shippedAt") FILTER (WHERE s.id IS NOT NULL), '{}') AS "shipmentDates"
    FROM orders o
    LEFT JOIN order_shipments s ON s."orderId" = o.id
    WHERE ${orderScope(storeId, start, end)} AND ${SALE}
      AND o.status NOT IN ('completed', 'delivered')
    GROUP BY o.id
  `;
}
