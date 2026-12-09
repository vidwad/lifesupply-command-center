# DAT-01 — Data and KPI reconciliation

## Identification and business case

- **Task ID / wave / priority:** DAT-01 / waves 1–3 / P0
- **Business problem and customer/management value:** Management cannot trust the figures on the dashboard or in any report until the order, customer and cost data is complete, current and counted by one rule. Today half of recent LifeSupply.ca sales have no customer identity, the dashboard revenue KPI and Analytics page show seed data, and the leaderboards overstate line revenue by about 39%. Every later package (RPT-01, MKT-01, CAT-01, PRC-01) reads this data.
- **Success metric and baseline (source/date/confidence):** (1) Customer-link rate on LifeSupply.ca sale orders since September 1, 2026: baseline 44.2% linked (production read, December 9, 2026, measured). Target after the customers re-sync: above 95%. (2) Every revenue figure in the application derived through `sale-rule.ts`: baseline three rules in use. (3) Reconciliation against BigCommerce for one closed month per store: baseline never run. (4) Freshness: baseline 22 days since the last order sync; target under 24 hours once nightly syncs are authorised.
- **Task status:** IN DEVELOPMENT. DAT-01a is on PR #291 (open, checks pending at the time of writing); later increments PLANNED or BLOCKED as listed below. Nothing is deployed or verified live.
- **Owner / implementation agent / reviewer:** Lead (Claude) / lifesupply-data / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `f799812`; increments branch as `claude/90d-dat-01-<slug>`; planning PR #290; commissioning PR (STA-00).

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/services/orders/sale-rule.ts`; `src/server/services/sales-intelligence/{index,policy}.ts` (`getSalesOverview`, `getSalesDataReadiness`); `src/server/integrations/bigcommerce/sync/{run-reconciliation,reconciliation-evaluator}.ts` and `/admin/reconciliation`; `IntegrationSyncLog` (per-type run history with metadata); `src/server/cache/ttl-cache.ts`; `pnpm customers:recompute`.
- **Exact allowed paths to edit:** DAT-01a only, by the lead (the `src/server/inngest/` directory is lead-only in OWNERSHIP_MATRIX.md): `src/server/inngest/functions/bigcommerce/{sync-orders,sync-customers,sync-products}.ts`; later data-lane increments do not touch `src/server/inngest/`. Data lane: new `src/server/integrations/bigcommerce/sync/sync-watermark.ts` (+ test); new `src/server/services/data-quality/**`; new `src/app/(dashboard)/admin/data-quality/**`; `src/server/services/dashboard/index.ts` and test (DAT-01d only, after DAT-POL-1); `src/server/integrations/bigcommerce/sync/order-mapper.ts` and test (DAT-01d only, after DAT-POL-2); `src/app/(dashboard)/admin/reconciliation/**` and `src/app/api/sync/bigcommerce/reconciliation/route.ts` (DAT-01e); `src/server/services/sales-intelligence/index.ts` (DAT-01f, naming only); `docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md`, `docs/44_PAGE_LOAD_PERFORMANCE.md`, this brief.
- **Explicitly excluded files and systems:** `prisma/schema.prisma` and migrations; `render.yaml`; feature flags and kill switches; `src/lib/permissions.ts`; `src/server/services/customers/lifetime-metrics.ts` (already correct); any BigCommerce write path; `prisma/seed/**`; production data deletion of any kind.
- **Interfaces, source-of-truth and DTO contract:** BigCommerce is the source of truth for orders, customers and products. The sync watermark is derived per connection **and per sync type** from the latest successful `IntegrationSyncLog` of that type, falling back to the connection's `lastSuccessfulSyncAt` and then to the full-walk default. The data-quality scorecard exposes `StoreMonthQuality { storeId, month, saleOrders, ordersWithLines, lineCoverage, productLinkRate, variantLinkRate, costKnownRate, customerLinkRate, inFlightOrders, disputedOrders, incompleteOrders, lastSuccessfulSyncByType }` as a server-only type; no customer identifiers leave the server.
- **Dependencies and owner decisions:** DAT-01a none (defect fix). DAT-01a2 none (local relink, no external reads or writes). DAT-01b none (read-only). DAT-01c DAT-POL-4 (nightly cron). DAT-01d DAT-POL-1 and DAT-POL-2. DAT-01e none for the UI; the owner runs the reconciliation. DAT-01f none. DAT-01g a DAT-POL ruling on test-channel orders. The customers **full** sync that recovers the missed accounts is an owner action from the Admin page after DAT-01a deploys; an incremental cannot recover them because the last customers run counted as a success.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca and Wellmart Medical (Canada); order, order-item, customer and sync-log records; aggregate figures only on screen.
- **Expected release type:** DAT-01a: internal, class B (changes sync behaviour; no external writes). DAT-01b, e, f: read-only, class A. DAT-01c, d: class B after the decision.
- **Feature flags, RBAC, audit and rollback posture:** No new flags. Scorecard page behind `ADMIN_MANAGE_INTEGRATIONS`. Sync runs already write `IntegrationSyncLog` and audit rows. Rollback is a revert of the merge commit; a watermark revert only narrows the next incremental window.

## Increments

| Increment | Content | Status |
| --- | --- | --- |
| DAT-01a | Per-entity watermark from the entity's own last successful run, five-minute overlap, no fallback to the shared field; canaries prove no job reads the shared watermark | IN DEVELOPMENT (PR #291) |
| DAT-01a2 | Relink orders stored without a customer to customers that exist after the full sync, by store and BigCommerce customer id; local writes only; dry-run script first | PLANNED |
| DAT-01b | Data-quality scorecard service and admin page (store-month rows, cached, sequential queries, 390 px check) | PLANNED |
| DAT-01c | Inngest cron triggers for nightly incremental orders, customers and products per store | BLOCKED (DAT-POL-4) |
| DAT-01d | Leaderboards and Monthly Management Report to `SALE_ORDER_WHERE`; "cost unknown" handling; `status_id 0` mapping | BLOCKED (DAT-POL-1, DAT-POL-2) |
| DAT-01e | Month picker on the reconciliation run button; owner runs September and October 2026 per store; results recorded in docs/42 §8 | PLANNED |
| DAT-01f | Rename `productRevenue` as tax-inclusive; add the ex-tax line comparison; test | PLANNED |
| DAT-01g | Record `channel_id` on orders and decide how test-channel orders are treated by the sale rule, before any Catalyst test order | PLANNED (needed before COM-03) |

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a connection whose latest successful products run was an hour ago and latest successful customers run was 30 days ago, when the customers incremental starts, then its `since` is the customers run's **start** time, not the products run | `sync-watermark.test.ts` | NOT RUN |
| WP-02 | Given no successful run of a type, when incremental starts, then it falls back to the connection watermark, and with none to a full walk | `sync-watermark.test.ts` | NOT RUN |
| WP-03 | Given a user without `ADMIN_MANAGE_INTEGRATIONS`, when they open the scorecard, then the page refuses | page test / Playwright | NOT RUN |
| WP-04 | Given the scorecard at 390 px, then rows and the freshness stamp are readable without horizontal overflow of the page | Playwright | NOT RUN |
| WP-05 | Given a closed month, when reconciliation runs per store, then sale-rule count and revenue match BigCommerce within tolerance, and the figures are recorded in docs/42 §8 | reconciliation report rows | NOT RUN |
| WP-06 | Given DAT-01a deployed, when the owner runs a customers **full** sync and then DAT-01a2 relinks, then the full run processes thousands of accounts, the next customers incremental records `sinceSource = entity_run` with the full run's start time, and the customer-link rate on Sep–Nov sale orders rises from 44% | `IntegrationSyncLog` metadata; scorecard | NOT RUN |

## Execution and review

- Branch/file owner: lead for DAT-01a; data lane thereafter per OWNERSHIP_MATRIX.md.
- Unit/integration/Playwright tests: see table.
- pnpm typecheck / lint / format:check / test / build: recorded per increment PR.
- Screenshot/log evidence (sanitize): sync-log metadata counts only.
- Independent reviewer findings: DAT-01a reviewed read-only before build (December 9, 2026): defect confirmed from source; connection fallback dropped and overlap added on the reviewer's advice; recovery expectation corrected to a full sync; deployment risk low.
- Production/release change classification: see "Expected release type".
- PR link / head SHA / merge SHA: DAT-01a PR #291, head `00b3a37`; merge TBD.
- Deployed host/SHA and exact authorization if applicable: Render web and worker auto-deploy from main (DEC-12 open); the customers re-sync is the owner's action.
- KPI impact (observed / not yet measurable): not yet measurable.
- Open defects and blockers: DAT-POL-1 to DAT-POL-7 in DATA_KPI_GAP_REGISTER.md §3.
- Next task: DAT-01b, then RPT-01a (contract) in parallel.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A green build is IMPLEMENTED at most.
