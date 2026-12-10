# DAT-01 — Data and KPI reconciliation

## Identification and business case

- **Task ID / wave / priority:** DAT-01 / waves 1–3 / P0
- **Business problem and customer/management value:** Management cannot trust the figures on the dashboard or in any report until the order, customer and cost data is complete, current and counted by one rule. Today half of recent LifeSupply.ca sales have no customer identity, the dashboard revenue KPI and Analytics page show seed data, and the leaderboards overstate line revenue by about 39%. Every later package (RPT-01, MKT-01, CAT-01, PRC-01) reads this data.
- **Success metric and baseline (source/date/confidence):** (1) Customer-link rate on LifeSupply.ca sale orders since September 1, 2026: baseline 44.2% linked (production read, December 9, 2026, measured). Target after the customers re-sync: above 95%. (2) Every revenue figure in the application derived through `sale-rule.ts`: baseline three rules in use. (3) Reconciliation against BigCommerce for one closed month per store: baseline never run. (4) Freshness: baseline 22 days since the last order sync; target under 24 hours once nightly syncs are authorised.
- **Task status:** IN DEVELOPMENT. DAT-01a is on PR #291 (open, CI green, awaiting the owner's merge). DAT-01a2 is IMPLEMENTED: PR #293 squash-merged to main as `1739214` on December 10, 2026 (UTC); DEPLOYED only once Render web and worker health is confirmed on that commit. DAT-01b is IMPLEMENTED: PR #294 squash-merged to main as `f699200` on December 10, 2026 (UTC); DEPLOYED once health and the `data-quality scorecard warmed` log line are confirmed. Later increments PLANNED or BLOCKED as listed below. Nothing is operational, measured or accepted.
- **Owner / implementation agent / reviewer:** Lead (Claude) / lifesupply-data / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `f799812`; increments branch as `claude/90d-dat-01-<slug>`; planning PR #290; commissioning PR (STA-00).

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/services/orders/sale-rule.ts`; `src/server/services/sales-intelligence/{index,policy}.ts` (`getSalesOverview`, `getSalesDataReadiness`); `src/server/integrations/bigcommerce/sync/{run-reconciliation,reconciliation-evaluator}.ts` and `/admin/reconciliation`; `IntegrationSyncLog` (per-type run history with metadata); `src/server/cache/ttl-cache.ts`; `pnpm customers:recompute`.
- **Exact allowed paths to edit:** DAT-01a only, by the lead (the `src/server/inngest/` directory is lead-only in OWNERSHIP_MATRIX.md): `src/server/inngest/functions/bigcommerce/{sync-orders,sync-customers,sync-products}.ts`; later data-lane increments do not touch `src/server/inngest/`. Data lane: new `src/server/integrations/bigcommerce/sync/sync-watermark.ts` (+ test); new `src/server/services/data-quality/**`; new `scripts/data-quality/**` and its `package.json` script line (DAT-01a2); new `src/app/(dashboard)/admin/data-quality/**` plus the admin tile in `src/app/(dashboard)/admin/page.tsx` and one warm-up line in `src/instrumentation.ts` (DAT-01b wiring, lead-reviewed); `docs/OPS_RUNBOOK.md` and root `CLAUDE.md` paragraphs for each increment; `src/server/services/dashboard/index.ts` and test (DAT-01d only, after DAT-POL-1); `src/server/integrations/bigcommerce/sync/order-mapper.ts` and test (DAT-01d only, after DAT-POL-2); `src/app/(dashboard)/admin/reconciliation/**` and `src/app/api/sync/bigcommerce/reconciliation/route.ts` (DAT-01e); `src/server/services/sales-intelligence/index.ts` (DAT-01f, naming only); `docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md`, `docs/44_PAGE_LOAD_PERFORMANCE.md`, this brief.
- **Explicitly excluded files and systems:** `prisma/schema.prisma` and migrations; `render.yaml`; feature flags and kill switches; `src/lib/permissions.ts`; `src/server/services/customers/lifetime-metrics.ts` (already correct); any BigCommerce write path; `prisma/seed/**`; production data deletion of any kind.
- **Interfaces, source-of-truth and DTO contract:** BigCommerce is the source of truth for orders, customers and products. The sync watermark is derived per connection **and per sync type** from the latest successful `IntegrationSyncLog` of that type, minus a five-minute overlap, with **no** fallback to the connection's `lastSuccessfulSyncAt` (a fallback would recreate the defect); with no successful run of that type the walk is full. The data-quality scorecard (as built in PR #294) exposes server-only types: `StoreMonthQuality { storeId, month, saleOrders, allOrders, ordersWithLines, lineCoverage, customerLinkRate, lines, productLinkRate, variantLinkRate, costKnownRate, inFlightOrders, disputedOrders, incompleteOrders }`, `StoreFreshness { storeId, lastSuccessfulRunByType }` (per store, not per month) and `CustomerLinkBacklog { storeId, registeredUnlinked, linkableNow, guestUnlinked }`; rates are null, never 0, when the denominator is zero; no customer identifiers leave the server.
- **Dependencies and owner decisions:** DAT-01a none (defect fix). DAT-01a2 none (local relink, no external reads or writes). DAT-01b none (read-only). DAT-01c DAT-POL-4 (nightly cron). DAT-01d DAT-POL-1 and DAT-POL-2. DAT-01e none for the UI; the owner runs the reconciliation. DAT-01f none. DAT-01g a DAT-POL ruling on test-channel orders. The customers **full** sync that recovers the missed accounts is an owner action from the Admin page after DAT-01a deploys; an incremental cannot recover them because the last customers run counted as a success.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca and Wellmart Medical (Canada); order, order-item, customer and sync-log records; aggregate figures only on screen.
- **Expected release type:** DAT-01a: internal, class B (changes sync behaviour; no external writes). DAT-01b, e, f: read-only, class A. DAT-01c, d: class B after the decision.
- **Feature flags, RBAC, audit and rollback posture:** No new flags. Scorecard page behind `ADMIN_MANAGE_INTEGRATIONS`. Sync runs already write `IntegrationSyncLog` and audit rows. Rollback is a revert of the merge commit; a watermark revert only narrows the next incremental window.

## Increments

| Increment | Content | Status |
| --- | --- | --- |
| DAT-01a | Per-entity watermark from the entity's own last successful run, five-minute overlap, no fallback to the shared field; canaries prove no job reads the shared watermark | IN DEVELOPMENT (PR #291) |
| DAT-01a2 | Relink orders stored without a customer to customers that exist after the full sync, by store and BigCommerce customer id; local writes only; dry-run script first (`pnpm orders:relink-customers`) | IMPLEMENTED (PR #293, merged `1739214`); the production run is the owner's class-B action after DAT-POL-4 |
| DAT-01b | Data-quality scorecard service and admin page (store-month rows, cached, sequential queries, 390 px check) | IMPLEMENTED (PR #294, merged `f699200`) |
| DAT-01c | Inngest cron triggers for nightly incremental orders, customers and products per store | BLOCKED (DAT-POL-4) |
| DAT-01d | Leaderboards and Monthly Management Report to `SALE_ORDER_WHERE`; "cost unknown" handling; `status_id 0` mapping | BLOCKED (DAT-POL-1, DAT-POL-2) |
| DAT-01e | Month picker on the reconciliation run button; owner runs September and October 2026 per store; results recorded in docs/42 §8 | PLANNED |
| DAT-01f | Rename `productRevenue` as tax-inclusive; add the ex-tax line comparison; test | PLANNED |
| DAT-01g | Record `channel_id` on orders and decide how test-channel orders are treated by the sale rule, before any Catalyst test order | PLANNED (needed before COM-03) |

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a connection whose latest successful products run was an hour ago and latest successful customers run was 30 days ago, when the customers incremental starts, then its `since` is the customers run's **start** time minus five minutes, not the products run | `sync-watermark.test.ts` | PASS locally and in CI on PR #291 |
| WP-02 | Given no successful run of a type, when incremental starts, then it walks in full (no fallback to the shared connection watermark, by reviewer finding) | `sync-watermark.test.ts` | PASS locally and in CI on PR #291 |
| WP-03 | Given a user without `ADMIN_MANAGE_INTEGRATIONS`, when they open the scorecard, then the page refuses | Manual Playwright run against the served build, December 9, 2026: a permission-less local user received the standard `requirePermission` error page and no scorecard content. Not a checked-in spec (the e2e suite covers the public site only) | PASS (manual) |
| WP-04 | Given the scorecard at 390 px, then rows and the freshness stamp are readable without horizontal overflow of the page | Manual Playwright run against the served build, December 9, 2026: `scrollWidth` 390 at a 390×844 viewport, stamp and three store cards present; screenshot sent to the owner. Not a checked-in spec | PASS (manual) |
| WP-05 | Given a closed month, when reconciliation runs per store, then sale-rule count and revenue match BigCommerce within tolerance, and the figures are recorded in docs/42 §8 | reconciliation report rows | NOT RUN |
| WP-06 | Given DAT-01a deployed, when the owner runs a customers **full** sync and then DAT-01a2 relinks, then the full run processes thousands of accounts, the next customers incremental records `sinceSource = entity_run` with the full run's start time, and the customer-link rate on Sep–Nov sale orders rises from 44% | `IntegrationSyncLog` metadata; scorecard backlog card (`linkableNow`) | NOT RUN. Production read, December 9: 4,406 unlinked synced orders all time, 2,687 registered since January 1; 0 linkable until the full sync runs. Local fixture run of the relink: 2 linked, 1 still missing, 1 guest, rerun no-op |

## Execution and review

- Branch/file owner: lead for DAT-01a; data lane thereafter per OWNERSHIP_MATRIX.md.
- Unit/integration/Playwright tests: see table.
- pnpm typecheck / lint / format:check / test / build: recorded per increment PR.
- Screenshot/log evidence (sanitize): sync-log metadata counts only; DAT-01b phone screenshot of the served build (seed data, figures empty) sent to the owner; production `EXPLAIN (ANALYZE, BUFFERS)` plans recorded in docs/44 §5 (orders per store-month 0.6 s after narrowing the grouped rows, lines 2.4 s, backlog 2.0 s).
- Independent reviewer findings: DAT-01a reviewed read-only before build (December 9, 2026): defect confirmed from source; connection fallback dropped and overlap added on the reviewer's advice; recovery expectation corrected to a full sync; deployment risk low. DAT-01a2 (PR #293) reviewed GO: no audit row on a zero-link apply, orchestration test and import canary, runbook wording (recompute is the whole-store statement), `--store`, cache note, all applied before merge. DAT-01b (PR #294) reviewed GO: `AT TIME ZONE` dropped from the month bucket (session TimeZone dependence; production is UTC, no figure change), uncallable expire export removed, warm order pinned, legend added, docs/44 §4.2–4.3 updated; WP-03/04 recorded as manual above.
- Production/release change classification: see "Expected release type".
- PR link / head SHA / merge SHA: DAT-01a PR #291, head `00b3a37`, merge pending (owner). DAT-01a2 PR #293, head `21941cb`, squash-merged `1739214`. DAT-01b PR #294, head `d0dfca5`, squash-merged `f699200`.
- Deployed host/SHA and exact authorization if applicable: Render web and worker auto-deploy from main (DEC-12 open). DAT-01a2 `1739214` live on both services at 00:10 UTC December 10, health `ok` at 00:17 UTC. DAT-01b `f699200` deploy triggered at 00:18 UTC; health confirmation recorded in STATUS.md when read. The customers re-sync and the relink apply are the owner's actions.
- KPI impact (observed / not yet measurable): not yet measurable.
- Open defects and blockers: DAT-POL-1 to DAT-POL-7 in DATA_KPI_GAP_REGISTER.md §3.
- Next task: owner actions in order (merge #291, confirm health, customers full sync, relink dry run then apply as a one-off Render job, read the scorecard's backlog card); then DAT-01e (reconciliation month picker) and DAT-01f (naming), which need no decision, and RPT-01a (contract) in parallel. DAT-01c and DAT-01d stay blocked on DAT-POL-4 and DAT-POL-1/2.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A green build is IMPLEMENTED at most.
