# 48 — Product Intelligence: profitability, marketing return and the data plan

**Status:** PI-01 coded and verified locally on December 30, 2026 (owner's request of the same day).
Reads only. PI-02 to PI-05 are not started. No advertising data is connected.
**Companion:** `docs/47_PRODUCT_INTELLIGENCE.md` (the screen as built in phases 1 and 2).
**Continued in:** `docs/49_MARKETING_INTELLIGENCE_PLAN.md` (owner's brief of December 31, 2026):
PI-02 to PI-05 are carried on there as MI-01 to MI-05, with the Marketing Intelligence screen.

The owner asked for Product Intelligence to become the product-level commercial decision hub,
bringing together sales, profitability, pricing, inventory, suppliers, customers and marketing
performance, including ACoS, ROAS, TACoS and contribution after advertising. The full development
prompt sets five stages. This document records the baseline review, what PI-01 built, the metric
contract, the data plan for Deep (the marketing manager), the open decisions and the next work
package.

| Stage | Scope | Status |
|---|---|---|
| PI-01 Commercial foundation | Metric contract, profitability view, unavailable states, source status | CODED, VERIFIED (local checks and tests) |
| PI-02 Marketing data foundation | Normalised advertising facts, product mapping, imports or connectors, reconciliation | BLOCKED on access (§4) |
| PI-03 Marketing and funnel intelligence | Paid KPIs per product and category, GA4 items, marketing exceptions | Waits on PI-02 and ANL-02 |
| PI-04 Decision workflows | Opportunity worklist, tasks through the existing workflow, intervention history | Not started |
| PI-05 Operational validation | Approved actual-data imports, reconciliation, UAT | Not started |

## 1. Baseline review (December 30, 2026)

What the screen already did, verified in the code and against production before this work:

| Requested capability | State before PI-01 |
|---|---|
| Sales, units, trend per product, store and period | Built. Shared sale rule, line coverage shown |
| Product and category views, Costs to find, Product Studio links | Built |
| Classifications with rules shown and a recommended action | Built (eleven) |
| Gross profit and margin | Built as an estimate at current cost, about 35% of sales covered (supplier sheets) |
| Pricing against the market | Built for products with Studio research in CAD |
| Repeat purchase | Built (registered buyers) |
| Permissions | `products.view` for the screen, `pricing.view` for costs, margins and market prices |
| Net product sales | Missing: line sales before order discounts and partial refunds, labelled "revenue" |
| Historical cost of goods | Missing: 4 of 2,876 recent lines carry an order cost; not used |
| Direct selling costs | Missing: no fulfilment, freight, payment or marketplace costs in the system |
| Advertising spend, attributed sales, ACoS, ROAS, TACoS | Missing: no advertising source; the `Campaign` and `CampaignMetrics` models are email campaigns and are not reused for paid media |
| Product traffic and conversion | Missing: GA4 holds store-level days only, the latest from May 10, 2026 (stale) |
| Stock and lead times | Not usable: the stores are fulfilled by suppliers; about 30 products carry stock |
| Product page intelligence card | Built (phase 2) |

Two defects found in the review and fixed in PI-01:

1. **Averaged variant costs.** The store's own cost was the average of its variants' costs whenever
   every priced variant had one. A unit and a case at different costs averaged into a cost that
   belongs to neither, multiplied by units sold. Now the store cost is used only when the variants
   agree (`storeCostOf` in `classify.ts`); otherwise the product falls through to the supplier sheet
   or to unknown.
2. **"Revenue" was gross.** The figure is line sales before order-level discounts and partial
   refunds. It is now labelled gross product sales, and net product sales say what is not yet
   deducted.

Measured on production for the last 90 days: order discounts and coupons together are 0.23% of
LifeSupply.ca's subtotal (67 orders carried a coupon, 4 a discount) and partial refunds 0.39% of its
order totals (7 orders); WellmartMedical.com had none. Coupons are not in the stored discount total:
BigCommerce sends them in `coupon_discount`, which the order mapper does not store, so they are read
from the stored payload, as the purchase reconciliation already does. A first measurement without
them (0.14%, 4 orders) understated the discounts; the review caught it.

Three further corrections from the review of PI-01:

3. **Variants at different store costs** now block the supplier sheet fallback as well
   (`variantCostsDisagree`): a sheet line may be one pack size's, and applying it to every unit sold,
   cases included, overstates the margin. Such products move to "Cost unknown" and Costs to find, so
   cost coverage can fall slightly.
4. **A store never synced** shows its sales as not connected, not as $0; a sync more than two days
   old makes them an estimate that says so.
5. **GA4 status** ignores rows written before the store's first GA4 sync, which are seed.

## 2. What PI-01 built

| Piece | Where |
|---|---|
| The metric contract: every formula, the Figure type, display, the dictionary and audiences | `src/server/services/product-intelligence/metrics.ts` |
| The contract applied to today's data, and the source statuses | `.../product-intelligence/economics.ts` |
| What each reader may see: views, tiles, definitions, sources | `.../product-intelligence/access.ts` |
| Order discounts, partial refunds and order-line cost coverage read per period | `.../product-intelligence/index.ts` (`readDeductions`, `readQuality`) |
| Store cost only when variants agree | `classify.ts` (`storeCostOf`) |
| Economics panel, Profitability view, Data sources, Metric definitions | `src/app/(dashboard)/products/intelligence/page.tsx` |
| Tests: the prompt's §4.4 fixture, aggregate ratios, the §4.3 table, permissions | `metrics.test.ts`, `access.test.ts`, `product-intelligence.test.ts` |

On the screen:

- **Tiles:** "Gross product sales" (renamed from product revenue) and "Gross profit (current-cost
  est.)", then net product sales, contribution before advertising and the break-even ROAS floor.
- **Advertising:** a single line saying advertising is not connected and naming the figures that will
  appear (spend, attributed sales, ACoS, ROAS, TACoS, net sales per ad dollar, contribution after
  advertising and its margin). Once a source supplies figures they show as tiles.
- **Profitability view** (`pricing.view`): products with a known current cost, sorted by gross
  profit, margin or sales, with unit cost and source (draft marked), gross profit, margin and the
  break-even ROAS floor. A large seller losing money sorts apart from a smaller one earning well.
  Products with no cost are counted and sent to Costs to find, never ranked.
- **Data sources:** each source's state (connected, partial, stale, not connected) and what it
  provides. Cost sources show only to pricing readers.
- **Metric definitions:** each formula the reader may see.

Nothing else changed: the classifications, thresholds, existing views, filters, links and the cache
are as before. No migration, no new table, no external call. The economics add one query per load,
served by `orders_storeId_orderDate_idx` (25 ms for LifeSupply.ca's 90 days on production; about
0.7 s for 365 days cold, as it reads each order's stored payload for its coupon), and one indexed
lookup.

## 3. The metric contract

Every figure is a value, actual or estimate, with the share of its scope it covers and its
qualifications; or unavailable, with a reason: not connected, unknown (missing), N/A (no
denominator), not attainable (break-even at a margin at or below zero), or needs evidence (a
controlled test). The rules:

- **Missing is never zero.** An unavailable input makes an unavailable result for the same reason.
  The screen shows the reason, never a number, in a neutral tone.
- **A confirmed zero is a zero.** Spend with no attributed sales is ROAS 0x and has no ACoS; no spend
  with attributed sales is ACoS 0% and has no ROAS; both zero is N/A; spend with no sales has no
  TACoS; no spend with sales is TACoS 0%.
- **Ratios from totals.** Product A spending $100 for $1,000 and B $900 for $900 give ROAS 1.90x and
  ACoS 52.63%, not the 5.5x average. Tested.
- **Estimates travel.** A current-cost gross profit stays an estimate in everything computed from it,
  at the least coverage of its inputs.
- **Attribution is not sales.** A platform's attributed sales are its own claim and are never added
  to sales or to another platform's claim. Consolidated attribution is unavailable without an
  approved de-duplication policy.
- **Not ROAS, not ROI.** Net sales per ad dollar is labelled blended and never ROAS. Contribution
  after advertising is not net income or incremental return. Incremental marketing ROI needs a
  controlled test and is otherwise unavailable.

The definitions are in `METRICS` in `metrics.ts` and on the screen, and match the development
prompt's §4.1. Today's data basis:

| Metric | Today |
|---|---|
| Gross product sales | Actual: sale-eligible line sales before tax, live listings |
| Net product sales | Gross sales; an estimate while order discounts, coupons or partial refunds are not deducted (no allocation approved; counted store-wide) |
| Gross profit, margin | Estimate at current cost, over the costed sales only, with coverage |
| Contribution before advertising | Not connected: direct selling costs |
| Break-even ROAS (floor) | Estimate, 1 ÷ gross margin. Direct costs can only raise the true break-even, so it is labelled a floor |
| Advertising metrics | Not connected |
| New-customer CAC, incremental ROI | Unavailable |

**Who sees what.** `products.view` sees sales. `pricing.view` adds gross profit, margin, contribution
before advertising and break-even. `marketing.view` adds the advertising figures. Contribution after
advertising and its margin need both. Among the seeded roles, the Marketing Manager has
`marketing.view` without `pricing.view`, so they would see ACoS, ROAS and TACoS but not break-even or
contribution (decision D-5).

## 4. What we need from Deep

To be requested by the owner. No password or token goes in chat, email, a pull request or this
repository: access is granted to a named LifeSupply account, or by OAuth consent inside the Command
Center once a connector exists, read-only.

### 4.1 Connections and access

| # | Platform | What to grant | Why |
|---|---|---|---|
| 1 | Google Ads | Read-only access for a LifeSupply Google account to each account that advertises LifeSupply.ca or WellmartMedical.com. Also the manager (MCC) account if one is used. And the customer id of each account, with the store it serves | Spend, clicks, impressions, conversions and conversion value by campaign and by product item |
| 2 | Google Ads API | Whether LifeSupply holds a developer token. If not, consent to apply for one (basic access) under a LifeSupply manager account | The connector needs it; until then a scheduled report export can stand in |
| 3 | Microsoft Advertising | Read-only (Viewer) user for the same LifeSupply account on each account, with the account ids and the store each serves | The same for Bing |
| 4 | Google Merchant Center | Read-only user on each Merchant Center account, with the account id and the store and country each feeds | Item ids in the feed, to match advertised items to products; disapprovals and availability |
| 5 | GA4 | Viewer on each property, with the property id per store. Also whether ecommerce item events (view_item, add_to_cart, purchase with items) are tagged | Product views, cart adds and purchases (ANL-02) |
| 6 | Amazon Ads / Seller Central | Only if Amazon is to be included: the account, marketplace and currency. Deferred until the owner decides (D-7) | TACoS on Amazon |

### 4.2 Data fields

From each advertising platform, daily, by account, in the account's currency and time zone:

- Date, account id, campaign id and name, campaign type (Search, Shopping, Performance Max, Display,
  remarketing), ad group id.
- Impressions, clicks, cost (spend), conversions (purchases only, named), conversion value.
- For Shopping and Performance Max: the same at product item level, with the item id, offer id and
  the feed label.
- The conversion actions counted as purchases, their attribution model and window, and whether
  conversion value is gross or net of tax and shipping.
- Account currency, time zone, and whether spend is before or after tax and credits.

From Merchant Center: offer id, item id, product title, the store's SKU or product id as sent in the
feed (`id`, `item_group_id`, `mpn`, `gtin`), destination country, availability and item status.

### 4.3 Information and answers

1. Which accounts serve which store, and does any account serve both? Are any shared with U.S.
   operations?
2. Does the Shopping feed's item id carry the BigCommerce product or variant id, or the SKU? An
   example row per store, with any costs removed.
3. Which conversion actions count as a purchase, and is the purchase event de-duplicated with GA4 or
   imported from it?
4. Agency or management fees and creative costs: their amounts by month, kept apart from media spend.
5. Historical spend available: how far back, and can a monthly export by campaign and by item be
   provided for the last 12 months as a first import?
6. Branded versus non-branded: is there a naming convention that separates them?
7. Which campaigns advertise products the supplier no longer lists, or hidden listings? (The two
   stores keep their off-list listings for now; see `docs/46`.)
8. Deep's own reading of current performance and targets: target ROAS or ACoS by campaign type, if any.

From finance, not Deep: direct selling costs by month and store (payment processing fees, shipping
paid to carriers or suppliers, marketplace fees). These make contribution computable.

## 5. Open decisions

D-1 to D-7 were decided on January 1, 2027, under the owner's delegation: see docs/49 §5a. The
"Default" column below is what applied until then.

| # | Decision | Owner | Default until decided |
|---|---|---|---|
| D-1 | How order discounts and partial refunds are allocated to products (pro rata by line subtotal; refunds carry tax and shipping) | Owner / finance | Not deducted; net sales marked an estimate saying so |
| D-2 | Whether current cost may stand in for historical cost of goods for management figures | Owner / finance | Shown only as "current-cost estimate" |
| D-3 | Direct selling cost source and allocation per product | Finance | Contribution unavailable |
| D-4 | Attribution: which platform's model counts, and no consolidated attribution without a policy | Owner | Platform-specific only |
| D-5 | Whether marketing readers (Deep) may see break-even ROAS and contribution, which reveal margin | Owner | No: they need `pricing.view` |
| D-6 | Thresholds for advertising classifications (spend without sales after N days, below break-even) | Owner | Not built |
| D-7 | Whether Amazon and U.S. operations are in scope, and an FX policy before any CAD and USD figure is combined | Owner | Out of scope; never combined |

## 6. PI-02 proposal (not built)

PI-02 starts once item 1 or 3 of §4.1 is granted, or Deep provides a sanitised export for one
month.

1. **An additive migration**, reviewed before it runs: `ad_accounts` (platform, external account id,
   store, currency, time zone); `ad_performance_daily` (account, date, report grain campaign or
   item, campaign id and type, item id, impressions, clicks, spend, conversions, conversion value,
   attribution model and window, import run, retrieved at; unique on account, date, grain, campaign
   and item, so a rerun replaces rather than adds); `ad_item_mappings` (store, platform item or offer
   id, product and variant, how matched, reviewed by; ambiguous and unmapped kept as such). Imports
   are recorded through the existing `IntegrationSyncLog`.
2. **A CSV import first**, through the existing upload pattern: header mapping, date range,
   currency, duplicate and total checks, a preview, and a person's confirmation before anything is
   stored. No live figures in the repository.
3. **Then read-only connectors** for Google Ads and Microsoft Advertising under the existing
   credential handling, on a daily schedule in the worker, refreshing a trailing attribution window
   idempotently.
4. **The screen:** `storeEconomics` already takes advertising figures (tested): spend not mapped to a
   product stays in an unallocated bucket and is never spread across products; campaign-level spend
   is never summed with item-level spend. Scope to settle then: contribution after advertising
   subtracts store-wide spend from the costed products' contribution, and TACoS divides by live
   listings' sales; both must use matching scopes once spend exists.
5. **Reconciliation:** one month's normalised totals against the platform's own report before any
   figure is used.

## 7. How to use the screen today

- **Management:** start on Profitability, sorted by gross profit. Every margin is at current cost and
  covers only costed products, as the Data sources line says. Use Costs to find to widen coverage.
- **Deep:** advertising figures are not there yet. Once PI-02 lands, ACoS, ROAS and TACoS appear per
  store and then per product, each platform on its own basis. The break-even ROAS floor (pricing
  readers) is the least return at which a product's ads stop losing money before direct costs.
- **Everyone:** a grey "not connected", "unknown" or "N/A" means the figure cannot be known yet, not
  that it is zero.

## 8. Verification record (PI-01)

- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` and `pnpm build` passed on the
  branch.
- The deductions query: `EXPLAIN ANALYZE` on production (read-only), an index scan on
  `orders_storeId_orderDate_idx`.
- Independent review (approve with fixes): the coupon blocker, the never-synced store, the
  deduction notes on margins, behaviour-level permission tests, the estimate and coverage rules,
  the line-join guard, the pack-size fallback and nits N1 to N4 and N6 were fixed; the five mutations
  the review found surviving (estimate and coverage rules, the profitability gate, the view list, the
  break-even basis) and the coupon and pack-size fixes each now fail the tests when undone.
- The page was opened locally at 1440 px and 390 px with no horizontal page overflow. The local
  database holds no non-seed orders, so populated rows were not seen there; the figures are covered
  by the unit tests, which use synthetic data only.
- No write to any store, platform, supplier system or production database.
