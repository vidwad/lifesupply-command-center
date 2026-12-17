# 46 — Supplier Price Update

**Opened:** December 17, 2026 (UTC), at the product owner's instruction.
**Status:** Stage 1 built (upload, match, propose, review, approve). Stage 2 (sending approved prices to a store) is not built. No part of this feature changes a price in a store today.

## 1. What the owner asked for

A supplier sends a spreadsheet of our cost prices. The owner wants store prices set from it as a multiple of cost, with a different multiple per store: the first use is Best Buy Medical's list at 160% of cost on WellmartMedical.com and 155% of cost on LifeSupply.ca. Asked how the platform should do this, and offered BigCommerce's own bulk import as the quick route, the owner chose a governed workflow in the Command Center.

Before this feature the platform could not do it. Pricing Intelligence (docs/28) prices against competitors, writes one sale price per button press, and never writes a regular price. The catalogue did not know which listings were a given supplier's, and almost no listing carried a cost.

## 2. The workflow

Products → Pricing → **Supplier price updates**.

1. **Upload** the supplier's sheet (`.xlsx` up to 3 MB or `.csv` up to 8 MB, and up to 60,000 rows; a workbook is unpacked whole in memory and the web service is small, so a larger list goes up as CSV) and give a multiplier for each store that should be priced from it. `1.60`, `160%` and `160` all mean 160% of cost. A bare number between 10 and 100 is refused as ambiguous, and anything that would price at or below cost is refused.
2. **One draft per store** is stored. Every sheet line is matched to that store's live listings by SKU, ignoring case and surrounding space, and given a proposed regular price of cost times the multiplier.
3. **Review.** The page shows which columns were read, counts by status, the reasons lines are blocked or held, and every line with cost, current price, sale price, proposed price and percent change. Lines held for review are included or left out one at a time or by reason.
4. **Approve.** Approval covers the lines that are ready at that moment and fixes the draft. It records a decision and nothing else.
5. **Export** the whole draft as CSV at any point, including the lines that could not be priced.

### 2.1 Reading the sheet

A supplier's list is not written for us. The reader looks down the first 25 rows for a heading row that has both a SKU column and a cost column, so a title and a date above the headings are fine. It recognises the common names for each (`SKU`, `Item #`, `Part Number`; `Cost`, `Dealer Price`, `Your Cost`, `Net Price`) and prefers a cost column over one called only `Price`. The review page states which two columns it used. When it picks wrong, or finds none, the upload form takes the worksheet name and the two column headings outright.

### 2.2 The arithmetic

Cost times multiplier is computed in whole cents with integer arithmetic and rounded half up, because `12.35 × 1.6` is `19.759999999999998` in floating point. Rounding is the operator's choice per upload: exact to the cent, or up to the next `.99` or `.95`. The two charm roundings only round up, so the margin is never below the multiplier.

### 2.3 What happens to each line

| Status | Meaning |
|---|---|
| Ready | Priced, and the change is within the review threshold. |
| Needs review | Priced, but held for a person: the change is beyond the threshold either way (25% unless changed at upload), the listing has no current price, or the listing's existing sale price would not be below the new regular price. |
| No change | The proposed price equals the current one to the cent. |
| Blocked | Cannot be priced from this sheet: no SKU, no usable cost, SKU not found in the store, SKU matching more than one listing in the store, or SKU appearing more than once in the sheet. |
| Left out | Excluded by the reviewer. It can be restored while the draft is open. |

Blocked lines are kept, with their reason. A list that silently drops what it could not price cannot be told apart from a supplier who stopped carrying the product. A SKU the sheet repeats is blocked on every occurrence, because two rows for one listing usually carry two costs and nothing in the sheet says which is right. A SKU that matches several listings in one store names none of them, for the same reason.

Listings the store no longer has (retired products, docs/27 §5.5.1) are never matched.

## 3. Controls

- **Flag.** Every mutation re-checks `pricing.intelligence`. The export and the read pages are not gated on it, following the pricing-run export: tripping the flag must stop new activity, not withhold a stored list.
- **Permissions.** View: `pricing.view`. Upload and cancel: `pricing.create_runs`. Include, leave out, restore: `pricing.review_recommendations`. Approve: `pricing.approve_recommendations`. Export: `pricing.export`.
- **Audit.** Creation, each decision (with the count of lines and the reason or line ids), approval and cancellation each write an audit entry.
- **No route to a store.** The feature's modules import no BigCommerce client, perform no outbound request, do not reference `pricing.writebacks` or `external.writebacks`, and write only their own two tables. A test reads the source of every file in the feature and fails if any of that changes.
- **Data.** Two tables, `supplier_price_updates` and `supplier_price_update_items` (migration `20261217040000_supplier_price_update`). Supplier costs live in the database only. The repository is public: a supplier's sheet is never committed to it, and no cost appears in these documents.

## 4. What stage 1 does not do

- It does not change a price, a cost or anything else in BigCommerce. An approved update is a recorded decision.
- It does not refresh prices at approval. The current prices shown are as of the last catalogue sync before the upload; stage 2 must read the live price again before any write.
- It does not record the costs against the catalogue (`ProductVariant.costPrice`, `SupplierProduct`). The costs are held on the update's own lines.
- It does not match on anything but the SKU. If a supplier's item numbers differ from the store's SKUs, those lines are blocked as not found, and the count says so.

## 5. Stage 2: sending approved prices to a store (not built)

Stage 2 would be the first bulk price write the platform makes and the first write of a regular price. Today's rules, enforced by tests, are that exactly one module can change a storefront price, that it writes `sale_price` only, and that it writes one recommendation per button press with no loop, batch or background job. Stage 2 widens all three on purpose, so its design is set out here for the owner before any of it is built.

Proposed controls, following the existing write path (docs/28, DP-6):

1. Its own flag, off by default and in the kill-switch set, required together with `pricing.intelligence` and `external.writebacks`. The switch is the owner's.
2. The existing `pricing.writeback_bigcommerce` permission. Approving is not enough.
3. Only an approved update, and only its ready lines.
4. Per line, a read of the live listing first. The write is refused when the live SKU differs from the matched SKU, and when the live regular price is no longer the price the reviewer saw.
5. A log row holding the old price before each request goes out, so every line can be rolled back, and a rollback action for the whole update.
6. A new, narrow client method that sets `price` and nothing else, beside the existing one that sets `sale_price` and nothing else.
7. Batches started by a person, of a bounded size, with a stop on the first unexpected response, rather than one unattended run over the whole list.
8. No AI, no browser automation, no scheduler.

Open decisions for the owner before stage 2:

- **Sale prices.** Whether an existing sale price is left alone, cleared, or blocks the line.
- **Cost in the store.** Whether the supplier's cost is also written to the listing's cost field, which would make margins visible in BigCommerce and in the Command Center's reports.
- **Batch size and pace** for the first live run, and which store goes first.
- **Variants.** Listings with options hold prices per variant; the first run should say whether those are included.

## 6. Verification record

Checks run locally on the stage 1 branch: type check, lint, format, the unit suite, the production build. The upload, review, decision, approval, cancel and export flow was driven in a browser against the built application and a local database with a made-up eleven-line workbook: both stores' drafts were built from one upload, the counts and prices matched hand calculation, the pages had no sideways overflow at 1440 or 390 wide, and no script error was raised.

Not verified: a real supplier sheet, which has not been seen; a list of thousands of lines against the production catalogue and database; and a phone.
