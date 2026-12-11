# RPT-01 — Commercial reporting and the monthly management pack

**RPT-01a is the data contract.** This brief fixes what the pack measures, from which record, under which rule, with what label, before any page or PDF is built (docs/45 §5.6: "define data contracts before UI"). Drafted December 10, 2026 by the lead from the gap register, the deployed DAT-01 increments and the existing report pipeline; revised the same day after the data specialist's read-only review (two blockers and five should-fix items, all applied below). Nothing in it is implemented.

## Identification and business case

- **Task ID / wave / priority:** RPT-01 / waves 2–4 / P0. Increments: RPT-01a contract (this brief), RPT-01b read-only pack preview, RPT-01c export with analyst notes, RPT-01d reconciliation sample.
- **Business problem and customer/management value:** Management has no monthly commercial pack it can trust. The existing Monthly Management Report reads `FinancialSummary`, which holds 16 seed rows and no QuickBooks data, and counts orders by a third sale rule (`status != cancelled`); `reports` has 0 rows in production. The dashboard's revenue KPI reads the same seed rows. A pack built on the order data the program has now verified (DAT-01a/a2/b/e/f/g) gives one set of monthly commercial figures per store with their source, rule, coverage and currency printed beside them.
- **Success metric and baseline (source/date/confidence):** (1) One closed month per store produced from the contract with every figure labelled Measured / Estimated / Missing; baseline none. (2) The pack's sale count and sale revenue for that month match the Admin → Reconciliation report for the same month within the evaluator's tolerance; baseline no reconciliation has run (DAT-01e deployed December 10, owner runs it). (3) No figure in the pack comes from a seed row; baseline the current Monthly Management Report does.
- **Task status:** IN DEVELOPMENT. RPT-01a contract drafted and revised. RPT-01b DEPLOYED: PR #299 squash-merged `6cb7c7c` on December 10, 2026 (health confirmation in STATUS.md); renders UTC months provisionally under the lead's decision below. RPT-01c DEPLOYED: PR #302 squash-merged `86464d8` on December 10, 2026, live on Render web at 03:57 UTC, health ok; the lead applied RPT-DEC-2 provisionally (a plain month period on the report row). RPT-01d DEPLOYED: PR #327 squash-merged `4177521`, live 02:06 UTC December 11. LifeSupply.ca October, the one month that differed, matches BigCommerce on every month-level figure in the reconciliation re-run after the first nightly orders run (`cmxiqots005sjlv0zjyqf2903`, 08:44 UTC; docs/42 §8); the pack's check reads that report, and the pack page has not been re-read since.
- **Owner / implementation agent / reviewer:** Lead (contract) / lifesupply-data (RPT-01b–d) / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `e3a453e` (DAT-01f); DAT-01g on PR #297 (channel column; owner's merge). Increments branch as `claude/90d-rpt-01-<slug>`.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/services/orders/sale-rule.ts` (`SALE_ORDER_WHERE`, `countsAsSale`); `src/server/services/sales-intelligence/index.ts` (`getSalesOverview`, `getProductSalesStats`, `getSalesDataReadiness`, `positiveOrNull`); `src/server/services/data-quality/scorecard.ts` (store-month coverage, freshness, backlog); `src/server/services/customers/lifetime-metrics.ts`; `src/lib/month-range.ts` (UTC calendar months); the report pipeline in `src/server/services/reports/index.ts` (`createGeneratedReport`, `Report` row, `ReportStatus`, approval transitions, react-pdf route, `REPORTS_*` permissions); `exports/csv.ts` and `exports/xlsx.ts`; `ttl-cache.ts`; Admin → Reconciliation reports (`ReconciliationReport`).
- **Exact allowed paths to edit (RPT-01b onward, data lane):** new `src/server/services/reports/commercial-pack/**` (contract types, queries, assembly, tests); new `src/app/(dashboard)/reports/commercial/**`; `src/server/services/reports/index.ts` to add a `commercial_pack` report type and generator that calls the new module, and to let `createGeneratedReport` take a plain `{ startDate, endDate, label }` period with `periodClosed: null` when no `FinancialPeriod` exists (it requires a `FinancialPeriod` today and sets `status: "generated"`; a store-month has none, and the pack never creates one); `src/server/services/reports/pdf-document.tsx` for the pack layout; `docs/11_REPORTING_REQUIREMENTS.md` §8 addendum; this brief. Shared contracts (`sale-rule.ts`, `lifetime-metrics.ts`) are not edited here.
- **Explicitly excluded files and systems:** `prisma/schema.prisma` and migrations (the `Report` row's `metadata` Json holds the pack; no new table in v1); QuickBooks, GA4 and Mailchimp connectors (not configured; their sections are Missing until ANL-01 and the owner's credentials); feature flags; investor and board report generators; any distribution or email; the dashboard leaderboards (DAT-01d).
- **Interfaces, source-of-truth and DTO contract:** §1 below. BigCommerce is the source of truth for orders, lines and customers; QuickBooks for accounting figures (none connected: every accounting figure is Missing, never estimated from orders); the Command Center for exceptions, tasks and the pack itself.
- **Dependencies and owner decisions:** DAT-POL-5 (timezone and currency statement) before RPT-01b renders a month; DAT-POL-2 (in-flight, disputed, incomplete treatment) for the rows in §1.3; DAT-POL-3 (seed rows) for the exclusion rule in §1.1, which v1 applies read-side regardless; DAT-POL-8 (channel allow-list) before the pack is used alongside any Catalyst test order; DAT-POL-6 (cost source) before any margin figure is Measured; the owner's reconciliation runs (DAT-01e) for RPT-01d. Three further decisions for the owner, recorded in STATUS.md: **RPT-DEC-1** close PR #58 ("Net Sales: include refunds in gross", August 24, 2026) as superseded by the sale rule of November 3, since it infers refund value from status, which the program forbids; **RPT-DEC-2** the period model above (a plain month on the `Report` row rather than a `FinancialPeriod`); **RPT-DEC-3** whether the seed-fed Monthly Management Report is labelled or disabled when the pack lands.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca and Wellmart Medical (Canada); order, line, customer aggregates; no customer identifiers in the pack.
- **Expected release type:** RPT-01b read-only, class A. RPT-01c export, class A (file produced on request, stored as a `Report` row, approval through the existing workflow; no distribution). RPT-01d evidence only.
- **Feature flags, RBAC, audit and rollback posture:** No new flag. Pages and exports behind the existing `REPORTS_VIEW` / `REPORTS_GENERATE` permissions; generation writes the existing `report.generated` audit row. Rollback is a revert of the merge commit; a generated pack is a row the owner can mark `archived`.

## 1. The contract (RPT-01a)

### 1.1 Population rules, stated once and reused

| Rule | Definition | Source |
| --- | --- | --- |
| Period | A calendar month in the timezone DAT-POL-5 sets (the lead recommends America/Toronto store-local months; UTC is what every query uses today). RPT-01b does not render a month until DAT-POL-5 is decided. The pack prints the timezone and the bounds on every page. | `src/lib/month-range.ts` |
| Store | One pack per store (`Store.id`), plus a consolidated page that sums the stores under the same currency rule (no sum across currencies). The Balkowitsch connection has no store and is absent, stated. | `Store` |
| Valid order (sale) | `countsAsSale`: status not in {cancelled, refunded} and payment not in {failed, refunded}. **No other rule may appear in the pack.** | `sale-rule.ts` |
| Excluded from every figure | `sourceSystem = 'seed'` orders and customers (DAT-POL-3, read-side now); orders from a channel outside the store's live-channel list once DAT-POL-8 is decided (all orders are channel 1 today). | DAT-01g |
| Currency | `Order.currency` as stored; the pack states "CAD" when every order in the month is CAD and otherwise lists the currencies and does not sum across them. | `Order.currency` |
| Tax basis | Named per column in §1.2: `grandTotal` is `total_inc_tax` (includes shipping and tax); `subtotal` is `subtotal_inc_tax`, falling back to `subtotal_ex_tax` only when the store sends no inclusive figure (stated on the page when any order in the month used the fallback); `shippingTotal` is `shipping_cost_inc_tax`; `discountTotal` is BigCommerce `discount_amount`, whose tax basis the repository does not record (stated as such); line figures are shown ex tax and inc tax (DAT-01f). | `order-mapper.ts`, docs/36 §7.2.1 |

### 1.2 Figures, with their classification

Classification vocabulary from the gap register: **Measured** (read from a source record under a stated rule), **Derived** (exact arithmetic on Measured inputs), **Estimated** (a method with a stated bias), **Inferred** (consistent with evidence but not read), **Missing** (no source). Every figure in the DTO carries its class and, where it applies, its coverage; the renderer prints both. Operational states (exceptions, delays) are **as at generation** for orders dated in the period, never "at period end": no history table exists, and the pack stores `generatedAt` beside them.

| Figure | Definition | Class | Source |
| --- | --- | --- | --- |
| Orders | count of sale orders in the period | Measured | `Order` |
| Gross sales (inc tax, incl. shipping) | sum of `grandTotal` (`total_inc_tax`) over sale orders | Measured | `Order` |
| Product sales (inc tax) | sum of `subtotal` over sale orders | Measured | `Order` |
| Discounts | sum of `discountTotal` | Measured | `Order` |
| Shipping charged | sum of `shippingTotal` | Measured | `Order` |
| Tax | sum of `taxTotal` | Measured | `Order` |
| Partial refunds on sale orders | sum of `refundedTotal` over sale orders; a fully refunded order has payment `refunded` and is not a sale, so it is never here | Measured | `Order` |
| Fully refunded orders | count and `grandTotal` of orders in the period with payment `refunded`, excluded from sales, shown as their own row | Measured | `Order` |
| Cancelled and declined orders | count and `grandTotal` of orders with status `cancelled` or payment `failed`, excluded from sales, shown as their own row (the reconciliation report's `orders.range.count` minus its `sales.count` is this plus the fully refunded row) | Measured | `Order` |
| Net sales (inc tax) | gross sales − partial refunds on sale orders. This is the definition; PR #58's alternative (refunded orders inside gross, refund value inferred from status) is superseded (RPT-DEC-1) | Derived | — |
| Average order value | gross sales ÷ orders | Derived | — |
| Payment-method mix | sale orders and gross sales by `paymentMethod` | Measured | `Order` |
| Units | sum of `OrderItem.quantity` over sale orders | Measured, with coverage | `OrderItem` |
| Line sales ex tax / inc tax | sums of `lineSubtotal` / `lineTotal` | Measured, with coverage | `OrderItem` |
| Header-line gap | `headerLineGapIncTax` over orders with lines | Measured | `getSalesOverview` |
| Customers buying | distinct `customerId` on sale orders; unlinked orders counted separately as "no customer" | Measured, with link rate | `Order` |
| New vs returning | over linked customers only: `Customer.firstOrderAt` (MIN `orderDate` of the customer's linked sale orders, recomputed after every order sync) falls in the period (new) or before it (returning). Bias stated on the page: unlinked earlier orders make a returning customer read as new, so "new" is overstated until the relink (DAT-01a2) has run; a stored pack is a snapshot and is not recomputed | Estimated, with link rate | `Customer.firstOrderAt` |
| Guest share | sale orders whose customer is `bigcommerce_guest`; guest orders without a billing email are unlinked and counted under "no customer" | Measured, with link rate | `Customer.sourceSystem` |
| Customer type | B2B / clinic / retail split | **Missing** (every customer is `customerType = unknown`) | — |
| Top products | top 20 by line sales ex tax, with units and link coverage | Measured, with coverage | `getProductSalesStats` |
| Category mix | each line's product walked to its top-level store category through `Product.categoryId` and `Category.parentCategoryId` (a code walk; the November 12 analysis is not in the repository), with the share of line sales that could be walked | Measured, with coverage | `Product`, `Category` |
| Gross margin | **Missing** (1 of 1,895 lines costed; DAT-POL-6) | Missing | — |
| Selected direct costs | shipping cost, payment fees, packaging | **Missing** (no source) | — |
| Fulfilment exceptions | orders dated in the period with `exceptionStatus` open, and orders the delay rules flag, both **as at generation** | Measured (as at) | `Order`, `operations/delay-rules.ts` |
| In flight / disputed / incomplete | BigCommerce Awaiting Payment, Disputed, Incomplete counts and value, as their own rows, never inside sales (DAT-POL-2 pending; the rows exist either way) | Measured | `Order.metadata.bcRaw.status_id` |
| Marketing | **Missing** until Mailchimp is connected | Missing | — |
| Website traffic and conversion | **Missing** until GA4 (ANL-01, DAT-POL-7) | Missing | — |
| QuickBooks revenue, COGS, expenses, cash | **Missing** until QuickBooks is connected; the pack never substitutes order figures for accounting figures | Missing | — |
| Data coverage | line coverage, customer link rate, cost known rate, last successful sync per type, orders without a customer, for the period | Measured | the pack's own store-month pass (the scorecard covers only the last six months) |

### 1.3 DTO

Server-only types in `src/server/services/reports/commercial-pack/contract.ts`; nothing customer-identifying leaves the server.

```ts
type Classification = "measured" | "derived" | "estimated" | "inferred" | "missing";
type Figure = { value: number | null; class: Classification; coverage?: number | null; note?: string };
type PackPeriod = { month: string; timezone: "UTC" | "America/Toronto"; rangeStart: string; rangeEnd: string; currency: string | "mixed" };
type StorePack = {
  storeId: string; storeName: string; period: PackPeriod;
  sales: { orders: Figure; grossSales: Figure; productSales: Figure; discounts: Figure; shipping: Figure; tax: Figure; partialRefunds: Figure; netSales: Figure; averageOrderValue: Figure; paymentMethods: { method: string; orders: number; grossSales: number }[] };
  excluded: { fullyRefunded: { count: Figure; value: Figure }; cancelledOrDeclined: { count: Figure; value: Figure } };
  lines: { units: Figure; lineSalesExTax: Figure; lineSalesIncTax: Figure; headerLineGap: Figure };
  customers: { buying: Figure; noCustomer: Figure; newCustomers: Figure; returningCustomers: Figure; guestShare: Figure; customerType: Figure };
  products: { top: { productId: string; name: string; sku: string | null; lineSalesExTax: number; units: number }[]; categoryMix: { category: string; lineSalesExTax: number; share: number }[] | null };
  margin: { grossMargin: Figure; directCosts: Figure };
  operations: { asAt: string; openExceptions: Figure; delayedOrders: Figure; awaitingPayment: Figure; disputed: Figure; incomplete: Figure };
  external: { marketing: Figure; traffic: Figure; accounting: Figure };
  coverage: { lineCoverage: number | null; customerLinkRate: number | null; costKnownRate: number | null; lastSuccessfulRunByType: Record<string, string>; ordersWithoutCustomer: number };
  comparisons: { priorMonth: Partial<StorePack["sales"]> | null; sameMonthLastYear: Partial<StorePack["sales"]> | null };
};
type CommercialPack = { generatedAt: string; period: PackPeriod; stores: StorePack[]; consolidated: StorePack["sales"] | { currency: "mixed" }; notes: { authorUserId: string; authorName: string; text: string }[]; decisions: { id: string; question: string; status: string }[] };
```

### 1.4 How the figures are read (performance, docs/44)

One raw SQL pass per store-month in the style of `orderMonthSql` in `scorecard.ts` (narrowed rows, fenced subquery, bounded by `orderDate`), plus one line pass and one customer pass, run one after another; **not** `getSalesOverview`, whose four aggregates run concurrently. Comparisons (prior month, same month last year) are two more store-month passes, so a store's pack is nine bounded queries in sequence. Results are held per store-month in a keyed `ttl-cache` for thirty minutes with stale-while-revalidate and loaded on first request, not at process start (the pack is read rarely). `orders` has only a single-column `orderDate` index; the plan is proved with `EXPLAIN (ANALYZE, BUFFERS)` on production before RPT-01b ships.

### 1.5 What the pack says about itself

Every page prints: period and timezone; the sale rule in one sentence; the tax basis of each column; the currency statement; the data coverage block; "unaudited, not reconciled to QuickBooks"; the generation time and the last successful sync per type; and the open decisions (DAT-POL-2, -3, -5, -6, -8) that affect its figures. A figure classed Missing renders as "not connected", never as 0. Operational figures carry "as at <generatedAt>".

## 2. Increments

| Increment | Content | Status |
| --- | --- | --- |
| RPT-01a | This contract; reviewed by the data specialist and the release reviewer; owner reads §1.1 and §1.2 and records DAT-POL-5 | PLANNED (drafted December 10, 2026) |
| RPT-01b | `commercial-pack` module: queries one after another, bounded by `orderDate`, store-month cached (ttl-cache, 30 minutes); `/reports/commercial` page per store and month with the §1.5 statements; 390 px check | DEPLOYED (PR #299, merged `6cb7c7c`; reviewed GO; review findings applied: freshness and backlog from the scorecard cache, shipped orders in the delay evaluation, no row limit on open orders, an "other non-sale" row with the all-orders count, guest share and currency notes) |
| RPT-01c | `commercial_pack` report type: generate a `Report` row (`status: generated`, as the pipeline sets) with the pack as metadata and a plain month period (RPT-DEC-2), PDF through the existing route, XLSX export of the figure table, analyst notes and decisions captured on the row; approval workflow unchanged; no distribution | DEPLOYED (PR #302, merged `86464d8`; reviewed GO; findings applied: lean report list, month-key period dates, WP-06 service test) |
| RPT-01d | Reconciliation sample: the pack's orders and gross sales for one closed month per store against the Admin → Reconciliation report for the same month; recorded in docs/42 §8 and here. Built as a standing check as well: every store pack shows "Check against the store", holding all orders, sale orders and gross sales against BigCommerce's figures in the latest reconciliation report for the same store and UTC month, under the reconciliation's tolerances, on the page, in the PDF and in the XLSX export | DEPLOYED (PR #327 merged `4177521`, live on web and worker 02:06 UTC December 11; reviewed GO, findings M1 and L1 to L7 applied). Sample, read-only on production, December 11, 2026, against the reports of 00:40 to 00:41 UTC: September 2026 for both stores and October 2026 for WellmartMedical.com equal BigCommerce on all three figures; LifeSupply.ca October has 516 sale orders against 513 and gross sales 0.46% over (inside the money tolerance), the same three orders as the refunds gap in docs/42 §8, which the check shows as "Differs" on sale orders. Superseded on December 11: after the first nightly orders run the 08:44 UTC re-run matches on every month-level figure (docs/42 §8) |

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a store-month with sale, cancelled, refunded and declined orders, when the pack is built, then orders and gross sales count only the sale orders, and the figure's class is `measured` | `commercial-pack.test.ts` | PASS |
| WP-02 | Given no QuickBooks connection, then every accounting figure is `missing` with value null and renders as "not connected", never 0 | `commercial-pack.test.ts`, `rows.test.ts`; served page showed 31 "not connected" cells | PASS |
| WP-03 | Given a user without `REPORTS_VIEW`, when they open the pack, then the page refuses; without `REPORTS_GENERATE` the filing form is not shown and the action refuses | served-build refusal check (manual, December 10); `requirePermission` first in the action | PASS (manual) |
| WP-04 | Given the pack at 390 px, then the figure table scrolls inside its card and the statements block is readable | served-build run at 390×844: `scrollWidth` 390, stamp and three store cards (December 10) | PASS (manual) |
| WP-05 | Given a closed month reconciled by the owner, then the pack's orders and gross sales match the reconciliation report's sale-rule rows within the evaluator's tolerance | docs/42 §8 rows | PASS for September 2026 (both stores) and October 2026 (WellmartMedical.com) on the December 11 sample; LifeSupply.ca October against the 08:44 UTC re-run is pending a re-read of the pack |
| WP-06 | Given a generated pack, then it is a `Report` row in `generated` with a plain month period and no `FinancialPeriod` created, the audit row names the actor, nothing is sent anywhere | `commercial-pack/generate-report.test.ts` (mocked client); served-build filing with local fixtures, December 10, 2026: report `generated`, period 2026-10-01 to 2026-10-31, `periodClosed` null, PDF and XLSX downloaded, three audit rows | PASS |
| WP-07 | Given seed orders or customers in the database, then no pack figure includes them | SQL-shape canary (`COALESCE(sourceSystem,'') <> 'seed'` on every order query and the customer join); served page with the seed-only local database showed zero sales until bigcommerce fixtures were added | PASS |
| WP-08 | Given a month with mixed currencies, then the pack lists them and does not sum across them, per store and consolidated | `commercial-pack.test.ts`, `rows.test.ts` | PASS |
| WP-09 | Given a fully refunded order and a partially refunded sale order in the month, then the first appears only in the excluded rows and the second's refund only in partial refunds, and net sales equals gross minus partial refunds | `commercial-pack.test.ts` | PASS |
| WP-10 | Given the pack's queries, then none runs concurrently with another and each is bounded by `orderDate` | source canary in `commercial-pack.test.ts` (no `Promise.all`, no write, freshness from the scorecard cache) | PASS |

## Execution and review

- Branch/file owner: data lane per OWNERSHIP_MATRIX.md; `reports/index.ts` edits lead-reviewed.
- Unit/integration/Playwright tests: see table.
- pnpm typecheck / lint / format:check / test / build: recorded per increment PR.
- Screenshot/log evidence (sanitize): aggregates only; no dollar figures in this public repository.
- Independent reviewer findings: data specialist, December 10, 2026 (read-only): B1 the report pipeline requires a `FinancialPeriod` and sets `generated` (applied: period refactor in allowed paths, RPT-DEC-2, WP-06); B2 refunds over sale orders are partial refunds only and PR #58 is incompatible (applied: rows split, net sales defined, RPT-DEC-1); S1 per-column tax basis (applied); S2 as-at semantics (applied); S3 new-versus-returning bias and guest link rate (applied); S4 one sequential raw pass per store-month, lazy cache, no `getSalesOverview` (applied, §1.4); S5 excluded-order rows, payment mix, customer type and direct costs (applied). Nits on vocabulary, DAT-POL-5 wording, category walk, consolidated currency and note authorship applied.
- Production/release change classification: see "Expected release type".
- PR link / head SHA / merge SHA: RPT-01a on the commissioning PR #298 (merged `898141e`). RPT-01b PR #299, head `9854260`, squash-merged `6cb7c7c`. RPT-01c PR #302, head `afa494a`, squash-merged `86464d8`. RPT-01d PR #327, squash-merged `4177521`.
- Deployed host/SHA and exact authorization if applicable: Render web and worker auto-deploy from main; RPT-01d `4177521` live 02:06 UTC December 11.
- KPI impact (observed / not yet measurable): not yet measurable.
- Open defects and blockers: DAT-POL-2, -3, -5, -6, -8; RPT-DEC-1 to -3; no QuickBooks, GA4 or Mailchimp connection.
- Next task: none in RPT-01 until DAT-POL-5 and RPT-DEC-1 to -3 are decided; RPT-01d and the `(storeId, orderDate)` index (DAT-01h) are both deployed. **Lead decision, December 10, 2026:** RPT-01b renders UTC months provisionally, labelled on every page, with the timezone a parameter of the service; DAT-POL-5 changes a constant and the label, not the queries. Recorded in STATUS.md.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A green build is IMPLEMENTED at most.
