# 47 — Product Intelligence

**Status:** Phase 1 built (owner's request of December 30, 2026). Reads only.

## 1. Purpose

Products & Catalog says what products there are; Product Studio improves their listings; Pricing
Intelligence sets their prices. Product Intelligence says **which products to focus on, and why**:
for each store and period, every product sold, its trend, its margin where a cost is known, and the
commercial classifications its evidence supports, each with a recommended action. It sits under
Products in the menu, at `/products/intelligence`, for anyone with `products.view`; costs and
margins are shown only to those who also hold `pricing.view`.

## 2. Data, and what it does not yet cover

Measured on production, December 30, 2026:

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
risk, then declining, listing gap, growth, cost unknown, emerging, core, lapsed).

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

The target margin is the enabled pricing rule's (from its minimum cost multiplier), else 30%.

## 4. Performance

One sales query per store and period, bounded by the store and order date and served by
`orders_storeId_orderDate_idx` (281 ms on production for a year), then four set queries for the
products' facts, one after another (variants, the store's supplier sheets, Studio publishes). The
result is shared per store and period for thirty minutes and served stale while the next load runs;
it is not warmed at start.

## 5. Next phases

1. **Phase 2:** links from each row to its Product Studio project, Pricing Intelligence and supplier
   costs; an intelligence view on the product page; a push to raise cost coverage.
2. **Phase 3:** product-level traffic, conversion and advertising, once GA4 item data and the Ads
   data are connected; conversion-issue and advertising-return classifications.
3. **Phase 4:** alerts, tasks for recommended actions through the existing workflow and approvals,
   and a timeline of price, cost, listing and campaign changes against results.
