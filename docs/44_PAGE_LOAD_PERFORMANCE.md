# Page load performance

**Status:** Standing record, opened November 5, 2026. Each entry names the pull request that
shipped it.

**Routes covered so far:** `/products`, `/dashboard`, `/customers`.

## 1. Purpose

The product owner reported in early November 2026 that the executive dashboard, the products list
and the customers list took several seconds to open on the production Command Center. This document
records what each load cost, what the cost was, what changed, and the rules those changes settled,
so later work on a slow page starts from the measurements rather than from guesses.

## 2. The platform the figures come from

The production database is Render's smallest Postgres plan: a tenth of a CPU, 256 MB of memory
(64 MB of shared buffers), 1.6 MB of `work_mem`, holding about 1.5 GB of data. The web service is a
Render Starter instance with 512 MB. Three facts follow and shaped every change below.

- A scan of a whole table costs most of a second or more, whatever the indexes, because the heap of
  each large table (products 76 MB, orders 188 MB, order items 216 MB, customers 75 MB) is larger
  than the buffer cache and the CPU is a tenth of a core.
- Concurrent queries do not run in parallel; they share the tenth of a core. Fourteen queries fired
  at once take about as long as fourteen in sequence, and every other request in flight waits
  behind them.
- A `Prisma` `count` or `findMany` that walks ten thousand rows is a second of wall time, not a
  rounding error.

Raising the plan is the owner's billing decision and would change all of these at once.

### 2.1 The plan was raised on December 28, 2026

The owner moved the database to half a CPU and 1 GB of memory (256 MB of shared buffers, 6.6 MB of
`work_mem`) at 18:13 UTC on December 28, 2026, after loads that day of 14.3 s (`/products`, full
page), 11.9 s (`/operations`) and 4.5 s (`/dashboard`) with the web service idle. By then the
database held 2.5 GB. Measured on production before and after, each query alone:

| Read | Before (18:07 UTC) | After (18:19 UTC) |
| --- | --- | --- |
| Orders counted by status (whole heap) | 2,540 ms, 27,514 pages from disk | 218 ms, 3,661 pages from disk |
| Orders completed today (status index, 2,639 heap rows) | 2,281 ms, 2,367 pages from disk | 11 ms |
| `/operations` on the server | 11,934 ms | 1,221 ms full page, 1,273 ms `?_rsc` |
| `/dashboard` on the server (`?_rsc`) | 4,505 ms | 409 ms |
| All six warm-ups at process start | not measured that day | 11 s in all, the sales figures 2.6 s of it |

`/products` was not opened after the change, so its 14.3 s load has no second figure here. The
orders scan's second figure is not a fully warm one: it still read 3,661 pages from disk.

The figures in §2 and in the record below were taken on the old plan and are kept as measured. The
rules in §4 stay: the data (2.5 GB) is still larger than memory, so a first read after a restart
still comes from disk, and `/operations` still runs nine order counts a visit and shares none of
them.

## 3. How a slow page is measured

1. **The server's own timing.** Render's request logs (`type=request`) carry `responseTimeMS` for
   every request. A page's `?_rsc=` request is a client-side navigation to it (page segment only);
   the bare path is a full page load (session, shell and page). Both matter: the owner's phone does
   the first after a tap and the second after a login or a reload.
2. **The plan.** `EXPLAIN (ANALYZE, BUFFERS)` on the production database, through the read-only
   Render MCP, of the SQL Prisma generates. The buffers line says whether the time is disk or CPU;
   `Heap Fetches` on an index-only scan says the visibility map is stale.
3. **The rewritten query, on production, before coding.** A change that moves a query from a
   scan-and-sort to an index scan shows as such in the plan; one that does not is not worth
   shipping.
4. **A local served build driven with Playwright** after the change, for correctness: the pages
   render with the right counts and rows, no console errors, no horizontal overflow at 390 px.

## 4. Rules these changes settled

### 4.1 Every ORDER BY on a soft-deleted table names `deletedAt` first

The lists filter `WHERE "deletedAt" IS NULL`, and their default-order indexes begin with
`deletedAt`. Postgres only drops a leading index column from the ORDER BY match when the query has
an *equality* on that column, and `IS NULL` is not one, so an index `(deletedAt, a, b, id)` did not
serve `ORDER BY a, b, id` at all: the planner scanned every live row and sorted. Naming `deletedAt`
first in the ORDER BY changes nothing about the result (every listed row is null there) and lets the
same index stop after one page.

| List | Default page before | After | Where |
| --- | --- | --- | --- |
| Products (51,158 rows) | Seq scan and top-N sort, 1,900 ms, 9,707 buffers read | Index scan, 0.4 ms, 50 buffers hit | `productOrderBy`, #272 |
| Customers (74,930 rows) | Index-only scan of every row and top-N sort, 1,100 ms | Index-only scan, 0.1 ms, 4 buffers hit | `customerOrderBy`, this round |

Both builders have a test that every branch begins with `{ deletedAt: "asc" }` and ends with
`{ id: "asc" }`.

### 4.2 Figures that are the same for every reader are loaded once and shared

`src/server/cache/ttl-cache.ts` holds one entry (or one per key) in the web process for a time to
live, serves the last good value while the next load runs in the background, and lets a write mark
the entry stale (`expire()`) or drop it (`clear()`). What is shared, and for how long:

| Figure | Readers | Held | Why that long |
| --- | --- | --- | --- |
| Product sales by product and day | products list segments and columns | 30 minutes | Reads the whole order history, 10.8 s; changes only when an order sync runs |
| Products population (id, image status) per filter combination | products list header and pills | 1 minute, 8 keys | Reads the whole catalogue, 0.7 s warm; only the sync (in the worker) writes it |
| Customers count per filter combination | customers list header and page count | 1 minute, 8 keys | Walks all 74,930 index entries, 0.9 s; only the syncs and imports (in the worker) write it |
| Open-exception count | the shell's bell on every full page load; the dashboard KPI | 1 minute | 2,695 rows with a heap fetch each, 0.4 s; resolving an exception marks it stale |
| Executive dashboard | `/dashboard`, the AI briefing, the assistant | 1 minute | About three seconds of order counts and aggregates; regenerating the briefing clears it, resolving an exception marks it stale |
| Product Intelligence per store and period | `/products/intelligence` | 30 minutes, 12 keys | One store's sales over two periods (0.3 s for a year on production) and four set reads for the products' facts (each 0.25 to 0.5 s), about two seconds; loads queue one after another across keys; not warmed (2026-12-30) |
| Data-quality scorecard | `/admin/data-quality` (admin only) | 30 minutes | Four store-month aggregates, about five seconds in sequence; only the syncs and the relink job (other processes) change what it reads, so nothing in the web process can mark it stale and it trails them by up to the TTL (DAT-01b, December 9, 2026) |

The rows themselves are never cached: a list page always reads its fifty rows live. Only totals and
figures derived from whole tables are shared, so after a sync the header total or a pill count can
trail the rows by up to a minute. Each page says so in a comment beside the call.

### 4.3 The shared figures are loaded as the web process starts

`src/instrumentation.ts` warms them one after another, cheapest and most visited first: products
population, customers count, open-exception count, dashboard, the product sales figures, then the
data-quality scorecard (admin only, so last). The
first visit to a page after a deploy no longer pays the cold load. Each warm-up logs its own
outcome (`… warmed` or `… could not be warmed`) and never throws. The Render log of the 22:02 UTC
deploy on November 5 shows the lines for the first two; the rest follow from this round.

### 4.4 A background refresh runs its heavy queries in sequence

The dashboard's refresh used to fire fourteen queries at once. On a tenth of a core that starved
the reader whose visit started the refresh: a dashboard served from the cache still took 3.1 s on
November 5 at 23:36 UTC, because the shell's own counts were queued behind the refresh. The order
counts, the exception list and the product aggregate now run one after another inside
`loadDashboardData`; the cheap lookups still run alongside. The refresh takes about as long overall
and the requests in flight keep most of the database.

## 5. Record by route

### `/products` (PR #272, merged November 5, 2026 as `2e82f03`)

Owner's load at 20:56 UTC: 4,494 ms (`?_rsc`). Default order not using its index (§4.1), the
population scan reading the whole heap on every load (§4.2), the sales figures reloading every ten
minutes at 10.8 s each (now thirty). `docs/37_PRODUCT_PERFORMANCE_SEGMENTS.md` carries the
product-specific detail.

### `/customers` (this round)

Owner's load at 23:23 UTC: 5,468 ms (`?_rsc`). Two queries made up the database time, both measured
on production:

- the default list, 1,100 ms, scanning all 74,930 index entries and sorting them (§4.1; now 0.1
  ms);
- the count behind the header total and the page count, 905 ms, an index-only scan of every live
  row (§4.2; now shared for a minute and counted at start).

The rest of the time was contention: in the same second the owner's phone prefetched a product
detail page that took 8,755 ms on the server, and the database had a tenth of a core to divide.

Not changed: a search runs `ILIKE` over four columns of all 74,930 rows for the list and again for
the count, about a second each. The structural fix is a trigram index (`pg_trgm`) on those columns;
it needs the extension enabled on the production database and a migration, and is recorded here
rather than done.

### `/dashboard` (this round)

Two loads on November 5, both full pages on the owner's phone:

- 23:23:32 UTC, 8,887 ms: the first dashboard visit since the 22:02 deploy, so the cache was empty
  and the page waited for the whole load (§4.3 now warms it at start).
- 23:36:20 UTC, 3,129 ms: the cache held the 23:23 figures and served them, but the visit started a
  refresh, and the shell's counts queued behind its fourteen concurrent queries (§4.4). The shell
  also counted open exceptions itself on every full page load, 396 ms (§4.2).

The load's own cost on production, each query measured alone: open-order count 1,398 ms (an
index-only scan of 11,164 entries with 5,208 heap fetches), product aggregate over the last ninety
days 799 ms, exception count 396 ms, exception list and the rest under 100 ms together.

The open-order count's heap fetches are a stale visibility map, not a missing index: `orders` was
last autovacuumed on October 30 and carries 11,202 dead rows against 95,676 live, under the 20
percent that triggers autovacuum. A one-time `VACUUM (ANALYZE) orders` on the production database
would bring that count to tens of milliseconds. It is a maintenance statement on the production
database, so it is the owner's call and is recorded here rather than run.

### `/admin/data-quality` (DAT-01b, December 9, 2026)

New page, measured before shipping with `EXPLAIN (ANALYZE, BUFFERS)` on production. Four queries,
run one after another, shared through one 30-minute cache warmed last at process start (§4.2–4.4):

| Query | Plan | Time |
| --- | --- | --- |
| Orders per store-month (six months, `orderDate` bitmap scan) | First draft grouped the full rows: `GroupAggregate` over a 1,498-byte-wide sort, 4.8 MB external merge on disk, 2.1 s. Shipped form narrows the rows in a fenced subquery (`OFFSET 0`): `HashAggregate`, 37 kB, no sort | 0.6 s |
| Lines per store-month (sale orders, six months) | Parallel bitmap scan on `orders_orderDate_idx`, nested loop on `order_items_orderId_idx`, hash aggregate | 2.4 s |
| Last successful run per connection and sync type | Small | — |
| Orders without a customer (all time) | `orders_customerId_idx` serves `IS NULL`; unique-index lookups on customers | 2.0 s |

The planner flattens an unfenced subquery and sorts before projecting, so the narrowing only holds
with the fence; the test asserts it. Nothing on the page queries per visitor.

### `/reports/commercial` (RPT-01b, December 10, 2026)

The monthly commercial pack reads one store-month as nine bounded queries in sequence (contract in
`docs/90-day-program/work-packages/RPT-01.md` §1.4), held per store-month in a keyed cache for 30
minutes with stale-while-revalidate, loaded on first request and not warmed at start. Sync freshness
and the all-time customer backlog come from the data-quality scorecard's cache, read once per pack.
Measured on production with `EXPLAIN (ANALYZE, BUFFERS)` for LifeSupply.ca, October 2026 (679 orders):

| Query | Plan | Time |
| --- | --- | --- |
| Orders pass (fenced, narrowed; sale, excluded, status-id and exception counters) | `orders_orderDate_idx` range scan, 679 rows, index-only `EXISTS` on lines | 81 ms |
| Category mix (recursive walk of 984 categories, 813 lines) | CTE over `categories`, nested loops on `order_items_orderId_idx` and `products_pkey` | 615 ms |
| Lines, top products, customers, open orders, payment methods | Same range scan with joins on primary keys; not measured separately, each is a subset of the two above | — |
| Prior month and same month last year | The orders pass twice more | ~80 ms each |

The Toronto variant of a month (DAT-POL-5) changes only the bounds, not the plan.

### `/marketing/cohorts` (MKT-01, December 10, 2026)

Lifecycle cohorts and the replenishment worklist read two bounded queries per store (24 months of
`orderDate`, sale rule, linked customers only), held per store for 30 minutes with
stale-while-revalidate and not warmed. Measured on production with `EXPLAIN (ANALYZE, BUFFERS)` for
LifeSupply.ca before the page shipped:

| Query | Plan | Time (cold) |
| --- | --- | --- |
| Customers with sale orders in the window (5,798 rows) | `BitmapAnd` of `orders_orderDate_idx` and `orders_storeId_channelId_idx`, hash aggregate, then a primary-key lookup per customer (2.6 s of the total) | 3.6 s |
| Distinct customer-product purchases, window count, repeat pairs only (12,361 distinct, 4,017 kept) | Same bitmap scan, nested loop on `order_items_orderId_idx`, sort in 741 kB, incremental sort | 4.0 s |

Both are one cold load per store per half hour on a page read occasionally; the `(storeId, channelId)`
index from DAT-01g now serves the store filter. A `(storeId, orderDate)` index would remove the
`BitmapAnd` and the customer lookups could become a hash join; both are open items below.

### Orders `deletedAt` (DAT-01q, December 12, 2026)

Production `EXPLAIN (ANALYZE, BUFFERS)`, cold, after the migration and the retirement run:

| Query | Before (no filter) | After (`"deletedAt" IS NULL`) |
| --- | --- | --- |
| Count of all orders (orders page header) | 2.6 s, index-only scan on `orders_exceptionStatus_idx`, 65,091 heap fetches | 5.6 s, sequential scan, 31,628 pages |
| Count of active statuses (operations, dashboard) | 3.9 s, index-only scan on `orders_status_idx`, 57,270 heap fetches | 5.5 s, sequential scan |
| Default orders list, 50 newest | not measured | 0.15 ms, backward scan of `orders_orderDate_idx` with a residual filter |
| Count of order items joined to live orders (sales readiness) | not measured | 24.7 s: nested loop over 96,922 orders, because the planner estimates 484 live rows |

The list keeps its index. The counts lose their index-only scans, but those scans already fetched most rows from the heap because the visibility map is stale (the `VACUUM` item below), so they cost about 2.2 times (all orders) and 1.4 times (active statuses) as much. The join is the real regression: the new column has no statistics until the table is analysed, so the planner treats `"deletedAt" IS NULL` as selective. Running `ANALYZE orders` (statistics only, no vacuum) or the next autoanalyze (`n_mod_since_analyze` 8,351 of about 9,700 needed on December 12) corrects the estimate; re-measure the join afterwards.

**`ANALYZE orders` run, December 12, 2026 (owner's instruction).** A first attempt as a piped one-off job (`job-dcebb62fngtc73cgleig`, 02:46 UTC) reported success and ran nothing, because Render runs a job's command without a shell; `pnpm db:analyze` (PR #339, `scripts/db/analyze-table.ts`) replaced it. Dry run `job-dcebrp59el5s73a6qiig` at 03:23 UTC: never analysed by hand, last automatic analyse December 10 23:53 UTC (before the migration), 8,351 row changes since. Apply `job-dcebsamk1f9s739ogoug`: analysed in 20.7 s; the table's last-analysed time moved to 03:24:05 UTC, which the command checks before it reports success. `pg_stats` now has a row for `deletedAt` (null fraction 0.993), so the planner estimates the live orders correctly. The orders-to-items count, written by hand as an inner join and run cold afterwards: about 9 s on a parallel hash join (8.7 s, and 9.1 s when the reviewer repeated it; two sequential scans, 64,362 pages), against 24.7 s on the nested loop. The application's own form of that count (a Prisma relation filter in the sales-readiness read) was not timed; plain `EXPLAIN` of its likely SQL shows a serial hash join, so the nested loop is gone there too. The same query was not measured before the migration, so about 9 s is the new baseline rather than a proven return to the old figure; it is a whole-table join on this plan either way. Only `orders` was analysed.

## 6. Open items

| Item | Measured | Note |
| --- | --- | --- |
| `/orders` list | 13,528 ms (`?_rsc`, November 5, 20:56 UTC) | Its count and aggregates scan the orders and order-items heaps; the same treatment as the lists above |
| Product detail page | 8,755 ms (one prefetch, November 5, 23:23 UTC) | Not yet examined; it was prefetched from the products list while the customers page loaded |
| `VACUUM (ANALYZE) orders` | 5,208 heap fetches on the open-order count | Owner's decision; see §5 |
| `ANALYZE orders` after the `deletedAt` migration | Planner estimated 484 live orders of 96,922; an orders-to-items join took 24.7 s on a nested loop | DONE December 12, 2026 on the owner's instruction (§5, DAT-01q): about 9 s cold on a hash join afterwards, a new baseline |
| Trigram index for customer search | about 1 s per search | Needs `pg_trgm` and a migration |
| Postgres plan | a tenth of a core, 64 MB of cache | DONE December 28, 2026: raised by the owner to half a core and 1 GB (§2.1) |
| `/operations` counts | 1.2 s a visit on the new plan (December 28, 2026) | Nine order counts, a 2,000-order delay pass and a supplier join on every visit, none shared; the same treatment as the dashboard would take it under half a second |
| `(storeId, orderDate)` index on orders | 3.6 s and 4.0 s cold on the cohort queries, 3.7 s on the candidate-queue pool, 81 ms on the pack's month pass | Added by migration `20261210130000_orders_store_date_index` (DAT-01h, December 10, 2026) and live on production at 04:39 UTC. Re-measured alone after the deploy: the cohort customers query runs an Index Scan on the new index (no `BitmapAnd`) in **3.2 s** cold, from 3.6 s; the candidate-queue pool reads the new index too. The remaining cost is heap reads: 5,782 pages read from disk for 9,071 index hits, a 1.5 kB-wide heap against 64 MB of cache. Warm runs are faster; a narrower heap, more cache (plan) or `VACUUM` are the owner's calls (§6). Two of these queries run at once take 5–6 s each, so the 30-minute caches and the one-at-a-time rule stay |
| Covered single-column indexes | 17 non-unique indexes are the leading column of another index (production, December 11, 2026) | Migration `20261211020000_drop_covered_store_indexes` (DAT-01s) drops five on the BigCommerce tables, about 11 MB, each covered by a DAT-01j store-scoped unique key: `order_shipments(orderId)`, `product_variants(productId)` and `storeId` on products, customers and categories. `order_items(orderId)` stays: it drives the nested loops of the lines, category-mix and cohort queries above, and its covering key is 13 MB against 9.4 MB. The other eleven are 8 to 136 kB each and not worth a migration |
