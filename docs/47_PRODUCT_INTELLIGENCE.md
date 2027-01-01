# 47 — Product Intelligence

**Status:** Phases 1 and 2 built (owner's requests of December 29, 2026); PI-01, the metric contract,
profitability view and source status, built December 30, 2026 (`docs/48`). Reads only.

## 1. Purpose

Products & Catalog says what products there are; Product Studio improves their listings; Pricing
Intelligence sets their prices. Product Intelligence says **which products to focus on, and why**:
for each store and period, every product sold, its trend, its margin where a cost is known, and the
commercial classifications its evidence supports, each with a recommended action. It sits under
Products in the menu, at `/products/intelligence`, for anyone with `products.view`; costs and
margins are shown only to those who also hold `pricing.view`.

## 2. Data, and what it does not yet cover

Measured on production, December 29, 2026:

- **Sales lines:** every sale order in the last 90 days carries its line items, and 99% of lines
  resolve to a catalogue product. Revenue is line sales before tax, counted through the shared sale
  rule (cancelled and refunded orders, failed and refunded payments, retired orders and seed rows
  excluded), one store at a time.
- **Costs:** the weak point. Only 16 of the 4,100 products sold in the past year carry a cost in
  BigCommerce. The latest Best Buy Medical price sheet supplies a cost for 1,696 of the 3,663 sold
  products, about 35% of revenue. A product's cost is the store's own when every priced variant has
  one, else the supplier sheet's for that listing (heavy-item fee included, as the price update adds
  it), else **unknown**. Only lines a price was proposed from count (not lines the update blocked or
  excluded, nor new or off-list lines); an approved update is preferred to a draft, and a draft's
  cost is marked "draft"; a product whose lines in that update disagree (a line per variant at
  different costs) has no single cost and stays unknown. A supplier cost rise compares the sheet's
  cost before the heavy-item fee with the previous approved sheet's, which never includes it. Unknown is never zero: the product has no margin, is
  classified "Cost unknown", and is left out of every margin figure; the page states the share of
  revenue each source covers.
- **Not yet available:** product-level traffic and conversion (needs the GA4 item report),
  advertising spend and return (needs Google and Microsoft Ads data), and stock and lead times.

The page shows a data-quality strip: dates, currency, line coverage in the period and in the
period before (which every trend compares with), product matching, cost coverage, the last order
sync, and when the figures were computed. Listings the store removed are left out of the rows, the
totals and the core threshold. Revenue is before order-level discounts, as elsewhere in the app.

Costs, margins and the two classifications that reveal them ("Margin risk", "Cost unknown") are
shown only with `pricing.view`, including the classification filter in the address and the
"needing attention" count.

## 3. Classifications

Plain thresholds, written once in `src/server/services/product-intelligence/classify.ts` and shown
on the page. A product may carry several; its recommended action is the most pressing one (margin
risk, then declining, listing gap, above market, growth, room to raise, repeat purchase, cost unknown, emerging, core, lapsed).

| Classification | Rule | Action |
|---|---|---|
| Growth opportunity | Revenue up 20%+ on the period before, 5+ units, margin at or above target (or no cost) | More exposure |
| Core performer | Top 10% of the store's sellers by revenue, not down 30%+ | Keep available and competitive |
| Emerging | 3+ units after none in the period before | Research and test |
| Declining | Still selling, revenue down 30%+ on a period before with $200+ | Find out why |
| Margin risk | Known margin below target, or the supplier's latest cost up 5%+ | Review price or supplier |
| Listing gap | Sold, fewer than 2 photos or under 300 characters, nothing from Studio | Improve in Product Studio |
| Lapsed | Sold in the last year, not this period | Reactivate or retire |
| Cost unknown | Sold, no store or supplier sheet cost | Find its cost |
| Above market (phase 2) | Store price 25%+ above the median CAD asking price of 3+ sellers in its Studio research | Compare with those sellers |
| Room to raise (phase 2) | Store price 25%+ below that median, margin at target where known | Test a higher price |
| Repeat purchase (phase 2) | 3+ customers bought it in two or more orders over the year, a quarter or more of its buyers | Consider a replenishment reminder |

The target margin is the enabled pricing rule's (from its minimum cost multiplier), else 30%.

## 4. Performance

One sales query per store and period, bounded by the store and order date and served by
`orders_storeId_orderDate_idx` (281 ms on production for a year), then four set queries for the
products' facts, one after another (variants, the store's supplier sheets, Studio publishes). The
result is shared per store and period for thirty minutes and served stale while the next load runs;
it is not warmed at start.

## 5. Phase 2 (built December 29, 2026)

Measured first on production: of the 4,100 products sold in the past year, 712 have a market median
from their Product Studio research (366 projects in CAD, comparable with the stores' prices; 432 in
USD, which are not compared); Pricing Intelligence has no runs yet; and only 30 carry a positive
stock level, the stores being fulfilled by suppliers, so stock is not used.

- **Market price:** each product's store price against the median new-condition CAD asking price
  in its Studio research (US prices converted at the latest stored Bank of Canada rate since
  2026-12-31, docs/27 §2.9, with the rate named under the products table; other currencies left out) (at least three such prices; used, refurbished and open-box prices left
  out), from the live project with the most recent such research. Compared only when every priced
  variant of the product has one price, since a pack and a single unit are not one price against one
  market. Above market and Room to raise classifications and a "vs market" column with the median.
- **Repeat purchase:** registered buyers who bought the product in two or more orders over the year
  (guest orders cannot be told apart), counted in the same sales read, and the Repeat purchase classification for replenishment reminders.
- **Studio:** each row links to the product's live Studio project with its status, or offers to
  start one (for those who may use the Studio).
- **By category:** a view rolling products up by store category: products sold, revenue, trend,
  estimated margin with its coverage, growth opportunities and products needing attention.
- **Costs to find:** a view of the products sold with no known cost, largest revenue first, with the
  supplier marker and the share of revenue each would bring into the margin figures.
- **Product page:** a Product Intelligence card on each product's page, from the same figures (90
  days), in its own Suspense boundary; if the figures cannot be loaded the card is left out and the
  page is unaffected. The page's older "Sales — last 90 days" card and variant cost columns were
  brought into line on December 29, 2026 (`products/sale-lines.ts`): the card counts orders through
  the shared sale rule (before, only cancelled orders were left out), takes gross profit and margin
  only over lines with a known cost (a cost of zero is unknown; on production none of the 2,876
  recent lines carried a gross profit and 4 a cost, so every product showed a 0% margin), says how
  many lines that covers, leaves out seed orders, and shows cost, margin and gross profit on the
  variants table, the Sales card and the assistant's figures only with `pricing.view`. The same day
  the owner extended that to the page's Supplier mappings cost, the Cost and Margin columns of the
  `/products` list, the "Min Cost" column of the products CSV export (which now also reads a cost of
  zero as unknown), the supplier page's Cost column and the assistant's `top_products` tool (which
  leaves out cost and margin and says so); `cost-visibility.test.ts` and the assistant tool tests
  hold each of them. The Sales card's margin is from each order line's recorded cost (BigCommerce's
  `cost_price_inc_tax` against an ex-tax subtotal), not the current cost the Product Intelligence
  card uses, so the two can differ. The owner then extended the rule to the rest of the app: the
  dashboard's low-margin board, the AI dashboard snapshots (assistant, analyst, agents) and the
  shared AI briefing, which no longer lists per-product margins at all because every
  `dashboard.view` reader sees it; order-line unit cost and margin, the order's estimated gross
  profit and margin, the orders list's Margin column, the orders CSV export's margin column and the
  assistant's order tools; and Product Studio's store cost and margin on the project page and in its
  PDF. Company-level figures (period gross profit and margin, sales overview) stay with the financial
  permissions they already need.

The market, margin and cost views and classifications are shown only with `pricing.view`.

## 6. Next phases

The marketing and profitability work is now planned and tracked in
`docs/48_PRODUCT_INTELLIGENCE_MARKETING_ROI_PLAN.md` (stages PI-01 to PI-05), which also corrects
two points above: the store cost is used only when its variants agree (no average), and the
"revenue" figure is gross product sales, before order discounts and partial refunds.

1. **Phase 3:** product-level traffic, conversion and advertising, once GA4 item data and the Ads
   data are connected; conversion-issue and advertising-return classifications.
2. **Phase 4:** alerts, tasks for recommended actions through the existing workflow and approvals,
   and a timeline of price, cost, listing and campaign changes against results.
