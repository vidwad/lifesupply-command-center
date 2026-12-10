# Data and KPI gap register — STA-00 (December 9, 2026)

**Source:** lifesupply-data specialist read-only research (production Postgres, read-only SQL, aggregate figures only, December 9, 2026) and the lead's baseline in STA-00_CURRENT_STATE.md. **Scope:** what management can measure today per store and period, how each figure is classified, and the defects and decisions that stand between the current state and a trustworthy monthly commercial pack. Dollar detail is kept out of this public repository; counts and ratios are enough to act on.

## 1. Measurement classification

Vocabulary: **Measured** (read from a source system record), **Estimated** (derived with a stated method), **Inferred** (consistent with evidence but not read directly), **Missing** (no source connected or no data). Months are UTC buckets until DAT-POL-5 is decided.

| KPI | Class | Source and method | Coverage found | Gap | Package |
| --- | --- | --- | --- | --- | --- |
| Order count, status mix, cancelled count | Measured | `Order` via `sale-rule.ts` | 100% of synced orders; last LifeSupply.ca order 2026-11-17, last Wellmart 2026-11-16 | 22 days stale; no scheduled sync | DAT-01a/c |
| Gross sales (inc. tax), subtotal, discount, shipping, tax | Measured | `Order` header fields; `subtotal` is **tax-inclusive** (`subtotal_inc_tax ?? subtotal_ex_tax`) | 100% | Sales Intelligence labels `productRevenue` "ex tax" but it is inc. tax | DAT-01f |
| Refunds (header) | Measured | `Order.refundedTotal` from BigCommerce `refunded_amount` | 100% | No line-level refund figure aggregated | RPT-01 |
| Line revenue ex tax, units | Measured | `OrderItem.lineSubtotal` (`total_ex_tax`); `lineTotal` is `total_inc_tax` (corrected December 10, 2026) | LifeSupply.ca: 100% of Sep–Nov sale orders carry lines; sum of lines equals header subtotal to the cent. Wellmart: 2 of 8 November sale orders carry lines | Wellmart line gap; docs/36's 2.5% coverage figure is historical (fixed by the Nov 17–18 full order sync) | DAT-01b |
| Product and variant attribution | Measured | `OrderItem.productId / variantId` | 97.7–98.3% of LifeSupply.ca lines link to a product and variant | Unlinked remainder are discontinued or custom SKUs | DAT-01b |
| Cost and gross margin | **Missing** | `OrderItem.unitCost`; `SupplierProduct` | 1 of 1,895 lines in the window has a cost > 0; 0 lines have `supplierId`; `unitCost` is **0, not null**, because the item mapper seeds from BigCommerce `cost_price_inc_tax` | No cost source. Any consumer that tests `IS NOT NULL` is wrong; test `> 0` | PRC-01, DAT-POL-6 |
| Customer identity on sales | Measured, with gap | `Order.customerId` | LifeSupply.ca since Sep 1: **55.8% of sale orders (49% of value) are unlinked** because the registered account is not in `customers` (713 distinct accounts); Wellmart 16 of 17 unlinked | Root cause is the shared sync watermark (§2.1) | DAT-01a |
| Customer type, consent | Missing | `Customer.customerType`, consent fields | Every customer is `customerType = unknown` (hard-coded in the mapper); consent unknown for all 74,597 | `customer_group_id` is received but unused | DAT-01, MKT-01 |
| Repeat rate, new vs returning | Inferred | Order pairs per linked customer | Computable only for linked customers (about half of recent sales) | Depends on DAT-01a | MKT-01 |
| QuickBooks revenue, COGS, expenses | Missing | Not connected (`not_configured`) | `FinancialSummary` has 16 rows, **all seed**, Feb–May 2026 | Executive Dashboard revenue KPI reads seed data in production | RPT-01, DAT-POL-3 |
| GA4 traffic, funnel, sources | Missing | Both GA4 connections `not_configured` | `WebsiteMetric` has 60 rows labelled `ga4`, **all seed** (2026-04-11 to 05-10) | Analytics page shows seed data in production | ANL-01, DAT-POL-7 |
| Mailchimp audience and campaign metrics | Missing | `not_configured` | None | | MKT-01 |
| Balkowitsch (U.S.) everything | Missing | BigCommerce connection `configured` but `storeId` null, never synced, no `Store` row | None | The dispatcher skips unmapped connections with a reason, so nothing runs for it; safe by construction | DAT-POL-7 |
| Reconciliation to BigCommerce | Missing | `reconciliation_reports` has 0 rows; runner and evaluator exist | Never run | UI run button has no date-range input (Inngest accepts one) | DAT-01e |
| Management reports generated | Missing | `reports` table has 0 rows | Pipeline exists (PDF, approvals) but depends on `FinancialSummary` and uses a third sale rule | | RPT-01 |

## 2. Defects found (repo evidence, verified live where stated)

1. **Shared sync watermark.** `sync-orders.ts`, `sync-customers.ts` and `sync-products.ts` all read and write the single `IntegrationConnection.lastSuccessfulSyncAt`. Product incrementals ran about daily (81 runs per store since October 1), so a customers or orders incremental only looked back a few hours. Customers incremental since October 1: 4 runs, 11 records processed in total. This explains the 713 unlinked accounts. Secondary: the watermark is set to the run's end time, not its start, so rows modified during a run can be skipped. **Fixed in PR #291 (DAT-01a)** for future runs. The fix does not recover what was missed: the November 17 customers incremental counted as a success with an hours-wide window, so the next incremental starts there. Recovery is a customers **full** sync, then relinking of the orders that were stored without a customer (DAT-01a2).
2. **Three sale rules.** `sale-rule.ts` is canonical. The dashboard leaderboards (`dashboard/index.ts`) still use `status != cancelled`; the Monthly Management Report (`reports/index.ts`) does the same. Live: for lines since September 10, the dashboard rule counts 39% more line revenue than the sale rule, from 324 declined-checkout lines and 53 refunded-order lines. The low-margin leaderboard divides a missing cost by revenue, so every one of 1,240 products shows 0% margin and qualifies as "low margin".
3. **Order statuses inside "sales" that need a policy** (LifeSupply.ca since June 1): Incomplete with payment `pending`, 9 orders (none after September 29); Disputed with payment `paid`, 78 orders, counted as sales because the payment-string override beats the status mapping (docs/42 §3 says Disputed is not a sale); Awaiting Payment, 16 orders between October 22 and November 16, about a tenth of a month's value, counted as sales in flight.
4. **Seed data live in production.** 10 seed customers (docs/42 said 8) with 12 linked orders; 16 seed `FinancialSummary` rows feeding the dashboard revenue KPI; 60 seed `WebsiteMetric` rows feeding the Analytics page. None carry a visible label.
5. **Tax-inclusive subtotal mislabelled.** `getSalesOverview.productRevenue` is documented as excluding tax and compared against `lineRevenue` (ex tax); the comparison is not like for like. **Fixed in PR #296 (DAT-01f):** `productRevenueIncTax`, `lineRevenueIncTax` and `headerLineGapIncTax` over orders with lines.
6. **Cost sentinel.** `order-item-mapper.ts` writes `unitCost = 0` when BigCommerce sends a zero cost price; only a `> 0` guard is correct.
7. **No scheduled BigCommerce sync.** Every `bc/sync.*` Inngest function is event-triggered only; the only crons are the delay sweep and audit retention.
8. **Orders do not record their channel.** `order-mapper.ts` stores no `channel_id`, so an order placed on a future Catalyst prelaunch channel would enter sales undistinguished from channel 1. Channel capture and a sale-rule policy for test channels must land before any test order (COM-03). Release reviewer finding, December 9, 2026. **Capture built in PR #297 (DAT-01g):** `Order.channelId`, written by the sync and by `pnpm orders:backfill-channel` from the stored payload; production read December 10: every order on both stores is channel 1. The policy is DAT-POL-8.
10. **The products list's sales figures use half the sale rule.** `src/server/services/products/performance.ts` (`loadProductSalesSeries`, warmed at process start and read by the products list and its segments) filters only `status NOT IN (cancelled, refunded)`: declined and refunded payments and seed orders are counted, so the products list disagrees with the commercial pack, the scorecard and the candidate queue, which apply the shared rule. Found by the catalog specialist and confirmed by the release reviewer on December 10, 2026 (PR #303). Data lane; fix with DAT-01d under DAT-POL-1, since it is the same rule question as the leaderboards.
11. **Three new per-store, per-period queries scan by `orderDate` then filter by store.** No `(storeId, orderDate)` index exists; the cohort, candidate-queue and pack queries cost 3.6–4.0 s cold on production and the pack's month pass 81 ms. An index migration (class B, lead) is the next data increment (docs/44 §6).
9. **Seed website metrics are indistinguishable by source.** `WebsiteMetric.sourceSystem` defaults to `ga4`, so the 60 seed rows must be identified by date range or import id, not by source. Release reviewer finding.
12. **Two stores shared rows (store-unscoped source keys).** Customers, categories, products and orders were keyed by `(sourceSystem, sourceId)` and their variants, items and shipments the same way, but BigCommerce ids are unique only within a store, and LifeSupply.ca and WellmartMedical.com reuse them. Each store's sync updated the other's rows; the update carries the record's content but not `storeId`, so a row kept one store's label and the other store's content. Measured on production, December 10, 2026:
    - **Customers:** WellmartMedical.com's 1,118 registered customer rows hold ids 1–1,118, and 1,112 of them were last written by the LifeSupply.ca sync, so they show LifeSupply.ca people under the Wellmart label. Wellmart's customers 1,119–1,411 (293) and about 1,114 LifeSupply.ca customers have no row of their own. None of the affected rows has a consent status.
    - **Orders:** 775 Wellmart-labelled orders are dated 2012–2015, older than the store; they are LifeSupply.ca orders. The September and October 2026 reconciliations show Wellmart at 8 and 11 orders against 42 and 42 in BigCommerce.
    - **Products and Product Studio:** about 1,260 Wellmart products have no row of their own. Six LifeSupply.ca listings (BigCommerce ids 39656, 42414, 42920, 42933, 42953, 43020) received a description and two to four images researched for the Wellmart product with the same id, between October 29 and November 4, 2026. The publish log keeps each listing's before-snapshot. Restoring them is an external write and the owner's decision.

    **Fixed in DAT-01j:**
    - Keys are scoped by `storeId`, or by the parent row for children.
    - Every upsert uses them.
    - The Product Studio publish refuses a listing whose live name does not match the name the project recorded. On production history this test passes all 807 legitimate publishes and refuses exactly the six.

    **Repair:** after the deploy, run a full sync per store for products, customers and orders, in that order (docs/OPS_RUNBOOK.md, "Store-scoped keys").

## 3. Owner decisions (DAT-POL), each with the lead's recommendation

| ID | Question | Recommendation | Blocks |
| --- | --- | --- | --- |
| DAT-POL-1 (docs/42 D-1) | Dashboard leaderboards: sale rule or `status != cancelled`? Margin display with no cost? | Move both leaderboards to `SALE_ORDER_WHERE`; show "cost unknown" instead of 0% until costed revenue exists | DAT-01d |
| DAT-POL-2 (docs/42 D-2, extended) | Treatment of Incomplete/pending, Awaiting Payment and Disputed/paid orders | Map `status_id 0` to an excluded status; report Awaiting Payment as an "in flight" row and Disputed as its own row in the pack rather than silently inside sales | DAT-01d, RPT-01 |
| DAT-POL-3 (docs/42 D-3, extended) | Seed customers, seed financial summaries, seed website metrics in production | Filter `sourceSystem = 'seed'` out of lists and KPIs now (read-side); delete only through an owner-approved one-off job later; label the dashboard KPI and Analytics page as seed until live sources exist | DAT-01b, RPT-01 |
| DAT-POL-4 | Authorise the watermark fix (PR #291) to merge; then a customers **full** sync at a quiet hour to recover the missed accounts (an incremental cannot, see §2.1); then relinking of stored orders; then nightly incremental syncs | Merge the fix (no external writes); owner triggers Customers → Full from the Admin page; lead ships the relink increment; add Inngest cron triggers after the first clean run, staggered away from the 03:15 UTC audit cron | DAT-01a, DAT-01a2, DAT-01c |
| DAT-POL-5 | Reporting timezone (UTC vs America/Toronto) and currency statement for the pack | America/Toronto store-local months, CAD, stated on every page of the pack | RPT-01a |
| DAT-POL-6 | Cost source for margin: supplier price lists, QuickBooks COGS, or a controlled CSV upload | Decide before PRC-01; no backfill can create costs that were never captured | PRC-01 |
| DAT-POL-7 | GA4 service-account credentials and property ids; whether Balkowitsch gets a `Store` row now | Provide GA4 read-only credentials for ANL-01; create the Balkowitsch `Store` row only when its sync is in scope | ANL-01 |
| DAT-POL-8 (docs/42 D-4) | Orders from channels other than the storefront: how the sale rule and every order-derived figure treat an order placed on a Catalyst prelaunch (test) channel | Each store names its live channels (an allow-list; channel 1 today); orders from any other channel are excluded from every order-derived figure and shown on the data-quality scorecard as their own row, so a test order is visible but never a sale. Decide before the first COM-03 test order; the column exists (DAT-01g) and no rule reads it yet | COM-03, DAT-01d, RPT-01 |

## 4. Reuse, not rebuild

`sale-rule.ts` (`countsAsSale`, `SALE_ORDER_WHERE`); `getSalesOverview` / `getSalesDataReadiness` (`lineItemCoverage`, `costCoverage`, `positiveOrNull`); the reconciliation runner, evaluator, `ReconciliationReport` table and Admin → Reconciliation page (`ADMIN_MANAGE_INTEGRATIONS`); the report pipeline (`Report` row, react-pdf route, approval workflow, `REPORTS_*` permissions); `exports/csv.ts` and `exports/xlsx.ts`; `ttl-cache.ts` with warm-up in `instrumentation.ts`; `pnpm sales:backfill:plan` and `pnpm customers:recompute`.

## 5. Performance rules for any new report query (docs/44)

Bound every query by `orderDate`; run heavy aggregates one after another; share store-month results through `ttl-cache` for at least 30 minutes and expire them when a sync completes; never scan `order_items` unbounded; prove the plan with `EXPLAIN (ANALYZE, BUFFERS)` on production before shipping; keep PDFs image-free.

## 6. Privacy note

The research output contained no customer personal data. Figures above are aggregates. Marketing cohorts (MKT-01) must not infer health conditions from purchases (docs/45 DP-7), and consent remains unknown for every customer until a consent source exists.
