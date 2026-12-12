# Operations Runbook

**Project:** LifeSupply Command Center
**Audience:** Owner, technical lead, oncall

This is the disaster-recovery + day-to-day operations runbook. Everything
that needs to be done outside the application UI lives here.

---

## 1. Health & monitoring

| Check | URL | What it tells you |
|---|---|---|
| Application health | `/api/health` | DB reachable, OpenAI credential present, high-risk feature-flag posture |
| Audit log | `/admin/audit-logs` | Material actions across the platform |
| Automation runs | `/automation/runs` | Latest supplier-portal workflow runs + statuses |
| Integration sync logs | `/automation` | BigCommerce / QuickBooks import + sync history |

**Probe expectation:** `/api/health` returns `200` for ok / degraded, `503`
for failing. The body is JSON; never assume status code alone.

---

## 2. Kill-switch — disable everything risky

When something is going wrong and you want to stop external writes / AI
mutations / supplier portal access immediately:

1. Sign in as a user with `admin.manage_system_settings`.
2. Go to `/admin/feature-flags`.
3. Click the red **Trip kill-switch** button at the top.
4. Enter a reason (required, audit-logged).
5. Confirm.

This flips OFF, in one transaction:
- `supplier.automation`
- `supplier.order_submit`
- `external.writebacks`
- `quickbooks.writebacks`
- `ai.actions`
- `mailchimp.send`
- `investor.distribution`

Read-only flags are untouched. Re-enabling is per-flag, deliberate.

---

## 3. Database backups

### 3.1 Local development

The Postgres container in `docker-compose.yml` is volume-backed at
`postgres_data`. To take a manual backup:

```sh
docker exec lifesupply_cc_postgres pg_dump -U postgres lifesupply_cc \
  > backup-$(date +%Y%m%d-%H%M).sql
```

### 3.2 Production (managed Postgres)

Use the provider's automated backups. Required posture:
- **Daily snapshot, 7-day point-in-time recovery (PITR), 30-day retention.**
- Restore drills: quarterly. Document drill date + outcome in this runbook.

### 3.3 Restore

```sh
# Stop the app first.
psql -U postgres -d lifesupply_cc < backup-YYYYMMDD-HHMM.sql
# Restart the app and visit /api/health to confirm.
```

---

## 4. Audit log retention

Audit logs are pruned by `runAuditRetention()` (see
`src/server/services/audit-logs/retention.ts`). Default keep-window: **365
days**. Override via `AUDIT_RETENTION_DAYS` env (minimum 30).

**Never-pruned actions** are preserved indefinitely:
- `auth.*`
- `approval.*`
- `financials.*`, `financial_summary.*`, `financial_adjustment.*`
- `report.*`, `investor_update.*`
- `automation.run_*`, `automation.order_*`
- `integration.field_*`, `feature_flag.*`
- `user.created`, `user.password_reset`, `user.suspended`, `user.archived`
- `role.permissions_updated`
- `system_setting.updated`
- `export.*`, `import.*`

### Trigger

Manual: **Admin → Audit Logs → "Run retention" button** in the header.
Scheduled: not yet wired — when the job runner lands (Inngest etc.), call
`runAuditRetention()` once daily.

---

## 5. Migrations

```sh
# Local
pnpm db:migrate

# Production (after CI green-lights the change)
pnpm db:migrate:deploy
```

Rules:
- Migrations must be committed.
- Test in staging first.
- Back up production before any destructive migration.
- Never delete financial / audit / report / AI rows without an explicit
  retention strategy.
- Use expand-contract for high-risk schema changes.

---

## 5.5 Live integrations — credentials cheat sheet

### BigCommerce stores — credentials + store mapping

LifeSupply runs multiple BigCommerce storefronts (LifeSupply.ca,
WellmartMedical.com, and a planned Balkowitsch Worldwide / U.S. store). Each
gets its own `BigCommerce — <name>` connection under **Admin → API &
Integrations**.

For every BigCommerce connection:

1. Set `storeHash` + `apiToken` (per-connection, via the vault).
2. **Map the connection to a Store.** In the connection's **Store mapping**
   panel, pick the matching Store and click **Save mapping**. This is a real
   foreign key — sync no longer guesses the store from the connection's
   display name.
   - The mapping target list only shows Stores whose platform is
     `bigcommerce`. Create the Store first under **Admin → Stores** if it's
     missing (e.g. the Balkowitsch/U.S. store).
   - A connection with a **Not mapped** badge is **skipped** by sync with a
     clear operator message — it will not sync until mapped.

To configure the three stores end to end: create the three `bigcommerce`
Stores (Admin → Stores), set each connection's credentials, then map each
connection to its Store. Confirm each connection shows its Store name (not
"Not mapped") before running a sync.

**Catalog — products / variants / categories (Phase 3C):** the **Products**
page has its own sync buttons (full / incremental) that walk
`/v3/catalog/categories` (hierarchy resolved), `/v3/catalog/brands`, and
`/v3/catalog/products?include=variants`, upserting `Category`, `Product`, and
`ProductVariant`. Local-only fields (featured / rockstar flags) are preserved;
BC-owned catalog fields (name, price, SKU, status, image/description quality
signals) overwrite on sync. Once products are synced, **re-running an order
sync backfills** the `productId` / `productVariantId` links on order items
(Phase 3B). Counts appear in the sync log (`categoriesUpserted`,
`productsScanned`, `variantsUpserted/Deleted`). Since November 11, 2026 a
**full** walk also retires the store's live products it did not return
(`productsRetired` in the sync log metadata; soft delete, audited as
`product.retired_from_store`), refusing when the walk stopped early, fell
short of the store's own total, or would retire more than a fifth of the
catalogue (`retirementNote` says which). The incremental walk never retires,
so run a full walk from the Products page when listings have been deleted in
BigCommerce. See docs/27 §5.5.1.

**Incremental windows (DAT-01a, December 9, 2026):** an incremental run of
any entity starts reading at the `startedAt` of that entity's own last
successful run, minus a five-minute overlap (`sync-watermark.ts`; the sync log
metadata records `sinceSource` as `entity_run` or `none`). The connection's
`lastSuccessfulSyncAt` shown in Admin is display only, never a window: before
this, the three entities shared that field, so daily product incrementals cut
the customers and orders windows to hours. The fix does not recover what was
missed, because the last customers incremental counted as a success with an
hours-wide window; recovery is a customers **full** sync, then the relink job
below. A partial run does not move the watermark.

**Commercial pack (RPT-01b, December 10, 2026):** **Reports → Commercial
pack** (`REPORTS_VIEW`) shows one month's commercial figures per store from
the synced order data, with a consolidated page when the stores share one
currency: sale orders and gross, product and net sales (tax-inclusive, net
being gross minus partial refunds on sale orders), the excluded fully refunded
and cancelled/declined rows, lines ex and inc tax, customers (new versus
returning over linked customers, with the bias stated), top products and
category mix, operational states as at generation, and every figure's basis
(Measured / Derived / Estimated / Missing) and coverage. Accounting, traffic
and marketing figures read "not connected"; nothing is substituted. Months are
UTC until DAT-POL-5; the contract is `docs/90-day-program/work-packages/RPT-01.md`.
Read on request, nine bounded queries in sequence per store-month plus the
data-quality scorecard's cached freshness and backlog, held 30 minutes.
**Filing (RPT-01c, December 10, 2026):** a user with `REPORTS_GENERATE` can
file the pack on screen as a `commercial_pack` report row, with one optional
analyst note; the row starts `generated` with a plain month period (no
`FinancialPeriod` is created; `sourcePeriods` is empty and `periodClosed` null)
and follows the existing approval workflow. The report page shows every figure
with its basis; `REPORTS_EXPORT` downloads the image-free PDF (one page per
store with the statements block) or the XLSX (one row per figure with unit,
currency, basis, coverage and note), both audited. Nothing is sent or
distributed.

**Data quality (DAT-01b, December 9, 2026):** **Admin → Data quality**
(`ADMIN_MANAGE_INTEGRATIONS`) shows, per store and UTC month for the last six
months, how many orders count as sales under the sale rule, what share of them
have a customer and lines, what share of lines link to a product and a variant
and carry a cost above zero, and how many orders BigCommerce holds as Awaiting
Payment, Disputed or Incomplete; above each store, when each sync type last
succeeded, and at the top the orders stored without a customer and how many the
relink job could link now. Read-only. The figures are shared through one
30-minute cache, warmed as the web process starts, so a sync or relink shows up
within half an hour; nothing on the page runs a query per visitor. Months stay
UTC until DAT-POL-5 is decided.

**Reconciliation (Phase 3E):** **Admin → Reconciliation** compares Command
Center totals against BigCommerce source totals per store — lifetime counts
(customers, orders, products — three cheap count calls) plus a 30-day range
walk (order count, revenue, refunds, item units). Since December 10, 2026
(DAT-01e) the run button carries a period picker: **Last 30 days** (the
worker's default) or one of the last twelve calendar months, UTC, inclusive
of both ends; the chosen month's label and bounds are kept on the sync log
(`rangeLabel`, `rangeStart`, `rangeEnd`) and the report shows its range. The
owner records a closed month's result per store in docs/42 §8. Runs execute
on the background worker (`syncType: reconciliation` in the sync log). A gap is
**material** only when it exceeds both an absolute floor and a percentage
threshold (counts: ≥3 and ≥0.5%; money: ≥$25 and ≥0.5% — constants in
`reconciliation-evaluator.ts`); material gaps raise `integration_sync`
Exceptions keyed `reconciliation:<storeId>:<metric>` so repeats group.
Guest-customer counts are informational (BC has no comparable total). Run a
reconciliation after any full sync, and investigate material rows via the
report + exceptions rather than re-syncing blindly.

**Fulfillments + refunds (Phase 3D):** order sync captures payment/refund
reporting fields straight from the order header (`Order.paymentMethod`,
`Order.refundedTotal` — no extra API calls) and refines
payment/fulfillment status from them (a nonzero refund amount forces
refunded / partially_refunded; shipped-item counters upgrade fulfillment).
Shipments (carrier, tracking number/URL, shipped date) are pulled from
`/v2/orders/{id}/shipments` into `OrderShipment` rows — fetched **only for
orders with shipped items**, so unshipped orders cost nothing extra
(`syncShipments: false` disables). Counts appear in the sync log
(`shipmentsUpserted/Deleted/Failed`). Deeper per-transaction gateway detail
is deliberately not synced — header-level payment method + refund totals are
the reporting level; revisit if gateway-level reporting is ever needed.

**Order line items (Phase 3B):** order sync also pulls each order's line items
from `/v2/orders/{id}/products` and upserts `OrderItem` rows (keyed by BC
order-product id, so re-syncs preserve CC-owned cost/margin/supplier fields).
Stale BC items removed upstream are deleted; manually-added items are kept.
Line items link to `Product`/`ProductVariant` once those are synced
(Phase 3C) — until then `productId`/`productVariantId` stay null. This adds
**one API call per order**, so a full sync is much slower than header-only;
counts appear in the sync log (`itemsCreated/Updated/Deleted/Failed`). Callers
can pass `syncItems: false` for a fast header-only run.

**Guest checkouts (Phase 3A):** order sync creates first-class Customer rows
for guest buyers (BigCommerce `customer_id = 0`), keyed by normalized billing
email under `sourceSystem = "bigcommerce_guest"`. A guest whose email matches
an already-synced registered customer is deduped (the order links to the
registered customer; no guest row). Guest counts appear in the order sync log
metadata (`guestsCreated`, `guestOrdersLinked`, `guestOrdersDeduped`,
`guestOrdersNoEmail`). Guests carry `metadata.guest = true`. Note: guest
lifetime-value / order-count rollups are not yet computed (a later sub-phase);
guest identity + order linking are.

**Order channel (DAT-01g, December 10, 2026):** `Order.channelId` records the
BigCommerce `channel_id` an order was placed on (1 is the Stencil storefront;
a Catalyst prelaunch channel has its own id). The order sync writes it for
every order it touches; `pnpm orders:backfill-channel --actor-email <you>`
fills the rest from the payload already stored on each order, as a one-off
job: dry run by default, counts per store, `--apply` writes, and in production
also `--i-understand-this-writes-to-production`. It writes `channelId` on rows
where it is null and nothing else; a payload without a channel stays null,
visibly. On production it rewrites about 96,000 order rows in batches of
5,000, each batch scanning the table, so run it at a quiet hour and expect a
few minutes; the dead tuples it leaves are the usual `VACUUM` question
(docs/44 §6). The sale rule does not read the channel until DAT-POL-8 is
decided (docs/42 §7 D-4).

**Relinking orders stored without a customer (DAT-01a2, December 9, 2026):**
when the order sync finds no Customer row for a registered order's
`customer_id` it stores the order with `customerId = null`, and an order
incremental never revisits it unless BigCommerce modifies the order. Until the
per-entity watermark fix (PR #291) that was the common case, so thousands of
recent orders have no customer. After a customers **full** sync has created the
missing accounts, run `pnpm orders:relink-customers --actor-email <you>` as a
one-off job: it reads each unlinked order's stored payload, links the order to
the registered customer with the same store and BigCommerce id, recomputes
lifetime figures for the affected stores through the shared module (the same
statement every order sync runs at its end), and writes one
`orders.relinked_customers` audit row with counts when something was linked.
Dry run is the default and prints counts by store; `--store <storeId>` limits a
run to one store; `--apply` writes, and in production also needs
`--i-understand-this-writes-to-production`. Guest orders are reported, never
relinked (an unlinked guest order has no billing email); a customer row that
was soft-deleted here is treated as missing. No BigCommerce call is made and no
row is deleted. The planning query is served by `orders_customerId_idx` and
took about two seconds on production. The web process caches the customer
totals and dashboard figures for up to a minute and thirty minutes
respectively, so a screen read straight after the run can still show the old
figures; do not re-run on that evidence.

**Retiring orders the store no longer has (DAT-01q, December 11, 2026; owner
decision DAT-POL-9):** an order sync only ever upserts, so an order deleted in
BigCommerce stays here and keeps counting in lifetime figures (docs/42 §8). The
migration `20261211180000_order_deleted_at` adds `Order.deletedAt`;
`pnpm orders:retire-unreturned` sets it, through
`src/server/services/orders/order-retirement.ts` only. Run it as a one-off job
after the migration is live on web and worker, dry run first:

```
pnpm orders:retire-unreturned
pnpm orders:retire-unreturned --actor-email <you> --apply --i-understand-this-writes-to-production
```

What it does and does not do:
- Candidates are the store's live BigCommerce orders last written before its
  latest successful full orders walk began (the `pnpm orders:survey-unreturned`
  selection). It refuses a store whose walk has failed records, no recorded
  count, or more than a fifth of the live orders absent.
- Before believing any 404, it asks the store for its newest order the walk
  wrote (a positive control). Unless the store returns it with the stored
  creation time, the whole store is refused and the output says why: a
  wrong store hash or endpoint would otherwise answer 404 for every id.
- It asks the store for each candidate by id, one at a time, and retires an
  order only when its own store answers 404 now. Archived, incomplete, still
  listed, a different order under the same id, or an unreadable answer: never.
- At the write it re-checks that the row is live and unchanged since the walk,
  so an order a sync touched meanwhile is left live.
- The row, its items, shipments and customer link are kept. It leaves every
  list, count, sale figure, reconciliation and the scorecard; its own page
  still opens with a "Removed from store" notice. If the store ever returns
  the order, the next order sync clears the mark.
- With `--apply` it recomputes the lifetime figures of the customers linked
  to a retired order, store by store, through the shared recompute. It writes
  one `order.retired_from_store` audit row per order (up to 100, then one
  summary row) and one `orders.retirement_run` row with the counts.
- Output is counts only: per store, by the store's answer and by the sale
  rule. `--store <storeId>` and `--limit <n>` narrow a run.
- Each order's audit row is written as soon as it is retired. If the run
  fails partway, the summary row and the customer recompute still run for
  the orders already retired, and the error is then reported. Those rows are
  no longer candidates, so a re-run picks up only the rest.
- By design it counts the open exceptions that name a retired order and
  leaves them open, so they stay in the exceptions queue until a person
  closes them.

Afterwards, re-run the reconciliation per store: lifetime orders should match
the store, within any orders created or deleted since the walk. The web
process's shared figures catch up within their cache times (up to thirty
minutes for the dashboard).

**Store-scoped keys (DAT-01j, December 10, 2026):** BigCommerce ids are
unique only within a store, and LifeSupply.ca and WellmartMedical.com reuse
them. Until DAT-01j, customers, categories, products and orders were keyed by
`(sourceSystem, sourceId)` alone, so each store's sync overwrote the other's
rows (gap register §2.12). The migration
`20261210140000_store_scoped_source_keys` scopes the keys by `storeId`, or by
the parent row for variants, items and shipments.

Deploying it:

- **Merge in a quiet window, with no sync running.** The migration builds
  seven unique indexes in one transaction at web container start. It reads
  over 700 MB of heap on the production database, and writes to those tables
  wait until it commits, a few minutes. The final index drops take brief
  exclusive locks.
- **If the container dies mid-migration,** the transaction rolls back but
  Prisma records a failed migration, and the next deploy stops with P3009.
  Clear it with a one-off job:

  ```
  pnpm prisma migrate resolve --rolled-back 20261210140000_store_scoped_source_keys
  ```

  Then redeploy.
- **Dispatch no sync until all three of these hold:**
  - `/api/health` on web shows the merge commit;
  - the worker's deploy is live on the same commit;
  - `_prisma_migrations` lists the migration as finished.

  Old worker code upserts against the dropped keys, and new code against keys
  that do not exist yet, so every record would fail.
- **Price write-back stays off** (`pricing.writebacks`) until the repair has
  been checked. Since DAT-01k it refuses a write, audited as
  `pricing.writeback_refused`, when the catalogue row belongs to another
  store or the live SKU differs from the SKU the pricing run recorded
  (`listing_identity_mismatch`), and when either side has no SKU, since
  that listing cannot be confirmed (`listing_identity_unverifiable`).
  Uploaded pricing lists match SKUs within the run's store only.

Repair once it is live, one store at a time or both together:

0. Record, read-only, two things:
   - the consent status, customer type and segment memberships held by
     WellmartMedical.com's registered customer rows;
   - the supplier links, pricing rules and competitor URLs on product
     variants.

   On December 10, no affected Wellmart customer row had a consent status or
   type, and one segment membership existed. These fields belong to the
   Command Center, so no sync rewrites them, and they stay on a row whose
   content the repair replaces.
1. Products full sync, which also walks the full catalogue and retires
   listings the store no longer has.
2. Customers full sync.
3. Orders full sync. It rewrites items and shipments per order and
   recomputes lifetime figures at the end.
4. `pnpm orders:relink-customers` (dry run, then `--apply`).
5. Mailchimp member sync, then rebuild segments before any campaign draft
   uses them.
6. Reconcile a closed month per store and record it in docs/42 §8.

Run each sync as a one-off job:

```
pnpm sync:dispatch --actor-email <you> --sync products --mode full --apply --i-understand-this-writes-to-production
```

A step is done only when its `integration_sync_logs` rows succeed with zero
failed records (the failed counts and error messages are on the same rows). A
run with failures inside it has not repaired those rows.

After the repair, some rows still hold the other store's content, because no
sync revisits them:
- rows whose id the labelled store does not have;
- orders that BigCommerce's listing omits (Incomplete, archived).

Find them by a `metadata.bcSyncedAt` older than the repair run, and review
them before any deletion. Deleting is a separate decision, never part of a
sync.

> Migration note: deployments created before the Phase 2 mapping change are
> auto-backfilled from the old `BigCommerce — <Store name>` naming
> convention, so existing connections keep syncing. Any connection whose name
> didn't match a Store shows **Not mapped** and must be mapped by hand.

### QuickBooks Online read sync (Phase 6)

Read-only — the app NEVER writes to QuickBooks.

1. Create an Intuit app (developer.intuit.com), redirect URI
   `https://<your-domain>/api/auth/quickbooks/callback`.
2. In **Admin → API & Integrations → QuickBooks**, set `clientId`,
   `clientSecret`, `redirectUri`, and `environment` (sandbox/production).
3. Click **Connect QuickBooks** and approve on Intuit's consent screen.
   OAuth tokens (access/refresh/realm) are stored AES-encrypted on the
   connection and rotate automatically on refresh.
4. Click **Sync reports (read-only)** — the worker pulls P&L, balance
   sheet, and A/R–A/P agings for the last 2 monthly periods (auto-created
   as `YYYY-MM`) into consolidated `FinancialSummary` rows
   (`sourceSystem: quickbooks`, `sourceImportId` = sync log, so every
   figure traces to its run). Existing summaries keep their approval
   status — API refresh never re-approves a reviewed period. Per-division
   class mapping remains on the CSV import path for now.

### GA4 daily metric read sync (Phase 6)

1. Create a Google Cloud service account, enable the Analytics Data API,
   and grant the service-account email Viewer access on each GA4 property.
2. Per GA4 connection in **Admin → API & Integrations**, set `propertyId`
   and paste the full `serviceAccountJson` key file.
3. **Map each GA4 property to its Store** (Store mapping panel — GA4
   properties may map to any store, e.g. Amazon). Unmapped properties are
   skipped with a reason.
4. Click **Sync GA4 metrics (30d)** — the worker upserts daily
   `WebsiteMetric` rows (users, sessions, page/product views, add-to-carts,
   checkouts, purchases, revenue, conversion rate) keyed (store, date),
   plus a top source/medium attribution summary stored on the latest day's
   metadata + the sync log.

### Mailchimp campaigns
Configure these via **Admin → API & Integrations → Mailchimp**:
- `apiKey` (secret)
- `serverPrefix` (e.g. `us21`)
- `audienceListId`
- `fromName`
- `fromEmail`

When all five are present + `mailchimp.send` flag is on, the export creates
a Mailchimp segment + draft campaign. Sending is still done from inside
Mailchimp — the application never auto-sends.

### Mailchimp consent + suppression read sync (Phase 4)

**Marketing → Reactivation → "Sync Mailchimp consent"** (or
`POST /api/sync/mailchimp/members`, permission `marketing.sync_mailchimp`)
pulls the audience's members + abuse reports on the background worker.
Read-only toward Mailchimp; only `apiKey` + `serverPrefix` + `audienceListId`
are needed. Effects:

- Every member is mirrored into `MarketingContact` (raw status, tags, merge
  fields, status-changed date).
- Matched customers (by normalized email — registered and guest) get CASL
  evidence fields: `subscribed` → express consent (source `mailchimp`, opt-in
  date); `unsubscribed`/`cleaned` → suppressed with reason + date; abuse
  reports → `complained` (suppression always wins). Archiving a member in
  Mailchimp does NOT change consent.
- Counts land in the sync log; the run itself is audit-logged.

### Campaign Builder (Phase 5)

**Marketing → Campaigns → Campaign Builder** creates the LifeSupply
Customer Reactivation & Replenishment program as a structured record:

- One **program** campaign (type `reactivation_program`) holding the plan —
  objective, data-source/cleanup + consent review, streams, product/offer
  strategy, sequences, calendar, high-value task refs.
- Separated **consumer** and **B2B** email-track campaigns (children of the
  program). Each track carries its own audience + eligibility snapshot and
  goes through the standard approval → flag-gated draft-only Mailchimp
  export individually.
- **High-value accounts** (LTV ≥ $5k) become personal outreach **tasks**
  (capped at 25/run) — never bulk sends.
- **Deep-lapsed** (366–730d) audiences are flagged "consent review
  required"; **dormant** (>730d / never purchased) are never emailed —
  counted in the plan as suppression/research only.
- Streams follow precedence high-value → B2B → recency, and every email
  audience passes the casl-v1 eligibility policy.
- Performance: record metrics manually on any campaign's detail page
  (Performance card) until a Mailchimp metric read-sync exists.

**Eligibility policy (casl-v1)** — enforced by
`services/marketing/marketing-eligibility.ts` and used by reactivation +
campaign drafting: suppressed/pending are never eligible; express consent is
eligible (no expiry); implied consent is eligible inside its window (recorded
expiry, or 24 months after last purchase — CASL existing-business-relationship);
everything else is ineligible. Campaign approval is refused when the draft has
no eligibility snapshot. Run the Mailchimp sync before drafting reactivation
campaigns so suppression is fresh.

### Investor email distribution
Env-only (Resend):
```
RESEND_API_KEY=re_xxxxxxxx
INVESTOR_FROM_EMAIL=team@lifesupply.ca
INVESTOR_FROM_NAME=LifeSupply  # optional, defaults to "LifeSupply"
```

When unset, `releaseInvestorUpdate()` falls back to the stub path so the
workflow remains testable without email infra.

### Supplier portal automation (BBM01) — read-only checks (Phase 7)
1. Configure credentials via **Admin → API & Integrations → Supplier portal**:
   - `username`, `password`, optional `loginUrl` override.
2. Install browsers **on the worker host** (one-time):
   ```sh
   pnpm exec playwright install chromium
   ```
   Checks run in the background worker (`lifesupply-cc-worker`), never in a
   web request — the web process only creates the run and dispatches the
   `supplier/check.requested` Inngest event, so the worker must be up.
3. Set `SUPPLIER_PORTAL_BBM01_URL` to the live BBM01 portal URL. Without
   it, the runner hits the in-repo mock portal at
   `/dev/mock-portals/bbm01/index.html` — only useful in dev. Run detail
   shows `mockPortal: true` in the result so mock captures can't be
   mistaken for live evidence.
4. Enable the `supplier.automation` feature flag (turning it OFF also
   cancels queued checks at pickup — the worker re-checks the flag).
5. Trigger a price / stock / SKU check from `/automation/runs`. Each run
   records per-step output, durable screenshot evidence, comparison flags,
   and any exceptions raised.

**Selector validation against the real portal.** All selectors live in one
map: `BBM01_SELECTORS` in
`src/server/automation/suppliers/best-buy-medical.ts`. To validate:
1. Point `SUPPLIER_PORTAL_BBM01_URL` at the live portal (staging worker).
2. Run a **SKU check** for a known-good mapping — it exercises login,
   search, and result parsing without comparing prices/stock.
3. If a selector no longer matches, the run fails with
   `SelectorNotFoundError` naming the selector key + CSS + stage, captures
   a screenshot of the offending page, and raises a high-severity
   `portal_layout_changed` exception. Fix the entry in `BBM01_SELECTORS`
   and re-run.

**Comparison rules + exceptions.** Live captures are compared to Command
Center records (`src/server/automation/suppliers/comparison.ts`, thresholds
pinned by tests, from docs/10 §8.2): price within 2% = ok, 2–5% = warn
(medium exception), >5% = mismatch (high exception); portal stock is
normalized and contradictions (out-of-stock vs in-stock) are high-severity;
a SKU missing from the portal is always a mismatch. Exceptions dedupe on
`supplier:<code>:<rule>:<sku>` — a repeat finding refreshes the open
exception instead of creating another. Simulated runs (no credentials)
skip comparison entirely rather than comparing a record to itself.

**Evidence.** Screenshots are stored durably in Postgres
(`automation_evidence.data`, sha256-hashed, `storageRef db:<hash>`), viewable
on the run page and served by `/api/automation/evidence/<id>`
(suppliers.view permission). Failure screenshots (login rejected, selector
missing) are preserved too. Payloads over 5 MB keep metadata only. An
S3-style bucket can replace this later without a schema change.

When the live runner can't launch (e.g. chromium binaries missing), the
run is marked failed with a clear `errorSummary` — and an exception — instead
of silently falling back to simulation. **Order submission remains disabled**:
`supplier.order_submit` stays OFF and the submit path still fails fast.

---

## 6. Secrets

- Encrypted credential vault: `/admin/integrations`. AES-256-GCM with
  `MASTER_ENCRYPTION_KEY`.
- Generate the master key:
  ```sh
  openssl rand -base64 32
  ```
- **Never commit `.env`.** `.env.example` is the schema-only template.
- **Never log secrets.** The pino logger redacts a known set of paths
  (see `src/server/logger/index.ts`); add new sensitive keys to that
  list as they appear.

---

## 7. Rollback

If a deploy breaks:
1. Trip the kill-switch (§2) if any high-risk capability is on.
2. Revert the deploy via your hosting provider's redeploy-previous-build.
3. If the migration is the problem: restore the DB from §3.3 *before*
   re-pointing traffic.
4. Open `/api/health` + `/admin/audit-logs` to verify recovery.

For high-risk deploys, prefer feature-flag rollouts so a back-out is a
flag flip rather than a redeploy.

---

## 8. Incident contacts

- Owner: Vid Wadhwani (`vidwadhwani@gmail.com`)
- Tech lead: TBD
- Hosting (DB): Render — managed Postgres, service `lifesupply-cc-db` (`render.yaml`)
- Hosting (web): Render — `lifesupply-cc-web`; worker `lifesupply-cc-worker`; cron `lifesupply-cc-audit-retention`
- Incident owner: TBD
- Incident backup: TBD

Hosting rows were completed on 2026-08-04 (Phase 11A) from the deployment configuration.

**Named incident owner and backup remain outstanding.** This is launch gate `GATE-07` in
`docs/RELEASE_READINESS_STATUS.md` — production is a no-go until they are assigned.

---

## 9. Restore drill log

| Date | Drill | Outcome | Notes |
|---|---|---|---|
| _add first entry after first drill_ | | | |

---

## 9.5 Operations workflows (Phase 8)

### Restoring a listing a Product Studio publish changed (DAT-01n, December 10, 2026)

Six LifeSupply.ca listings received another product's images and description
before store-scoped keys (gap register §2.12). Every publish recorded the
listing as it was beforehand, and `pnpm catalog:restore-studio-listing` puts
it back from that record. Run it as a one-off job, dry run first:

```
pnpm catalog:restore-studio-listing --actor-email <you> --store "LifeSupply.ca" \
  --bigcommerce-id 39656 --bigcommerce-id 42414 --bigcommerce-id 42920 \
  --bigcommerce-id 42933 --bigcommerce-id 42953 --bigcommerce-id 43020
```

The dry run reads each live listing and prints, per listing, the thumbnail
it would restore, the Studio images it would remove and whether the
description goes back. Add `--apply --i-understand-this-writes-to-production`
to write. What the restore does and does not do:
- It needs the publish permission and the three publish flags, like a publish.
- It refuses a listing whose live name differs from the name recorded before
  the publish.
- It removes only images the project uploaded, by their recorded ids.
- It leaves a description that was edited by hand after the publish.
- It never changes the name, price, SKU, stock or visibility.
- Every write gets a publish-log row (`restore: true`) and an audit row.

A listing that more than one project published to is skipped; restore that
one by hand from its publish log.

### Nightly BigCommerce incrementals (DAT-01c, December 10, 2026)

Three Inngest crons in the worker dispatch an incremental sync for every
mapped BigCommerce store:

| Function | Entity | Time (UTC) |
| --- | --- | --- |
| `bc-nightly-products-incremental` | products | 07:10 |
| `bc-nightly-customers-incremental` | customers | 07:40 |
| `bc-nightly-orders-incremental` | orders | 08:10 |

That is 02:10 to 03:10 in Toronto in winter and 03:10 to 04:10 in summer.
The schedule avoids the 03:15 UTC audit-retention job and the six-hourly
delay sweep, and runs products first so order lines can link to them.

How they run:
- Each cron only dispatches, through the same `dispatchBigCommerceSync` the
  Admin buttons use, so every store gets its `IntegrationSyncLog` row, and
  that row is the per-entity watermark the next run reads.
- A store whose run of the same entity is still marked running from the last
  six hours is skipped, with its reason in the audit row.
- Every dispatch writes one `sync.bigcommerce.scheduled_dispatch` audit row
  with no actor, and every run writes its own `sync.bigcommerce.<entity>.incremental`
  outcome row, failed runs included.
- The orders cron first waits for any customers run still marked running,
  checking every 10 minutes for up to 50 minutes, because the orders run reads its
  customer map once at its start. If it gave up waiting, the audit row's
  `note` says "gave up"; the orders stored meanwhile without a customer need
  `pnpm orders:relink-customers`.
- The crons never retry; the next night is the retry. An event that fails to
  send closes its sync-log row as `failed` rather than leaving it running.
- The syncs read from BigCommerce and write only to the Command Center.
- A full and an incremental run of the same entity for the same store never
  run at once (DAT-01r): all six sync functions share one Inngest lock per
  entity and store (`syncLock` in `sync-lock.ts`, environment-scoped). A run
  dispatched while another holds the lock waits in Inngest and starts when
  it finishes; its sync-log row shows `running` from dispatch, so a queued
  row is not a stuck one. Different entities and stores still run together.
  The stuck-sync audit judges rows by age alone and cannot tell a queued
  run from a dead one: before reaping, open the Inngest run list and check
  for a queued or running run of that function and store. Merging a change
  to these locks needs no sync running in `integration_sync_logs` and none
  queued in Inngest, because work queued under the old key keeps it; after
  the deploy, confirm the six functions show the environment-wide key.

Each morning, check `integration_sync_logs` for the night's rows: every
store should show a `success` per entity. A `partial` or `failed` run does not
advance that entity's watermark, so the next night's window grows until a run
succeeds.

Before merging a migration that touches the sync tables, pause the three
functions, or merge outside 06:30 to 09:30 UTC, so no nightly run meets a
half-applied schema (see "Store-scoped keys" above for the rule).

To stop them, pause the three functions in the Inngest dashboard (Functions →
Pause). A pause takes effect at once and stays until someone resumes the
function; confirm after the first deploy that a paused function stays paused. The kill-switch does
not cover them because they write nothing outside the Command Center. To
remove them, revert `src/server/inngest/functions/bigcommerce/nightly-incrementals.ts`
and its registration in `src/worker.ts`.

### Delayed-order sweep
The worker runs `operations-delay-sweep` every 6 hours (also on demand via
the **Run delay sweep now** button on `/operations`, permission
`orders.manage_exceptions`). Rules live in
`src/server/services/operations/delay-rules.ts` (thresholds pinned by
tests): unshipped orders warn at 3 days and are delayed at 7; orders stuck
in `awaiting_human_review` are delayed at 2 days; shipped orders with no
delivered/completed status are delayed 14 days after the latest shipment.

For each delayed order the sweep raises an `order_delay` exception (deduped
per order via recurringKey `order:<id>:delay`) and flags the order —
without overwriting an existing human flag. When an order stops being
delayed, the sweep auto-resolves its own *untouched open* exception (once a
human moves it to investigating/blocked, resolution is theirs) and clears
the order flag only if the sweep set it.

### Exception → task routing
On `/operations/exceptions`, active exceptions can be assigned inline, and
**Create task** turns one exception into an assigned task (priority from
severity, linked entity, sourceType `exception` + sourceId for the audit
trail); the exception moves to `investigating`. Bulk creation is capped at
20 per run and skips closed or already-tasked exceptions, so it can be
re-run safely. Note: `tasks.relatedEntityId` is now a polymorphic
reference (the FK to orders was dropped in the Phase 8 migration);
`createTask` validates the referenced entity exists per type.

### Saved views
`/operations` and `/operations/exceptions` have per-user saved views
(filter the queue, name it, save). Views are plain query-param links stored
in `saved_views` — max 20 per page per user.

### Daily operations summary
The card at the top of `/operations` is deterministic — computed from the
delay rules, the Exception table, and the task queue. No AI is involved.

## 9.6 Forecasting, scenarios, and management reports (Phase 9)

### Forecast scenarios
`/financials/forecasting` (permission `financials.view_detail`; creation
needs `financials.review`) — gated by the **`forecasting.enabled`** feature
flag, which is OFF by default. Baselines extrapolate the longest contiguous
run of consolidated monthly `FinancialSummary` actuals (QBO-synced
`divisionId null` rows preferred, `CONS` division rows as fallback; at
least 3 contiguous months required). Methods: trailing average, linear
trend, seasonal naive (engine in
`src/server/services/financials/forecast-engine.ts`, math pinned by tests).

Scenario overlays: monthly revenue growth, gross-margin delta, supplier
cost increase, reactivation revenue × marketing-ROI multiplier, financing
injection, acquisition revenue. Scenarios are **versioned by name** (saving
again creates v2, v3, …) and every scenario stores its inputs, assumptions,
source periods, QBO data-freshness stamp, and the standing limitations
list. **Forecasts are never actuals** and never write to financial records.

Approval for external use: "Request approval" raises an Approval of type
`forecast`, decided by a `financials.approve` holder in `/approvals`
(approve → scenario `approved`; reject → back to `draft`). CSV export
(`financials.export`) appends assumptions, sources, freshness, and
limitations as footer rows so an exported file can't pass as actuals.

### Board + investor/lender reports
`/reports/new` now offers three types: monthly management (per division),
**board report** (consolidated + revenue trend, capital raises, open
opportunities, high-severity exception count), and **investor & lender
package** (consolidated + trailing-twelve-month figures; internal task
lists stripped). All reports stamp `sourceReferences` (source period +
status, QBO last-sync, `unaudited: true`). Board/investor reports must be
approved (`reports.approve`) before external use — nothing is ever
distributed automatically; investor release remains separately governed by
the `investor.distribution` flag.

## 9.7 AI agent operating layer (Phase 10)

`/ai-analyst/agents` (permission `ai.use`; each agent additionally requires
its own run permission). Six agents: management briefing, fulfillment
exception triage, product & margin, marketing analyst, customer-service
drafting (per order), and governance guardrail review.

**What agents can and cannot do.** Agents read, analyze, draft, classify,
and recommend — nothing else. They have no write tools: every registry tool
is a read-only collector executed server-side before the model call, and a
canary test fails the build if a tool or the runner ever writes to anything
except the `AgentRun`/`AiOutput` records themselves. Turning a
recommendation into a Task is an explicit human click (`tasks.create`),
recorded with `sourceType: ai_recommendation` and a link back to the run.
All prohibited external actions (customer sends, supplier orders, price
changes, QuickBooks entries, investor distribution) keep their existing
approval + feature-flag gates; the `ai.actions` kill switch remains OFF and
unused by this layer because agents initiate no mutations.

**Permissions shape what agents see.** Tool data is collected with the
triggering user's permissions: the dashboard tool applies the same
redaction as the AI analyst, and a missing tool permission SKIPS the tool —
the skip is stored on the run and surfaced as a limitation, never silently
widened. Customer/marketing tools return aggregates only (no contact PII);
the service-draft tool exposes the customer's first name only.

**Prompt injection defense** (docs/09 §18): all tool data is fenced in
`<<<BEGIN/END UNTRUSTED DATA>>>` markers with lookalike sequences defused,
and every agent system prompt instructs the model to treat fenced content
strictly as data. Output must match the shared structured envelope
(summary/findings/recommendations/assumptions/limitations/confidence),
enforced by zod — non-conforming output fails the run rather than flowing
onward.

**Reviewing runs.** Every run stores tools used, skips, source references,
the validated output, and the linked `ai_outputs` row (model, tokens).
Audit actions: `agent.run_started/succeeded/failed`,
`agent.recommendation_accepted`. Prompt templates are the `agent_*` keys in
the builtin template registry (DB rows override builtins per the normal
template versioning).

**AI output review** (`/ai-analyst/outputs`): every AI generation — agents,
briefings, analyst Q&A, drafts — is listed with module/status filters.
Viewing needs `ai.view_logs`; decisions need `ai.approve_output`.
Transitions: generated → reviewed/approved/rejected → archived; rejection
requires a reason; approval stamps approver + timestamp; everything is
audited (`ai_output.<decision>`). Approve AI content here before any
external use.

**Accounting Close Assistant** is the seventh agent: reads the latest
month's close checklist, pending adjustments, and budget variance
(`financials.view_detail`); drafts close commentary and follow-ups but
never records or modifies financial data.

## 10. Background worker — stalled sync jobs

BigCommerce customer/order sync runs on the **`lifesupply-cc-worker`**
Render service (start command `pnpm worker`, code at `src/worker.ts`). It
connects OUT to Inngest via Connect — no inbound URL. The web service
publishes events (`bc/sync.*`); the worker processes them and moves each
`IntegrationSyncLog` from `running` to `success` / `partial` / `failed`.

**Symptom: a sync log sits in `running` and never finishes.**

Triage in order:

1. **Is the worker up?** Render → `lifesupply-cc-worker` → Logs. A healthy
   worker prints `[worker] connected to Inngest, awaiting work…` and stays
   running. If it's crash-looping, read the Deploy/Logs tab for the error.
2. **Did the event reach Inngest?** https://app.inngest.com → **Runs**. If
   the run is absent, the web service never published it — check that
   `INNGEST_EVENT_KEY` on `lifesupply-cc-web` matches the worker's.
3. **Did the run fail inside the worker?** If the Inngest run shows an
   error:
   - `missing storeHash or apiToken` → the worker's
     `MASTER_ENCRYPTION_KEY` does not match the web service's, so vault
     decryption fails. Copy the exact web value onto the worker.
   - DB errors → confirm `DATABASE_URL` / `DIRECT_URL` are set on the
     worker.
4. **Restart** the worker (Render → Manual Deploy → "Clear build cache &
   deploy" is not needed; a plain restart re-establishes the Connect
   session). In-flight Inngest runs retry automatically.

**Clearing a stuck log after the cause is fixed:** use the **Automation
Center stuck-sync card** (Phase 11D): any log still `running` after 6 hours
appears there, and "Mark stuck syncs failed" dispositions them with an
audit row (`sync.stuck_runs_reaped`) — no SQL needed. This is the GATE-02
evidence path; see `docs/23_INTEGRATION_CERTIFICATION_WORKBOOK.md` §8.

SQL fallback if the UI is unreachable (same effect, but not audit-logged):

```sql
UPDATE integration_sync_logs
SET status = 'failed', "completedAt" = now(),
    "errorSummary" = 'manually closed — worker outage'
WHERE status = 'running' AND "startedAt" < now() - interval '6 hours';
```

Full worker + Inngest deployment setup lives in
`docs/DEPLOYMENT_RENDER.md` §2.5.

### Refresh planner statistics for a table (`pnpm db:analyze`)

Use after a migration adds a column to a large table, or when `EXPLAIN` shows row estimates far from the actual counts. A new column has no statistics until its table is analysed; after the `Order.deletedAt` migration the planner estimated a few hundred live orders of about 97,000 and chose a nested loop for an orders-to-items join (docs/44 §5).

- `pnpm db:analyze --table orders` is a dry run: it prints when the table was last analysed and how many row changes it has seen since.
- `pnpm db:analyze --table orders --apply --i-understand-this-writes-to-production` runs `ANALYZE` on that table and prints the state again. It changes no row, does not block reads or writes, and is not a vacuum.
- Tables allowed: `orders`, `order_items`, `customers`, `products`.
- Run it as a Render one-off job, on the owner's instruction, for the table the owner named, outside the nightly window (06:30 to 09:30 UTC), and only after the merge that carries the script is live on the web service. Do not run it while a deploy whose migration touches the same table is in progress.
- Run the dry run first. If its "automatic" time is later than the migration, autoanalyze has already done the work and the apply is unnecessary.
- An applied run exits with an error unless the table's last-analysed time moved forward: the database answers `ANALYZE` with success even when it skipped the table. Expect seconds to tens of seconds, longer if a sync is running. Render runs a job's command without a shell, so a piped command such as `echo ... | prisma db execute --stdin` prints its text and reports success without running anything: use this command.
- Afterwards, re-run the `EXPLAIN (ANALYZE, BUFFERS)` that showed the problem and record the result in docs/44.

