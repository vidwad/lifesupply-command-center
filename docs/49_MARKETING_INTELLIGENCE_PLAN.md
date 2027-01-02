# 49 — Marketing Intelligence and product profitability: gap plan and stages

**Status:** MI-00 (this plan and the metric additions) coded and verified locally on December 31,
2026, at the owner's instruction of the same day. Nothing is connected to an advertising, search or
feed source. **Companions:** `docs/48_PRODUCT_INTELLIGENCE_MARKETING_ROI_PLAN.md` (PI-01 and the
data plan for Deep), `docs/47_PRODUCT_INTELLIGENCE.md` (the screen as built).

The owner's brief of December 31, 2026 asks for a Marketing Intelligence screen under Marketing and
a stronger Product Intelligence screen, on one shared data model, so management can see whether
marketing produces profitable growth, down to campaign and, where the source allows, product. It
extends docs/48's five stages rather than replacing them: PI-02 to PI-05 become MI-01 to MI-05 below.

The brief's revenue and return figures are management targets, not measured performance. They are
kept out of this repository, which is public, and will be entered as effective-dated targets in the
Command Center once the target table exists (MI-01).

## 1. What exists today (verified December 31, 2026)

Checked in the code and, read-only, in production.

| Area | State | Where |
|---|---|---|
| Metric contract (Figure type, actual/estimate, coverage, unavailable reasons, ratios from totals, audiences) | Built, tested (PI-01) | `services/product-intelligence/metrics.ts` |
| Store economics, source statuses, reader permissions | Built; takes advertising figures but none are passed | `economics.ts`, `access.ts` |
| Product Intelligence screen: classifications, profitability, market price, repeat purchase, costs to find | Built | `app/(dashboard)/products/intelligence/page.tsx` |
| Sales, orders, lines under one sale rule, store-scoped keys, retired orders excluded | Built | `services/orders/sale-rule.ts` and DAT-01 work |
| Order discounts, coupons, partial refunds | Measured per period, not allocated to products (D-1) | `product-intelligence/index.ts` |
| Product cost | About 35% of recent sales costed (supplier sheets; the store holds almost none) | `classify.ts`, docs/47 §2 |
| Historical cost of goods | Not held (4 of 2,876 recent lines carry an order cost) | docs/48 §1 |
| Direct selling costs | Not held | docs/48 D-3 |
| Advertising (Google Ads, Microsoft Ads) | **Not connected.** No table, no import | — |
| GA4 | **Stale:** 30 store-level days per store, the latest May 10, 2026; no GA4 connection in production; the sync runs on an event only, with no schedule | `integrations/ga4/`, `website_metrics` |
| GA4 purchase reconciliation | Built (transaction id to order) | `services/analytics/purchase-reconciliation*.ts` |
| Search Console, Merchant Center | Not connected | — |
| Email campaigns and metrics (Mailchimp) | Built; these are email, not paid media, and are not reused for ads | `services/marketing/campaign*.ts` |
| Lifecycle cohorts, replenishment drafts, consent and suppression | Built, no-send canaries | `services/marketing/cohorts/`, `replenishment-drafts/` |
| Tasks and approvals | Built (`Task` with polymorphic related entity, `Approval`) | `services/tasks`, `services/approvals` |
| Financial budgets | Built for finance (`Budget`, `BudgetLine`); not marketing budgets | `services/finance/budgets.ts` |
| CSV writers | Since January 1, 2027 every CSV the application writes (the shared serializer, the BigCommerce customer export and the forecast footer) goes through `src/lib/csv-cell.ts`: a cell starting with `=`, `+`, `-`, `@`, a tab or a carriage return is written with a leading apostrophe, numbers and numeric text excepted, and a cell holding a comma, semicolon, quote or line break is quoted. XLSX exports write text as text | `lib/csv-cell.ts`, `services/exports/csv.ts` |
| Spreadsheet upload: parse, stored draft, review, approve | Built for supplier sheets (reusable pattern) | `services/pricing/supplier-price-update/` |
| Exchange rates | Bank of Canada USD/CAD stored daily since 2026-12-31 (display conversion only; no finance-approved consolidation policy) | `services/fx/` |
| Stores | LifeSupply.ca and WellmartMedical.com (BigCommerce, CAD); Balkowitsch Worldwide (Amazon US) exists with no orders or connection | `stores` |

The December 30 review's findings still hold: no advertising data reaches the store economics, GA4
is aggregate-only and stale, cost coverage is about a third of sales, and there is no marketing
spend pipeline.

## 2. Gap matrix against the brief

| Brief section | Gap | Stage |
|---|---|---|
| §6 metric dictionary | Target ACoS and ROAS, contribution after all marketing, marketing cost ratio, a mixed-currency guard, the brief's worked examples as tests | **MI-00, done** |
| §8 data model | Ad accounts per store, campaign dimension, campaign-day facts, conversion-action facts, advertised-item facts, item mapping registry, marketing targets and budgets, other marketing expenses, import runs | MI-01 |
| §7.2 imports | Validated CSV import of a platform export: header mapping, preview, duplicate and total checks, a person's confirmation, reversible batch | MI-01 |
| §4.H Data Health | One panel per store and source: state, first and last date, last run, rows, rejects, unmatched, stale threshold | MI-01 |
| §3.1 screen | `/marketing/intelligence` with Overview, Channels and Campaigns, Data Health first; every figure from the shared library with its status | MI-01 (states only), MI-02 (figures once data is imported) |
| §7 connectors | Google Ads and Microsoft Advertising read-only connectors behind one provider interface, daily, trailing attribution window, idempotent | MI-02 (needs access, docs/48 §4.1) |
| §9.2 reconciliation | One baseline month: provider spend and conversions against the provider's own report; BigCommerce net sales against the baseline | MI-02 |
| §4.E, §7 GA4, Search Console, Merchant Center | GA4 refresh with items and transactions, Search Console facts, Merchant Center offer and issue history | MI-03 (needs access) |
| §5 Product Intelligence | Paid figures per product at valid grain, tiers A to E with approval, readiness, product drawer | MI-03, MI-04 |
| §4.D customers | New and returning customers, cohorts by first order, repeat rates, observed lifetime revenue | MI-03 (reuses cohorts) |
| §4.F budget and ROI | Editable budgets and targets, expenses, pacing | MI-01 tables, MI-04 screen |
| §4.G actions | Worklist on the existing `Task` model, rules with thresholds and cooldown | MI-04 |
| §11 exports | Filtered CSVs through `exports/csv.ts`, whose cells are guarded against formula injection (done January 1, 2027, with tests): campaign names from ad platforms are untrusted text | MI-04 |
| §12 Phase 5 | UAT with Vid, Deep and Tyler; finance approval of definitions and the baseline | MI-05 |

## 3. Stages

Each stage is one or more pull requests, reviewed independently, merged after green CI.

- **MI-00 Plan and metric foundation (done).** This document; `targetAcos`, `targetRoas`,
  `contributionAfterMarketing`, `marketingCostRatio`, `sumInOneCurrency` and their dictionary
  entries in `metrics.ts`; `metrics-fixtures.test.ts` runs the brief's §6 examples 1 to 7. No
  migration, no screen change.
- **MI-01 Marketing data foundation.** An additive migration (the entities of §4 below), a CSV
  import of Google Ads and Microsoft Advertising campaign-day exports with preview and confirmation,
  new permissions, the Marketing Intelligence route with Overview, Channels and Campaigns and Data
  Health showing honest states ("not connected", "no import yet"), and targets held as
  effective-dated configuration. Synthetic fixtures only in tests; no live figure in the
  repository.
- **MI-02 Paid media pilot and baseline reconciliation.** The first real import or connector for
  LifeSupply.ca, one reconciled month, then twelve months. Gate: a rerun adds nothing, totals match
  the platform's own report or the difference is explained.
- **MI-03 GA4, feed, search, product economics.** GA4 items and transactions, Search Console,
  Merchant Center, item mapping review queue, paid figures in Product Intelligence at valid grain,
  customers and retention.
- **MI-04 Screens, budgets, tiers, actions, exports.** Budget and ROI, tiers with approval, the
  worklist, exports, executive dashboard links.
- **MI-05 Acceptance.** UAT, finance approval of definitions and the baseline, runbook.

## 4. Proposed MI-01 data model (additive)

| Table | Grain and key |
|---|---|
| `ad_accounts` | Store × platform × external account id; currency, time zone, effective dates; unique on platform and external id |
| `ad_campaigns` | Account × external campaign id; name, type, status, brand/non-brand and tier labels (explicitly unknown allowed) |
| `ad_campaign_daily` | Account × campaign × date (account time zone); spend, impressions, clicks; import run; unique on account, campaign, date, so a rerun replaces |
| `ad_conversion_daily` | Account × campaign × date × conversion action × attribution model and window; conversions (fractional kept), value; spend is never repeated here |
| `ad_item_daily` | Account × campaign × date × item/offer id; a separate grain, never summed with campaign facts |
| `ad_item_mappings` | Store × platform × item/offer id → product and variant; method, confidence, reviewer, effective dates; ambiguous and unmapped kept |
| `marketing_targets` | Store × scope × period × metric; value, currency, version, effective dates, owner, comment; history kept |
| `marketing_expenses` | Store × period × category (agency, creative, tools, other); amount, currency, whether media is included, allocation status |
| `marketing_import_runs` | Source, store, file name and checksum, date range, rows read, stored, rejected, duplicates, confirmed by, reversed at |

Amounts in their source currency at source precision (`Decimal`); no CAD and USD total without a
finance-approved policy (D-7). Other marketing expenses tell "none entered" (unknown, so contribution
after marketing is unavailable) apart from "confirmed none for the period" (a zero), which a person
records explicitly. Every figure on the screen carries its source, period, currency,
grain and last update.

## 5. Decisions needed

Carried from docs/48 §5 (D-1 to D-7), plus the four below. **All were decided on January 1, 2027: D-8 by the owner, the rest under the owner's delegation (§5a).**

| # | Decision | Default until decided |
|---|---|---|
| D-8 | Whether pull requests carrying an additive migration may be merged, which applies the migration on production at deploy. The brief asks for no production migration without explicit approval; the earlier standing instruction merged migrations | **Decided by the owner, January 1, 2027: approved for MI-01; MI-01 merged (PRs #413, #412).** Later migrations still need the owner's word |
| D-9 | Who holds the new permissions (marketing intelligence view, advertising metrics view, budget and target manage, tier and action manage, marketing exports); in particular whether Deep sees contribution and break-even (D-5) | Added to Super Admin and Admin only; the owner assigns others |
| D-10 | The baseline month for reconciliation (the brief suggests November 2026) | November 2026 if exports exist |
| D-11 | Attribution policy: provider-reported only, labelled per platform, until a de-duplication method is approved | Provider-reported only |

## 5a. Decisions taken January 1, 2027

The owner approved the MI-01 migration (D-8) and delegated the marketing-analytics decisions to
Claude on January 1, 2027, asking for the choices that give the most reliable insight and that can
later carry supervised AI automation. Each choice below is a management-reporting policy, not an
accounting entry: QuickBooks stays the accounting source of truth, and the owner or finance can
reverse any of them. Governance decisions that are not about marketing measurement stay with the
owner: who may see what inside the Super Admin's settings, the approval rules for price sends, and
the competitor-photo terms questions.

| # | Decision | Why |
|---|---|---|
| D-1 | **Net sales is the basis for every store-wide efficiency ratio (TACoS, MER, marketing cost ratio).** Net sales for an order = the store's total excluding tax (already after coupon and manual discounts), less shipping, handling and gift wrapping excluding tax, less its refunds, each capped at the order's total and reduced to its net-sales share of the grand total (a refund carries tax and shipping pro rata: an estimate until item-level refunds arrive with MI-03). A refund reduces the period of the order's date, not the refund's date, so a closed period can still fall as refunds arrive. An order in another currency, or whose net comes out below zero, counts as unmeasured. Orders that buy gift certificates count as sales for now. The screen shows net sales as a figure of its own, beside the ratios. Product-level allocation of order discounts and partial refunds is pro rata by line subtotal, delivered with the product grain (MI-03). | Profit-oriented ratios must use the sales the business keeps. Tax and shipping are pass-through; refunds and discounts are real reductions. Pro rata allocation is the standard method and needs no judgement per order, so a machine can apply it consistently. |
| D-2 | Current cost may stand in for historical cost for management figures, always labelled "current-cost estimate". From MI-03 the order sync keeps the cost at the time of sale on each line, so history becomes actual over time. | A labelled estimate is useful today; recording cost at sale removes the estimate going forward. |
| D-3 | Direct selling costs are entered by finance as rates per store (payment processing percentage plus fixed fee per order, platform fees) and as actual monthly fulfilment and shipping costs where known. Until entered, contribution after marketing stays unavailable. | The method is fixed now; only the rates are finance's to supply. |
| D-4 / D-11 | **Two lenses, never merged.** Platform-reported conversions are used within each platform, to compare its own campaigns, labelled with the platform and its attribution model, and never summed across platforms. The business-truth lens is store orders: MER and TACoS from net sales and total spend. When GA4 is connected, a GA4 last non-direct click view is added as a third, cross-platform reference. Any claim that a channel "drove" sales uses the store lens, or all three side by side. | Platforms each claim the same sale, so summing them overstates results. Store orders count each sale once. Keeping the lenses apart is the common practice when data-driven attribution is not available, and it gives an automated system a fixed rule to follow. |
| D-5 | Marketing readers (the agency included) see target ROAS and ACoS by tier, campaign performance, and contribution after marketing at store and campaign level. They do not see unit cost, per-product margin or per-product break-even. | The agency needs the targets to optimise against, not the cost sheet; tiers group products, so no single product's margin can be worked out. |
| D-6 | Classifications, recommendation only, evaluated over a trailing 30 days: **wasted spend**, 30 or more clicks and no conversion, or spend of at least twice the target cost per acquisition with no conversion; **below break-even**, ROAS under break-even with at least 10 conversions; **insufficient data**, fewer than 10 conversions (never classed as good or bad); **scale candidate**, ROAS at least 20% above target with at least 10 conversions. | Minimum volumes stop a handful of clicks from triggering a decision. The thresholds are code constants until the targets and rules page (MI-04) lets an Admin change them, and they classify only: nothing pauses, bids or moves budget. Break-even is read from a break-even ROAS target (1 ÷ contribution margin) until margin is known per campaign (MI-03). Delivered as MI-04a (§11). |
| D-7 | Amazon and the U.S. store are in scope as their own store in USD. Figures are shown in their own currency first. A combined CAD total converts USD at the average of the stored Bank of Canada daily rates across the period (the daily rate for a single day), labelled with the rate and its dates; with no rate for the period, nothing is combined. | The rate source is already stored (January 1, 2027). A period average is the usual management convention, and the label keeps it auditable. |
| D-9 | Super Admin and Admin hold every marketing permission. A marketing manager role holds view, advertising metrics, targets and exports. The agency role holds view, advertising metrics and advertising exports, and may propose budgets and targets but not approve them. Tiers, actions and approvals stay with Admin. Creating the roles and granting them to real accounts is the owner's action. | Least privilege, with the agency able to contribute proposals without approving its own work. |
| D-10 | The reconciliation baseline is **November 2026**, if the exports exist, as the brief suggests. The performance baseline is the trailing 90 days to December 31, 2026, so the Black Friday and holiday weeks are diluted rather than setting the normal, with year-over-year comparison once twelve months of exports arrive. | A single complete month is enough to check the imports against the platforms; a 90-day baseline smooths seasonality for judging performance. |
| Coverage | A figure covering the whole period is shown normally. A **store-wide ratio** needs spend for every day of the period, because dividing part of the days' spend by all of the days' sales would understate it; it is also withheld when the last order sync started before the period ends. On the sales side, net sales measured for at least 95% of the period's orders are used, marked with their coverage; below 95% the ratio is withheld. When the order sync is behind the period, the net sales total is withheld too. **Totals** are always shown with their coverage. **Automation (future) may act only on figures at 100% coverage from reconciled sources.** | People can read a clearly marked partial figure; an automated system cannot weigh the caveat, so it acts only on complete data. |

### Automation readiness

These choices are meant to carry supervised automation later, in this order: the system
classifies (D-6) → recommends an action with its evidence → a person approves → only after a
reviewed record of approved recommendations, and an owner decision, may a bounded action run by
itself within limits. Every figure already carries its coverage and source in a machine-readable
form; every recommendation and its outcome will be kept so the rules can be evaluated against what
actually happened. Nothing in MI-01 to MI-04 changes an advertising account.

## 6. Access still needed

docs/48 §4 lists what Deep is asked for (Google Ads, Microsoft Advertising, Merchant Center, GA4,
their ids and conversion definitions, twelve months of exports). The brief adds:

- **Google Search Console:** read-only (restricted) user on each property, with the property per
  store.
- **Merchant Center:** the account and data source per store and market, and a sample of offer ids
  against the store's SKU or product id.
- **Windsor.ai:** whether a workspace exists and which connectors it holds. It is evaluated as a
  read-only route only after its terms, quotas and fields are checked; live figures will not depend
  on an ad hoc AI prompt or an MCP session.
- **Finance:** agency and management fees, creative and tool costs by month and store, with whether
  media spend is inside an agency invoice; direct selling costs (D-3).

No password, API key or token is to be sent in chat, email, a ticket or a pull request: access is
granted to a named LifeSupply account or by OAuth consent once a connector exists.

## 7. Verification record (MI-00)

- `pnpm typecheck`, `pnpm lint`, `pnpm format:check`, `pnpm test` and `pnpm build` on the branch.
- `metrics-fixtures.test.ts`: the brief's examples 1 to 6 give the stated figures; example 7's
  cases (partial cost coverage, missing cost, zero denominators, confirmed zeros, refunds, a source
  not connected, mixed currencies) come out as explicit statuses, never inflated totals.
- No migration, no screen change, no external call, no write to any store or platform.

## 8. MI-01a: paid-media tables and the export import (coded December 31, 2026)

**Held for D-8:** the pull request carries the additive migration
`20270108120000_marketing_intelligence_foundation` (the nine tables of §4) and is not merged until the
owner approves merging migrations for this program.

| Piece | Where |
|---|---|
| Reading a Google Ads or Microsoft Advertising campaign export: header found under title lines, totals rows kept for the check, Microsoft's report block and footer skipped, dates read without guessing (ISO, slashed in the order the file shows or a stated one, named months), "--" kept unknown, rejects with line and reason, the same campaign and day twice refuses the file, spend split by conversion action refused | `services/marketing-intelligence/ad-report.ts` |
| Which figure counts: the latest confirmed run per campaign and day (and action); pending, discarded and reversed runs never count | `facts.ts` |
| Accounts; stage (preview with dates, sums, the file's own totals check, rejects, campaigns new and known, what it supersedes); confirm (within a day, atomically); discard; reverse with a reason. The same file twice is refused; a file for another account or currency is refused | `import.ts` |
| Campaign figures per account in the account's currency; conversions are the report's reported total, labelled with their basis; accounts in different currencies never totalled | `reads.ts` |

Independent review (approve with fixes) and the fixes, each with a test:

- **Numbers:** a comma is read only as a thousands separator; a decimal comma (`12,50`, `1.234,56`)
  or a space inside a number is refused, not read as a hundred times the amount.
- **One account per figure:** the same file counts once across all accounts; a file whose campaign
  ids are already held under another account of the platform is refused, so a Wellmart export
  imported under LifeSupply.ca's account cannot count twice; an export whose columns point to the
  other platform is refused; the preview says when the file names no account. Account ids are
  unique on a digits-only key (`externalKey`), enforced by the database.
- **Dates:** slashed dates take the order the file shows (a part above 12 settles it); a file with
  both orders is refused; a file no date settles needs the order stated. No default.
- **Totals rows** are rows with no campaign id; a campaign named "Total..." is a campaign.
- **Confirmation** flips the status atomically on its own; campaign labels are updated after it, so
  a slow update cannot leave the import pending.
- **Unknown stays unknown:** a campaign with conversions only has unknown spend; impression and
  click sums carry how many campaign-days they cover. Ties between runs confirmed in the same
  millisecond are settled by run id. The preview counts held days in the file's span that the file
  does not have (they keep their figures).
- Facts carry a foreign key to their account. UTF-16 exports without a byte order mark are read.
- **Later:** the reads load superseded rows and pick in code, which is fine at today's volume; a
  `DISTINCT ON` query replaces it once daily re-imports accumulate.

A campaign report's Conversions column counts every action the account includes in it, so it is
kept as `reported_total` and labelled so; purchase-only figures need a report split by conversion
action (stored as its own grain, with no spend). The module calls no platform, store, model or
background job, writes only its own tables and the audit log, and deletes nothing; a test reads the
module for it. Tests use synthetic reports and an in-memory database only.

## 9. MI-01b: the Marketing Intelligence screen (coded December 31, 2026)

Stacked on MI-01a and held with it (D-8). `/marketing/intelligence`, in the sidebar under Marketing &
Analytics and linked from the Marketing page; `marketing.view`.

- **Filters:** store; period (last 7, 30 or 90 days, month to date, prior month, year to date,
  trailing 12 months, custom), inclusive days, with a period that includes today marked incomplete
  (`period.ts`).
- **Overview:** store-wide spend, TACoS and net sales per ad dollar from accounts in the store's
  currency only (others named, never added), against the store's gross product sales for the same
  days, as estimates that say account days and store days have different boundaries; then each
  account's spend, reported conversion value, platform-reported ROAS and ACoS, reported
  conversions, cost per reported conversion, CTR and CPC (`overview.ts`, all from `metrics.ts`).
  An account with no imported days is unknown; part of the period imported is partial and says
  so; with no account every paid figure is "not connected". A "Not yet available" card names
  contribution after marketing, de-duplicated paid revenue, new-customer CAC, incremental ROI and
  the MI-03 sources, and why.
- **Channels & Campaigns:** each account's campaigns with spend, impressions, clicks, CTR, CPC,
  reported conversions and value, ROAS and days, in the account's currency; unknown shown as
  unknown; partial click days noted.
- **Data Health:** orders (last successful sync), GA4 (days held, stale), each ad account (imports
  confirmed and pending, days held, rejects, stale), Google Ads and Microsoft Advertising when no
  account exists, Search Console and Merchant Center not connected (`health.ts`).
- **Import** (`/marketing/intelligence/import`, also `admin.manage_integrations`, checked on the
  server by every action): record an account, upload, preview, confirm or discard, reverse with a
  reason; import history per account.

Independent review (approve with fixes), fixed with tests:

- **Same days on both sides.** TACoS and gross sales per ad dollar are shown only when every account
  in the store's currency holds spend for every day of the period, and order lines are held for at
  least 99% of the period's orders; otherwise they are unavailable and say why. Presets end
  yesterday, since today is never complete in orders or exports.
- **The sales basis is named:** "TACoS (gross sales)" and "Gross sales per ad dollar (MER)", over
  order-line sales before tax and order discounts, not net sales.
- **Ratios over matching days only:** CPC and CTR are unavailable when clicks or impressions cover
  fewer campaign-days than spend; ROAS, ACoS and cost per conversion when conversions do. The
  campaigns table follows the same rule (`campaignRatios`).
- **The import preview** says "Not in the file" for a figure the file lacks, never zero.
- **Bounded reads:** a custom period is at most 366 days; the Data Health view reads no ad figures.
- Built-in object names and impossible dates are refused in the filters; a failed sales read says
  so rather than "not connected"; outcome messages travel in a short-lived cookie, not the address;
  the upload's size is checked before it is read; the reversal reason is labelled; definitions
  are listed on the page as well as in tooltips.
- Re-check fixes: a conversion counts as a spend day's figure only on a day with spend (conversions
  on other days stay in the totals); day coverage comes from the confirmed imports' date spans, so
  days an export leaves out for no activity are covered; a period with no orders has no sales
  rather than missing lines; on the first of a month "Month to date" and "Year to date" say they
  show the previous month or year; the outcome message shows only beside the redirect that set it.
- Final check fixes: store-wide ratios are withheld whenever the last order sync ran before the
  period ends (a stale sync no longer reads as no sales, or as short sales); an import that
  rejected rows covers only the days it holds rows for, so a day whose rows were all rejected is a
  gap, not a zero-spend day.
- Owner decisions raised by the review: whether TACoS and MER should use net sales once order
  discounts are allocated (D-1), and whether a partially covered figure should be shown as partial
  or withheld (today: withheld for store-wide ratios, shown with its coverage for totals).

Not opened in a browser: the local database cannot take this migration (an unrelated earlier
local migration is marked failed), and the page needs its tables. The figures are covered by the
unit tests; the page by the type check, the build and review. Brand and tier labels for campaigns,
targets, expenses and the remaining views are MI-04.

## 10. MI-01c: the January 1, 2027 decisions applied (coded January 1, 2027)

- §5a records the decisions; docs/48 §5 points to it.
- **Net sales (D-1):** `sales-intelligence/net-sales.ts` reads only. It chooses orders by the
  shared sale rule, then reads from each order's stored store record its total excluding tax, less
  shipping, handling and wrapping excluding tax (the store's total is already after coupon and
  manual discounts; the order columns hold shipping including tax and only the manual discount, so
  they cannot give this). Refunds are deducted at their net-sales share of the order's grand total.
  An order without the figures is left out and counted, so the figure carries its coverage.
  Measured read-only on production for December 2026 on LifeSupply.ca: every order carried the
  figures, none came out negative, and the 90-day read took about 50 ms.
- **The screen:** store-wide efficiency shows net sales as its own figure and divides by it; the
  labels read "TACoS (net sales)" and "Net sales per ad dollar (MER)". Line items are no longer
  needed for these ratios. Net sales measured for at least 95% of orders are used, marked with
  their coverage; below 95%, and whenever spend misses a day or the last order sync started before
  the period ends, the ratios are withheld with the reason.
- **Rejected rows:** when a confirmed spend import overlapping the period rejected rows, the
  spend figure says so and points to Data Health, because a rejected row can leave one campaign's
  day short while the day still counts as covered.

D-2 to D-7 and D-9 to D-11 change nothing on the screen yet: they fix the method for MI-02 to
MI-04 (cost at sale, selling-cost rates, the three attribution lenses, tier targets, the
classifications, the FX convention and the roles).

## 11. MI-04a: campaign classifications (coded January 1, 2027)

- `marketing-intelligence/classify.ts` (pure) applies D-6 over the trailing 30 days ending
  yesterday, whatever period the screen shows: wasted spend (30 or more clicks and no conversion,
  or spend of twice the target cost per acquisition with none), insufficient data (under 10
  conversions), below break-even, below target, on track, scale candidate (20% or more above
  target), no target set. Each label carries the rule and the figures it applied to.
- It classifies only on complete data: every day of the window inside the account's confirmed
  imports, no rows rejected by those imports (a rejected row can be one campaign's day while the
  day still counts as covered), and clicks, conversions and their value reported for every day
  with spend; anything less is "not classified" with the reason. ROAS is the platform-reported
  figure, labelled so. A target counts when it is in force on the window's last day.
  Conversions alone complete cost per conversion and wasted spend; ROAS and ACoS also need the
  conversion value on every spend day, so an export without values (leads) is still classified
  for wasted spend and insufficient data. Rejected rows count for every confirmed import
  overlapping the window: to classify again, reverse the import that had rejects and import a
  corrected file.
- `marketing-intelligence/targets.ts` reads the targets in force from `marketing_targets`
  (`roas`, `break_even_roas`, `cpa`): the campaign's own, else its platform's, else the store's,
  newest version first; a cost-per-acquisition target only in the account's currency. No page
  sets targets yet (MI-04), so today a campaign with enough conversions reads "No target set".
- The campaigns view shows the classification as its last column. Recommendation only: nothing in
  Marketing Intelligence changes an advertising account.

## 12. MI-04b: the targets page (coded January 1, 2027)

Owner instruction, January 1, 2027: build the targets page with its own permission.

- **Permission:** `marketing.manage_targets`, held by Super Admin and Admin (D-9; docs/06
  §4.6.1). The page needs it and nothing else: it shows targets and campaign names, no customer or
  sales figures, so the Admin role reaches it without the rest of Marketing. It is in the sidebar as
  "Marketing targets", and the Marketing Intelligence header links to it for those who hold it.
- **Page:** `/marketing/intelligence/targets`. A target is a target ROAS, a break-even ROAS or a
  target cost per acquisition, for the whole store, a platform or one campaign, over dates (at
  most three years). A cost per acquisition needs its currency, and for a campaign the currency of
  its account.
- **History:** `marketing-intelligence/targets-admin.ts` writes only `marketing_targets` and the
  audit log (`marketing.target_set`, `marketing.target_retired`). A new target replaces the same
  scope and measure's target for the days it covers only: the overlapped row is superseded and its
  days before and after are kept as trimmed copies (same value and author, a new version), so a
  change planned from a later date leaves the current target in force until then. A cost per
  acquisition is kept per currency, and only in a currency the covered accounts report in.
  Retiring a target supersedes it with nothing. Each save reads and writes in one serializable
  transaction, so two saves at the same moment cannot both stand. Rows are never deleted; targets
  replaced, retired or simply ended are in the history.
- **Super Admin work:** a target a Super Admin set is replaced or retired only by a Super Admin.
- **Production step (owner-authorised with the instruction):** after the merge, run
  `pnpm auth:grant-marketing-targets` as a Render one-off job, first as a dry run, then with
  `--apply --i-understand-this-writes-to-production`. It creates the permission row and grants it
  to the Super Admin and Admin roles, and nothing else. Run it before any later run of `pnpm auth:create-admin-role`,
  which would otherwise see a new grant for a role with members and refuse. Until it runs, nobody in production holds the
  permission, so the page and its sidebar entry stay hidden.

## 13. MI-04c: the campaigns export (coded January 1, 2027)

- **Where:** "Export CSV" on the campaigns view, `/api/exports/marketing/campaigns`, for the store
  and period shown. It needs `marketing.view` and `analytics.export`: the marketing roles export
  (D-9), and the Marketing Manager role already holds both, so no new permission is needed.
- **What:** one row per campaign, in its account's currency, never added across accounts: the
  platform's spend, impressions, clicks, conversions and value (platform-reported, labelled so),
  CTR, CPC and ROAS, the day counts that show how complete each row is, and the classification
  over the trailing 30 days with its reason. A figure the imports do not hold is blank, never
  zero; a ratio over partly reported days is "partial".
- **Shared with the screen:** `marketing-intelligence/classify-store.ts` classifies a store's
  campaigns for both the view and the export, so they always agree; `export.ts` holds the columns.
- **Safety:** cells go through the shared CSV writer, which neutralises formula injection (a
  campaign name from a platform is untrusted text); each export writes a
  `marketing.campaigns_exported` audit row with the store, dates and row count. Reads only.

## 14. MI-04d: the worklist (coded January 1, 2027)

- **Where:** a "Worklist" view on the Marketing Intelligence screen, for `marketing.view`.
- **What:** the campaigns whose classification over the trailing 30 days calls for a person to look
  (§11): wasted spend and below break-even first (high priority), then below target, then scale
  candidates (medium), each by spend; each with its reason and a suggested next step. Campaigns
  not judged (too little data, no target, incomplete imports) are left out and the campaigns view
  says why. `marketing-intelligence/worklist.ts` builds it.
- **Tasks:** a person holding `tasks.create` turns an item into a Command Center task, assigned to
  themselves, through the tasks service (audited as `task.create`), with source
  `marketing_classification` and the campaign and finding as its source id. The action works the
  item out again from the current figures, refuses one that no longer calls for attention, and
  refuses a second task while one is open for the same campaign and finding; the worklist links to
  the open task instead.
- **Automation readiness (§5a):** this is the "recommend, a person approves and acts" step. The
  tasks and their outcomes are the record a later, owner-approved automation would be judged
  against. Nothing here changes an advertising account.

## 15. MI-04e: media budgets (coded January 1, 2027)

- **Set on the targets page** (`marketing.manage_targets`) as the measure "Media budget": an amount
  in a currency over dates, for the whole store or one platform (not a campaign). It follows the
  targets' rules: a new budget replaces an overlapped one only for its own dates, history is kept,
  only in a currency the covered accounts report in, and a Super Admin's budget is changed only by a
  Super Admin. A budget is a total over its dates, so when a new one replaces part of it, each kept
  piece keeps only its days' share (3,100 for January replaced from the 16th keeps 1,500 for the
  1st to the 15th). Budgets are not read by the classifications.
- **Shown on the overview:** a "Media budget" card with the store's budget for the period and spend
  as a share of it, and the same two tiles on each platform card for its own budget. A platform
  budget is compared with the spend of all that platform's accounts in its currency, added
  together; the store budget with spend from accounts in the store's currency, noting any left
  out; a budget set in another currency is named, never called unset.
  `marketing-intelligence/budget.ts` counts each budget pro rata by day (a 31-day budget of 3,100 is
  100 a day), only in its own currency, and `shareOfBudget` in the metric library divides.
- **Withheld, never zero:** with no budget for the dates ("No media budget is set"), a budget
  covering only part of the period (the days covered are named), spend imported for only part of
  the period, or budgets that could not be read.

## 16. MI-04f: paid media on the executive dashboard (coded January 1, 2027)

- **Where:** a "Paid media" card on the Executive Summary, beside the recent campaigns, for readers
  holding `marketing.view` (others do not see it, and a failed read leaves the card out, never the
  page).
- **What:** per store, over the trailing 30 days ending yesterday: advertising spend from accounts
  in the store's currency, TACoS on net sales (§5a D-1, with the same withholding rules as the
  screen), and how many campaigns the worklist holds, linking to the store's Marketing
  Intelligence page and its worklist. Before any account or import exists it says so and links to
  Data Health.
- **Honest states:** each figure carries its qualifier as on the screen (days imported, why TACoS
  is withheld); a store that could not be read says so, never "nothing connected"; when no store
  could be read the load fails, so nothing false is cached and the card is left out.
- **Load:** `marketing-intelligence/dashboard-summary.ts` is the same for every reader, so it is
  loaded once and shared for ten minutes (stale-while-revalidate), reading stores one after another
  so its queries never pile up on the database (docs/44), and reading only the order sync's start
  time rather than the whole Data Health set. The card renders in its own Suspense boundary, so the
  rest of the dashboard never waits for it.

## 17. MI-04g: brand and non-brand campaigns (coded January 2, 2027)

- **Why:** a brand campaign bids on the store's own name; its returns come mostly from people
  already looking for the store, so its ROAS flatters advertising as a whole. Splitting brand from
  non-brand shows what advertising actually finds.
- **Labels:** "Campaign labels" (`/marketing/intelligence/campaign-labels`, `marketing.manage_targets`,
  linked from the targets page and the screen's header) marks each campaign brand, non-brand,
  mixed or unknown. A suggestion from the campaign's name is shown beside each and never applied
  without a person saving: only an explicit word counts ("brand" suggests brand, except "brand
  awareness"; "non-brand", "NB", "generic" or "prospecting" suggests non-brand), whatever the
  separators, and a name that merely starts with the store's name suggests nothing.
  `marketing-intelligence/brand.ts` writes only the campaigns' brand class, all changes together or
  none, and a `marketing.campaigns_labelled` audit row listing each change. Only rows the person
  changed are sent; each carries the label the page showed, and if a campaign changed since (someone
  else labelled it), the save is refused rather than undoing their label. Another store's campaign
  or an unknown label is refused. The page lists up to 1,000 campaigns, unlabelled first, and says
  when there are more. Later imports never change a label.
- **Overview:** a "Brand and non-brand" table for accounts in the store's currency: campaigns,
  spend and platform-reported ROAS per label, with unlabelled campaigns counted. A label's ROAS is
  withheld unless every campaign in it reports conversions and their value for every day it
  spent; unknown spend is never a zero. Figures carry the imports' coverage and rejected-rows
  warning, as the platform tiles do.
- Nothing here reaches an advertising account.

## 18. MI-04h: product tiers A to E, with approval (coded January 2, 2027)

- **Owner approval:** "yes, build product tiers with the new table" (January 2, 2027), which
  covers the additive migration `20270109120000_product_tiers`: one table, `product_tiers`, two
  indexes and a foreign key to products.
- **The tiers:** A · Lead (advertise most), B · Core, C · Support, D · Long tail (advertise only
  where clearly profitable), E · Do not advertise. The meanings are on the page.
- **Approval:** on "Product tiers" (`/marketing/intelligence/tiers`, `marketing.manage_targets`,
  linked from the targets page) a person proposes a tier for a product, with an optional reason;
  another person approves or rejects it (a rejection needs a reason). Nobody decides their own
  proposal except a Super Admin, and a Super Admin's proposal is decided only by a Super Admin
  (owner decisions, January 1, 2027). A new proposal supersedes an open one; approving supersedes
  the product's earlier approved tier. Rows are never deleted, each step is audited
  (`marketing.tier_proposed`, `_approved`, `_rejected`), and each write runs in a serializable
  transaction. `marketing-intelligence/tiers.ts` writes only `product_tiers` and the audit log.
- **Super Admin work and permission:** a product's current tier that a Super Admin proposed or
  approved is replaced only by a Super Admin, as for targets (§12). The page uses
  `marketing.manage_targets`, held today by Super Admin and Admin only, which matches D-9 ("tiers
  stay with Admin"); if a marketing manager role is later given that permission, tiers move to a
  permission of their own first.
- **Deciding:** pressing Enter in the note never approves (a disabled first button absorbs it), each
  decision button names its product for screen readers, and buttons disable themselves while
  sending.
- **Where tiers show:** the approved tier under each product on Product Intelligence. Targets by
  tier, and tiers in the campaign classifications once figures are at product grain (MI-03), come
  next.

## 19. MI-03a: product-item imports and the Products view (coded January 2, 2027)

- **Import:** a Google Ads or Microsoft Advertising report with an Item ID column (Shopping and
  Performance Max "products" reports; also "Product item ID", "Merchant product ID" or "Offer ID")
  is read as product-item grain: spend, impressions, clicks, conversions and value by campaign, day
  and item. It goes through the same preview, confirmation, supersede and reversal as a campaign
  report, with the same refusals (another account's file, another currency, decimal commas,
  ambiguous dates). A row with no item id is rejected; the same item twice for a campaign and day,
  or items split by conversion action, refuses the file.
- **Never double counted:** item figures are a breakdown of campaign figures, so they are kept only
  in `ad_item_daily` and never added to campaign spend or reported conversions. The campaign report
  stays the source of campaign and store totals.
- **Matching to products** (`marketing-intelligence/items.ts`, reads only), in this order: a
  confirmed mapping in `ad_item_mappings` for the item on that platform; else the item id equals a
  product's or variant's SKU (ignoring case), a live product outranking a retired twin with the
  same SKU, and retired products included so a retired SKU never falls through; else "product id-variant id" where that variant belongs to that BigCommerce product
  (checked against the product's own variants). Two or more products at the SKU or checked-variant
  step make it ambiguous. An item id that is only a product id, or a pair that does not check out,
  is shown as a suggestion and not counted as matched; anything else is unmatched. Decisions people
  confirm are in §20.
- **Products view:** on the Marketing Intelligence screen, the period's advertised items by spend
  (up to 200 shown), each with its product and approved tier when matched, platform, spend,
  platform-reported conversion value and ROAS (withheld as "partial days" unless every item-day
  reports conversions and value), and the share of item spend matched to a product. A period
  holding more than 100,000 item rows asks for a shorter period. The view says how many of the period's days the
  product-item imports cover, marks products the store no longer lists, and shows ROAS as
  "Unknown" when the imports hold no conversion value.
- **Data Health:** an account's freshness and the dates it holds come from its campaign reports
  only; conversion and product-item imports are listed apart, so an item import never makes
  campaign spend look current. The import page names each run's kind.

## 20. MI-03b: placing advertised items (coded January 2, 2027)

- **Page:** "Advertised items" (`/marketing/intelligence/item-mappings`, `marketing.manage_targets`,
  linked from the Products view) lists the items advertised in the last 90 days that no rule places
  with certainty (suggested by product id only, several products matching, or none), most spend
  first, up to 100. For each a person maps it to one of the candidate products, to the one live
  product with a SKU they type, or records that it is not a store product.
- **Decisions:** `marketing-intelligence/item-mappings.ts` writes only `ad_item_mappings` and the
  audit log (`marketing.item_mapped`, `marketing.item_not_a_product`,
  `marketing.item_mapping_cleared`). Only a live product of the same store can be chosen. A
  decision is effective-dated: a new one ends the item's current row and starts another (a second
  decision the same day replaces that day's row), and clearing one ends it so the automatic rules
  apply again; nothing is deleted. A Super Admin's decision is changed or cleared only by a Super
  Admin. Each write runs in a serializable transaction.
- **Same day:** a decision cleared earlier the same day is reopened by the next decision rather
  than creating a second row for the day (the key allows one per item and day); an Admin cannot
  reopen one a Super Admin made.
- **Effect:** a confirmed mapping outranks every rule in §19. An item recorded as not a store
  product shows as such, leaves the queue, stays so until the decision is cleared (even if a
  product with that SKU appears later), and leaves the matched share of item spend altogether
  (decided under the owner's delegation, §5a): it is spend on something that is not a store
  product, so it neither counts as matched nor against it.

## 21. MI-04i: targets by tier (coded January 2, 2027)

- **Targets page:** a new scope, "Product tier" (A to E), takes a target ROAS or a break-even ROAS,
  never an amount (a tier groups products across campaigns and currencies). The campaign
  classifications (§11) do not read tier targets, because campaigns are not product grain.
- **Products view, "By tier":** the period's advertised products matched to a product (§19, §20)
  grouped by their approved tier (§18), per currency, with spend, platform-reported ROAS, the
  tier's target and break-even in force at the period's end, and a verdict under the same rules as
  the classifications: ROAS only when every item reports conversions and their value for every day,
  a verdict only from ten conversions and only when product-item imports cover every day of the
  period ("Period not fully imported" otherwise), break-even before target, and "20% or more above
  target", compared on the unrounded ROAS. A group with no spend says "No spend". The products
  column counts distinct store products, not ad items. Matched products with no approved tier are a
  row of their own; suggested, ambiguous, unmatched and "not a store product" items are left out.
  If the tier targets or the approved tiers cannot be read, the table is withheld with that reason
  rather than showing "No target set" or "No approved tier". `marketing-intelligence/tier-summary.ts`
  (pure). Recommendation only.
- This is D-5's "targets by tier": the agency can work to tier targets without unit costs or
  per-product margins.

## 22. MI-04j: marketing costs other than media (coded January 2, 2027)

- **Marketing costs page** (`/marketing/intelligence/expenses`, `marketing.manage_targets`, linked
  from the overview and the targets page): agency and management fees, creative and production,
  tools and software, and other marketing, entered per store over the dates they cover (at most a
  year per entry), with a note such as the invoice number. Amounts take a point for decimals and
  commas only between thousands ("2,50" is refused, never read as 250). The same entry twice (kind,
  amount, currency and dates) is refused, so one invoice is not counted twice. An entry is voided,
  never deleted, and an entry a Super Admin made is voided only by a Super Admin. Writes only
  `marketing_expenses` (the table from MI-01, first used here) and the audit log; no migration.
- **"Confirmed complete"** (amount empty, stored as 0 in currency `XXX`) says the costs entered for
  those dates, possibly none, are all there were. Decided under the delegation (§5a): an entered
  cost on its own does not say nothing else was spent, so other costs count only over days a person
  has confirmed complete; with nothing entered and the days confirmed, they are a zero; with nothing
  entered and nothing confirmed, they are unknown (§4). A missing invoice therefore never reads as a
  lower cost.
- **Overview, "All marketing costs":** other marketing costs for the period in the store's currency,
  pro rata by day (an estimate when an entry runs past the period), all-in marketing (advertising
  spend plus other costs) and the marketing cost ratio (all-in ÷ net sales). Other costs are
  withheld, with the reason, until every day of the period is confirmed complete, when an entry is
  in another currency (never converted here), or when an entry includes media passed through by an
  agency (adding it to imported spend would count that media twice; the page asks for the fee on
  its own). All-in is withheld when advertising spend covers only part of the period (other costs
  cover all of it), and notes ad accounts in another currency left out of the spend. The ratio is
  withheld whenever TACoS is, for the same reason. More than 1,000 entries overlapping one period is
  treated as a failed read rather than a short total. `marketing-intelligence/expenses.ts`.
- Contribution after marketing still needs product costs and direct selling costs (D-2, D-3).

## 23. MI-03c: customers and retention (coded January 2, 2027)

- **Customers view** (`/marketing/intelligence?view=customers`, `marketing.view`): from the store's
  synced orders only, no advertising data needed.
  - **New and returning customers in the period:** customers buying, new (first sale order in the
    period), returning (first sale order before it), the returning share, net sales of each group
    and net sales per customer. Guest checkouts count as customers, identified by email, and the
    card says how many. A buyer whose `firstOrderAt` the order sync has not yet recomputed is "not
    yet placed", and the counts carry the share placed as their coverage; sale orders with no linked
    customer and seed customers' orders are named and left out. Net sales follow D-1 (same
    expressions as `net-sales.ts`, now exported and shared) and its 95% rule per group.
  - **First-order cohorts:** customers by the UTC month of their first sale order, the last 24
    complete months whatever period is chosen (24 so the 365-day window has passed for the older
    half), and how many ordered again within 90, 180 and 365 days. A window is counted only once it
    has passed for the whole month before the earlier of now and the last order sync; until then
    it reads "Not yet", never a low rate. Net sales per customer run from the first order to date,
    withheld under 95% measured.
  - Everything in the period card is withheld when the last order sync started before the period
    ends; the cohorts use the sync time as their horizon instead.
- Reads in `sales-intelligence/customer-retention.ts` (read-only canary; orders chosen by the
  shared sale rule first, then their stored figures), shaped in `marketing-intelligence/
  customers.ts`, shared through a keyed 15-minute cache with the two queries run one after the
  other. Production `EXPLAIN ANALYZE` on LifeSupply.ca, January 2, 2027: the period split over a
  full year 0.46 s; the 24-month cohorts 1.26 s (5,801 first-order customers, partly cold).
- Decided under the delegation (§5a): guests are customers identified by email (the order sync's own
  rule), because leaving them out would understate new customers on a store where many first
  orders are guest checkouts; cohorts are by first sale order under the shared sale rule.
