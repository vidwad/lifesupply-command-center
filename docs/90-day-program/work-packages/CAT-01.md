# CAT-01 — Product-listing uplift pilot (candidate queue first)

## Identification and business case

- **Task ID / wave / priority:** CAT-01 / waves 2–5 / P1. Increments: CAT-01a read-only candidate queue (this record), CAT-01b before/after drafts for the indicative cohort (needs CAT-GO), CAT-01c controlled approval flow and measurement.
- **Business problem and customer/management value:** Product Studio has already published content for 137 of the top 200 products by demand (Studio runs October 23 to November 17, 2026); 24 of the top 200 are untreated and 13 stalled. Nobody can see which listed products most deserve the next uplift, so effort goes where it is noticed rather than where demand and listing gaps meet. CAT-01a ranks them, read-only. The pilot itself (a 20-SKU cohort, drafts, any publish mode) waits for CAT-GO.
- **Success metric and baseline (source/date/confidence):** (1) A ranked queue per store with its scoring formula stated and the 20-SKU indicative cohort marked; baseline none. (2) The count of demand-pool products already published to the store, shown apart from internal approvals; baseline the growth finding above. (3) After CAT-GO only: before/after listing behaviour for the cohort where tracking exists (ANL-01).
- **Task status:** IN DEVELOPMENT. CAT-01a IMPLEMENTED: PR #303 squash-merged `bec72a9` on December 10, 2026 (catalog specialist in its own worktree; release review GO; lead's production EXPLAIN and 390 px check; review fixes applied before merge); DEPLOYED: Render web live on `bec72a9` at 04:33 UTC December 10, 2026, health ok. Not PILOT VERIFIED: nobody has read the queue against production data. Nothing generated or published.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-catalog / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `8edaf44`; branch `claude/90d-cat-01-candidate-queue`.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/services/orders/sale-rule.ts`; the scorecard and pack query style (`data-quality/scorecard.ts`, `reports/commercial-pack/queries.ts`); `ttl-cache.ts`; Product Studio projects, publish logs and the list page; `Product.imageCount` and `descriptionLength`.
- **Exact allowed paths to edit:** catalog lane per OWNERSHIP_MATRIX.md: `src/server/services/product-studio/candidate-queue.ts` (+ test), the queue page under the Product Studio pages, one link from the Studio list page. Later increments add nothing outside the lane without a lead-reviewed PR.
- **Explicitly excluded files and systems:** publish, autopilot, generation and writeback modules; feature flags; `prisma/schema.prisma`; BigCommerce and OpenAI calls; `docs/90-day-program/**` (lead).
- **Interfaces, source-of-truth and DTO contract:** Demand = line sales ex tax and units over the last 12 months of sale orders (shared sale rule, seed rows excluded, retired products excluded), from one bounded raw statement in the scorecard style; gaps are named booleans (`few_images` < 2, `short_description` < 300 characters, `no_studio_project`, `studio_stalled` = `failed` or `needs_review` older than 14 days). Score = demand points + 10 × gaps, where demand points run from 100 for the top-selling product down to about 0 across the store's top 1,000 by sales; ties fall to sales, then units, then id. `CandidateRow { productId, name, sku, storeId, lineSalesExTax12m, units12m, gaps, studioStatus, studioProjectId, demandRank, score }`; `CandidateQueue { storeId, computedAt, demandWindowStart, total, top20, rest, publishedToStore, approvedNotPublished, poolSize }`. Read-only; keyed cache per store, 30 minutes, not warmed.
- **Dependencies and owner decisions:** CAT-01a none. CAT-01b and later: CAT-GO (product identity, claims and image rights for any publish), and the GOV-FLAGS question (`product_studio.publish` is on in production while CAT-GO is not authorised; the queue links to project pages where publishing is already possible).
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca and Wellmart Medical; product and order aggregates; no customer data.
- **Expected release type:** CAT-01a read-only, class A. Later increments: drafts class A; any publish mode is a live external action and needs CAT-GO.
- **Feature flags, RBAC, audit and rollback posture:** No new flag. Page behind the Product Studio list page's permissions (`PRODUCTS_UPDATE` and `AI_USE`). Nothing to audit (no action). Rollback is a revert.

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given products with equal sales, then they share a competition rank; a product with no sales scores 0 demand points; a retired product never appears; a product with no gap leaves the queue as complete | `candidate-queue.test.ts` | PASS (CI on PR #303) |
| WP-02 | Given more than 200 candidates, then the queue keeps 200 and marks the first 20 as the indicative cohort | `candidate-queue.test.ts` | PASS |
| WP-03 | Given a user without the Studio permissions, then the page refuses | Lead's served-build run with a permission-less local user, December 10, 2026: standard `requirePermission` error page | PASS (manual) |
| WP-04 | Given 390 px, then the store tabs wrap and the table scrolls inside its card | Lead's served-build run at 390×844: `scrollWidth` 390, no overflow; screenshot kept by the lead | PASS (manual) |
| WP-05 | Given production data, then the pool query is bounded and index-served within the cache budget | Lead's read-only `EXPLAIN (ANALYZE, BUFFERS)`, LifeSupply.ca, 12 months: 3.7 s cold (bitmap of `orders_orderDate_idx` and `orders_storeId_channelId_idx`, nested loops on line items and products, 3,107 products grouped); one cold load per store per 30 minutes; the `(storeId, orderDate)` index is the open item | PASS (recorded) |
| WP-06 | Given the service and the page, then no publish, generation, OpenAI, BigCommerce write, button, form or server action exists | source canary in `candidate-queue.test.ts`; release reviewer's grep | PASS |

## Execution and review

- Branch/file owner: catalog lane.
- Independent reviewer findings (December 10, 2026): GO; split "already published" into published-to-store and approved-not-published (applied); canary to forbid `$queryRawUnsafe` and `$transaction` (applied); two copy nits (applied); the products list's `performance.ts` applies half the sale rule, recorded as gap register §2.10 for the data lane; `(storeId, orderDate)` index recorded as §2.11.
- pnpm typecheck / lint / format:check / test / build: pass on the PR's head in CI.
- PR link / head SHA / merge SHA: PR #303, head `fec5eed`, squash-merged `bec72a9`.
- Deployed host/SHA and exact authorization if applicable: Render auto-deploy from main after merge.
- KPI impact (observed / not yet measurable): not yet measurable; the queue is indicative until CAT-GO.
- Open defects and blockers: CAT-GO; GOV-FLAGS.
- Next task: CAT-01b only after CAT-GO names the cohort and the publish posture.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A queue on screen is not a pilot; CAT-GO decides the cohort, the claims review and any publish mode.
