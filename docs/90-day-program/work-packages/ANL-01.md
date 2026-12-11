# ANL-01 — Commerce event dictionary and analysis contract (ANL-01a)

## Identification and business case

- **Task ID / wave / priority:** ANL-01 / waves 3–5 / P1. Increments: ANL-01a this contract (document only); ANL-01b the reconciliation query and labels (read-only code); ANL-02 GA4 item-level data and the funnel analysis (needs DAT-POL-7 and a Catalyst build).
- **Business problem and customer/management value:** Nobody can say where product discovery loses customers between viewing a product, adding it to the cart, starting checkout and paying, by product, category or store. CAT-01 picks products to improve without a before/after signal, and MKT-02 drafts cannot be tied to storefront behaviour. The contract must exist before any tag: without one, item ids do not match the catalogue, purchases are counted twice, tax bases are mixed, and personal data reaches a third-party property.
- **Success metric and baseline:** One id scheme, one value basis, one deduplication rule, and a reconciliation range beside every funnel figure. Baseline: the Command Center's GA4 connections are `not_configured` and the 60 `WebsiteMetric` rows are seed (gap register §1, December 9, 2026). No funnel figure exists.
- **Task status:** IN DEVELOPMENT. Nothing is instrumented, measured or connected. ANL-01b (the reconciliation query and labels, read-only) built December 11, 2026 on branch `claude/anl-01b-purchase-reconciliation`: `src/server/services/analytics/purchase-reconciliation.ts` (pure) and `purchase-reconciliation-query.ts` (two SELECTs); no caller until ANL-02 supplies GA4 purchases.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-data with lifesupply-commerce (tags) / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** ANL-01a: main `8d020c7`, branch `claude/90d-anl-01-event-dictionary`, PR #314 (this file only). ANL-01b: main `de62f4d`, branch `claude/anl-01b-purchase-reconciliation`, PR #332.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/integrations/ga4/` (read-only Data API client, daily metrics mapper, source/medium report, `WebsiteMetric` upsert); `sale-rule.ts`; the BigCommerce ids as stored (`Order.sourceId` = `String(bc.id)`, `Product.sourceId`, `ProductVariant.sourceId`, `Category.sourceId`, `OrderItem.metadata.bcProductId` / `bcVariantId`); `Order.currency` and `Order.channelId`; RPT-01 §1's `Classification` and tax-basis vocabulary.
- **Exact allowed paths to edit:** ANL-01a: this file. ANL-01b (separate PR): `src/server/services/analytics/`, `src/server/integrations/ga4/`.
- **Explicitly excluded:** `prisma/schema.prisma`; `sale-rule.ts`; feature flags; the Stencil storefront and its tags; the Catalyst repository (the commerce lane implements the tags from this dictionary); GA4 admin settings; any write to GA4 from this repository.
- **Dependencies and owner decisions:** DAT-POL-7 (property ids, read-only credentials, a test property), ARCH-01/COM-01 (a Catalyst build), DAT-POL-8 (channel allow-list), DAT-POL-5 (timezone, which the GA4 property must share), ANL-DEC-1 to -4 (§6).
- **Stores / data classes:** LifeSupply.ca first, then Wellmart Medical; aggregates and catalogue ids only.
- **Release type and rollback:** Document. ANL-01b read-only, class A. Tags ship with the protected Catalyst preview on a test property only (decision paper §6 rule 10); rollback is removing the tag; collected data is deleted by the owner through the property's deletion request.

## 1. Event dictionary

Names are GA4 recommended e-commerce events where one exists. Every event carries `currency` (the store's code, equal to `Order.currency` for the resulting order) and the custom parameter `store_channel_id` (BigCommerce channel id, equal to `Order.channelId`). Items carry the §1.2 fields. No event carries anything in §2.1.

### 1.1 Events

| Event | Fires when | Required parameters (source) | Rule |
| --- | --- | --- | --- |
| `consent_update` (custom) | The visitor answers or changes the consent banner | `analytics_storage` = `granted`/`denied`; `ad_storage` = `denied` | Fires before every other event (§2.2); no identifier |
| `page_view` (automatic) | Route change | `page_location` with the query string reduced to `utm_*`, `gclid`, pagination, sort | Checkout and account URLs never carry a query string |
| `view_item_list` | A category, brand, search-results or related-products list renders | `item_list_name`; `item_list_id` = `Category.sourceId`; `items[]` (first 20) | One per render |
| `select_item` | A list item is clicked | `item_list_name`; one item | — |
| `view_item` | A product page renders | one item; `value` = `price` | One per render; variant changes do not refire |
| `search` | A search is submitted | `search_term` (§2.1 rule); `search_results` count (custom) | Free text becomes `[unmatched]` |
| `add_to_cart` / `remove_from_cart` | Quantity increased / decreased or line removed | `items[]` with the quantity changed; `value` = `price × quantity` | Never a negative add |
| `view_cart` | Cart page renders | `items[]`; `value` | — |
| `begin_checkout` | The visitor leaves the Catalyst cart for the redirected hosted checkout | `items[]`; `value`; `coupon` if applied | Once per redirect; the last event Catalyst controls |
| `add_shipping_info`, `add_payment_info` | Inside BigCommerce's hosted checkout | — | **Not instrumented by Catalyst**; labelled so (§3.3) unless the hosted checkout's own tag sends them |
| `purchase` | The order confirmation renders | `transaction_id` = BigCommerce order id as a string (= `Order.sourceId`); `value`; `tax`; `shipping`; `currency`; `items[]`; optional `coupon` | **Exactly once per `transaction_id`.** The emitter stores sent ids first-party and never re-sends on reload, back navigation or revisit; GA4's own deduplication is the second guard. Emitter location is ANL-DEC-2 |
| `refund`, `login`, `sign_up`, `add_to_wishlist` | — | — | **Never sent.** Refunds are read from `Order.refundedTotal` and payment status (docs/42); the others are out of scope |

### 1.2 Item fields

| Field | Source | Rule |
| --- | --- | --- |
| `item_id` | `Product.sourceId` (BigCommerce product id) | Always the product id, never the SKU; matches `OrderItem.metadata.bcProductId` |
| `item_variant` | `ProductVariant.sourceId` (BigCommerce variant id) | Present whenever a variant is selected; matches `bcVariantId` |
| `item_sku` (custom, item-scoped dimension) | `ProductVariant.sku`, else `Product.sku` | The only human-readable key |
| `item_name`, `item_brand` | Listed name; `Product.brand` | Catalogue text only |
| `item_category` | Top-level store category name by the `Category.parentCategoryId` walk RPT-01 uses | Never a health, condition or patient grouping |
| `item_category2` | `Category.sourceId` of the leaf category | An id, not a derived label |
| `price`, `quantity` | Displayed unit price (basis ANL-DEC-1); integer quantity | Two decimals |
| `affiliation` | `Store.name` | — |

### 1.3 Value basis

Recommended (ANL-DEC-1): `value` = Σ `price × quantity` over `items[]`, **ex tax and ex shipping**, with `tax` and `shipping` as separate parameters. This is GA4's own purchase definition and reconciles to Σ `OrderItem.lineSubtotal` (`total_ex_tax`). It is **not** RPT-01's gross sales (`grandTotal` = `total_inc_tax`, including shipping): in RPT-01's vocabulary a GA4 purchase `value` is "line sales ex tax", and every page showing both names the difference. `tax` reconciles to `Order.taxTotal`.

## 2. Privacy contract

### 2.1 Never sent to GA4

Names, email addresses, phone numbers, addresses and postal codes, BigCommerce customer ids and customer group, Command Center ids, order notes, `user_id` or any user property, URL query strings outside the §1.1 allow-list (checkout, account and reset URLs carry tokens), and any field that infers health: no condition, therapy, diagnosis or "patient" grouping as a category, list name, property or audience. `search_term` is sent only when the text equals, case-insensitively, a catalogue token (SKU, product, brand or category name from the storefront's own catalogue data); otherwise `[unmatched]`. Google Signals, advertising features and user-provided data collection stay off (ANL-DEC-4).

### 2.2 Consent

Consent Mode defaults every storage type to `denied` on first paint. The storefront records the visitor's decision in first-party storage **before any tag fires** (basic mode: no cookieless pings before a choice, ANL-DEC-3), then fires `consent_update`, then the queued events only if `analytics_storage` is `granted`. The advertising storage types stay `denied`. Per-visitor consent state never reaches the Command Center; the storefront counts grants and denials as an aggregate for §3.3.

### 2.3 Test property and test customers

The preview sends to a GA4 **test property**, never the production property, with synthetic test customers (ARCH-01 decision 6). Test orders reach the live store through the prelaunch channel; the DAT-POL-8 allow-list keeps them out of sales, and §3.2 still matches them by `transaction_id`.

## 3. Analysis contract

### 3.1 Figures

Item-scoped GA4 counts (`itemsViewed`, `itemsAddedToCart`, `itemsCheckedOut`, `itemsPurchased`, `itemRevenue`) by `item_id`, `item_variant`, `item_category`, store and period (store-local day under DAT-POL-5; the property timezone must match), each classed per RPT-01 §1.2 with its coverage.

| Figure | Definition | Class | Note |
| --- | --- | --- | --- |
| Item views, adds, checkouts, purchases | GA4 item-scoped counts | Measured (GA4) | Consenting, tracked browsers only |
| View-to-cart rate | `itemsAddedToCart ÷ itemsViewed` | Derived | Can exceed 1; shown with both counts |
| Cart-to-checkout rate | `itemsCheckedOut ÷ itemsAddedToCart` | Derived | — |
| Checkout-to-purchase rate | `itemsPurchased ÷ itemsCheckedOut` | Derived | Depends on ANL-DEC-2 |
| High-view / low-cart list | Above the store's median item views and below its lower-quartile view-to-cart rate | Derived | Minimum 50 views |
| Cart / checkout loss | Items added minus items purchased, by product and category | Derived | Not revenue |
| Tracked purchase coverage | GA4 purchases matched to `Order` rows ÷ completed-checkout `Order` rows for the store, live channels and period (Incomplete checkouts, BigCommerce status 0, card declines at checkout included, are outside the denominator: they never reach a confirmation page. Status 6 "Declined" orders were placed, payment pending, and stay in) | Measured (reconciliation) | Beside every GA4 figure |
| Session source / medium | Existing attribution report | Measured (GA4) | Session-scoped; not causal |

### 3.2 Reconciliation

Both sides key on the BigCommerce order id: GA4 `transaction_id` and `Order.sourceId`, for the same store, channel and store-local period. Every GA4 purchase is matched to an `Order` row of any status, then classified by `countsAsSale`; a purchase whose order was later cancelled or refunded is "an event, not a sale", reported as such and never subtracted silently. Expected relation: GA4 purchases ≤ Command Center orders; the gap is decomposed into the §3.3 labels and the residual is "untracked". Per matched order, `value` is compared with Σ `lineSubtotal` and `tax` with `taxTotal`; the share within ±0.01 is published, and a mismatch is a mapping defect. Every page states that GA4 purchases are observations and that sales come only from `sale-rule.ts`.

### 3.3 Incomplete-signal labels

Each appears beside every figure with a count or "not available", never omitted.

| Label | How it is known |
| --- | --- |
| GA4 not configured | Connection state; every GA4 figure is Missing and renders "not connected", never 0 |
| Consent declined | Storefront aggregate denial count (Estimated); not available until counted |
| Untracked (blocked or failed) | Reconciliation residual; never attributed to a cause |
| Non-storefront channel | `Order.channelId` outside the DAT-POL-8 allow-list |
| Offline, phone or manual order | BigCommerce `order_source` is `manual` or `external`. Corrected December 11, 2026: the first wording ("≠ `www`") would have labelled about 30% of storefront orders offline, because storefront orders also arrive as `iphone`, `android` and `ipad` (production read-only SQL, September to October 2026, both stores). The storefront set is `www`, `iphone`, `ipad`, `android`, `mobile`; any other value is "other" and a missing one "unknown", neither attributed. The mapper does not read the field; it is present in `Order.metadata.bcRaw` on every September to October 2026 order of both stores |
| Cancelled or refunded after the event | Matched order fails `countsAsSale` |
| Hosted checkout not instrumented | `add_shipping_info` / `add_payment_info` absent |
| Checkout not completed (Incomplete) | Stored BigCommerce `status_id` 0; outside the coverage denominator; their sales treatment is docs/42 D-2. A purchase matched to one is a tagging defect, counted on its own |
| Partial period | Last sync before period end |

### 3.4 Attribution and lift

Source/medium is a session attribution and says nothing about cause. Campaign parameters follow one convention so MKT-02 drafts are recognisable (`utm_source` = `mailchimp`, `utm_medium` = `email`, `utm_campaign` = campaign id); the growth lane never places a customer identifier in a `utm_*` parameter. **No figure is called incremental lift without a comparison group** (a held-out cohort or a matched control category over the same period) and a stated exposure window; a CAT-01 before/after is "observed change", shown with the period's traffic and coverage.

## 4. QA plan

Evidence is captured on the COM-01 preview against the test property with `debug_mode` on: redacted DebugView exports plus the browser's `collect` request payloads. Each item is an acceptance row in §7.

1. **Journeys.** List → product, search (catalogue token and free text), add and remove, cart, begin checkout, purchase: every required parameter present and typed per §1; no §2.1 field in any payload or `page_location`.
2. **Duplicate purchase.** Reload the confirmation page, use the back button, reopen the URL in a new tab, revisit next day: one `purchase` per `transaction_id` in DebugView and in the next day's report.
3. **Currency and value.** `currency` = `Order.currency`; `value` = Σ `price × quantity` = Σ `OrderItem.lineSubtotal` within 0.01; `tax` = `Order.taxTotal`; a string or one-decimal value fails.
4. **Consent declined.** Banner unanswered, then declined: zero `collect` requests and no `_ga` cookie through a purchase; `consent_update` is the only event. Accepted later: events flow from then on.
5. **SKU and variant mapping.** Ten products, three with variants: `item_id`, `item_variant`, `item_sku` and `item_category` equal `Product.sourceId`, `ProductVariant.sourceId`, the stored SKU and the RPT-01 walk result, read from the Command Center read-only; after the test order, `OrderItem.metadata.bcProductId` / `bcVariantId` equal the purchase items.
6. **Reconciliation.** The ANL-01b query, given the test property's `transaction_id` list, returns match, channel, `order_source`, sale or non-sale and the value comparison. Built as two bounded statements: the id lookup on the store-scoped key `(storeId, sourceSystem, sourceId)` with Σ `lineSubtotal` per order, and the period read on `(storeId, orderDate)`; `EXPLAIN (ANALYZE, BUFFERS)` on production before merge (docs/44). Matches outside the period or on a channel outside the allow-list are counted separately and kept out of the in-scope figures; an order with no synced items is "not compared", never a mismatch; a value within a cent of Σ `lineSubtotal` less the order discount (`discount_amount` plus `coupon_discount`; coupons are carried only in the latter) is reported as "after discount" (ANL-DEC-1).
7. **Test property only.** The production property id is absent from the preview bundle and environment.

## 5. What can be built before the dependencies

This dictionary; the ANL-01b reconciliation query over `Order` and `OrderItem` by a list of order ids (fixture-tested, read-only, no schema change); the label vocabulary as a shared type (built in `src/server/services/analytics/purchase-reconciliation.ts`, ANL-01b's allowed path, rather than beside RPT-01's `Classification`); the `order_source` confirmation; the Catalyst consent and tag module as a specification for the commerce lane. `WebsiteMetric` is a daily store aggregate with no item dimension, so item-level storage is an ANL-02 design question; `prisma/schema.prisma` is untouched in ANL-01.

## 6. Decisions surfaced

| ID | Question | Recommendation | Owner |
| --- | --- | --- | --- |
| ANL-DEC-1 | `value`/`price` basis: ex tax (GA4 definition, reconciles to `lineSubtotal`) or inc tax (matches RPT-01 gross sales) | Ex tax, difference named on every page. Also decide whether `value` is before or after order-level discounts: ANL-01b reports a value equal to Σ `lineSubtotal` − `discountTotal` as "after discount" rather than a defect | Product Owner / Finance |
| ANL-DEC-2 | Where `purchase` is emitted: the hosted checkout confirmation page (client-side, cross-domain linking, consent-gated) or server-side from the order record (Measurement Protocol; not consent-gated per visitor, no session attribution) | Client-side with first-party `transaction_id` storage; the Command Center never emits GA4 events | Product Owner / Commerce lead |
| ANL-DEC-3 | Consent mode: basic (nothing before a choice) or advanced (cookieless pings) | Basic | Product Owner |
| ANL-DEC-4 | Google Signals, advertising features, data retention | Off, off, 14 months | Product Owner |
| DAT-POL-7 (existing) | Production property ids per store and read-only service account, **plus a test property for the preview** | Add the test property to the decision | Product Owner |

## 7. Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | §4.1 journeys; ids equal the catalogue rows | DebugView export + read-only catalogue check | NOT RUN |
| WP-02 | §4.1 with an email address typed into search: `search_term` is `[unmatched]`; no §2.1 field anywhere | Network log scan | NOT RUN |
| WP-03 | §4.4 consent declined, then accepted | Network log + cookie jar | NOT RUN |
| WP-04 | §4.2 duplicate purchase | DebugView + next-day report | NOT RUN |
| WP-05 | §4.3 and §4.6 currency, value and reconciliation | ANL-01b output + EXPLAIN | PARTIAL (December 11, 2026): value, tax, currency and coverage logic fixture-tested only, not validated against GA4 data; production `EXPLAIN (ANALYZE, BUFFERS)` for one LifeSupply.ca month (679 orders): the id lookup plans on `orders_storeId_sourceSystem_sourceId_key` with Σ `lineSubtotal` through `order_items_orderId_idx`, 463 ms cold; the period read on `orders_storeId_orderDate_idx`, 17 ms. GA4 side not run until ANL-02 |
| WP-06 | Every funnel figure shows class, coverage and §3.3 labels; with GA4 not configured every GA4 figure reads "not connected", never 0 | Page screenshot | NOT RUN |
| WP-07 | A CAT-01 before/after is "observed change", never "lift", without a recorded comparison group and exposure window | Report text review | NOT RUN |
| WP-08 | §4.7 test property only | Bundle scan + environment listing | NOT RUN |

## Execution and review

- Branch/file owner: ANL-01a lifesupply-data, this file only. ANL-01b lead, `src/server/services/analytics/` and this file; typecheck, lint, format, test and build pass (PR #332).
- Independent reviewer findings: ANL-01b reviewed December 11, 2026, conditional GO; F1 (Incomplete checkouts out of the denominator; re-review N1: status 6 kept in, its orders were placed), F2 (no synced items is not compared), F3 (out-of-period and off-channel matches kept out of the in-scope figures), F4 (discount basis), F6 (one pass, bound 1,500 ids) and F7 (malformed numbers not compared) applied; re-review N2 (a purchase matched to an unfinished checkout counted as a tagging defect) and N3 (coupon discount added) applied; F5 and the rest below as ANL-02 entry conditions. Classification: ANL-01a documentation; ANL-01b read-only code, class A, no caller.
- KPI impact: not yet measurable; no GA4 data exists.
- Open blockers: DAT-POL-7, ARCH-01, DAT-POL-8, DAT-POL-5, ANL-DEC-1 to -4.
- Next task: ANL-02 once DAT-POL-7 and a Catalyst preview exist. Entry conditions from the ANL-01b review: confirm the `order_source` of one Catalyst preview test order and record it in §3.3 (a headless value such as `checkout_api` would fall into "source unknown"); the caller enforces a server-side permission; chunk the id list where a store's monthly purchases exceed 1,500; WP-05 is accepted only with the GA4 side and a witnessed production EXPLAIN.

## Stage closure

The coordinating lead records this task in STATUS.md when the evidence exists. This document is a contract; it proves nothing about tracking, and no figure may cite it as evidence that events are collected.
