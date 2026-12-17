# 46 — Supplier Price Update

**Opened:** December 17, 2026 (UTC), at the product owner's instruction.
**Status:** Stage 1 built (upload, match, propose, review, approve). Stage 2 (sending approved prices to a store) is not built. No part of this feature changes a price in a store today.

## 1. What the owner asked for

A supplier sends a spreadsheet of our cost prices. The owner wants store prices set from it as a multiple of cost, with a different multiple per store: the first use is Best Buy Medical's list at 160% of cost on WellmartMedical.com and 155% of cost on LifeSupply.ca. Asked how the platform should do this, and offered BigCommerce's own bulk import as the quick route, the owner chose a governed workflow in the Command Center.

Before this feature the platform could not do it. Pricing Intelligence (docs/28) prices against competitors, writes one sale price per button press, and never writes a regular price. The catalogue did not know which listings were a given supplier's, and almost no listing carried a cost.

## 2. The workflow

Products → Pricing → **Supplier price updates**.

1. **Upload** the supplier's sheet and give a multiplier for each store that should be priced from it. `1.60`, `160%` and `160` all mean 160% of cost. A bare number between 10 and 100 is refused as ambiguous, and anything that would price at or below cost is refused. A workbook (`.xlsx`) may be up to 1.5 MB and a CSV up to 5 MB, with up to 60,000 rows and the first 40 columns read; §2.4 says where those limits come from.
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
| Needs review | Priced, but held for a person: the change is beyond the threshold either way (25% unless changed at upload, 95% at most), the listing has no current price, the listing's existing sale price would not be below the new regular price, or its existing sale price is below the new cost. |
| No change | The proposed price equals the current one to the cent. |
| Blocked | Cannot be priced from this sheet: no SKU, no usable cost, a cost too large to be a unit cost (a barcode read from the wrong column), SKU not found in the store, SKU matching more than one listing in the store, or SKU appearing more than once in the sheet. |
| Left out | Excluded by the reviewer. It can be restored while the draft is open. |

Blocked lines are kept, with their reason. A list that silently drops what it could not price cannot be told apart from a supplier who stopped carrying the product. A SKU the sheet repeats is blocked on every occurrence, because two rows for one listing usually carry two costs and nothing in the sheet says which is right. A SKU that matches several listings in one store names none of them, for the same reason.

Listings the store no longer has (retired products, docs/27 §5.5.1) are never matched.

### 2.4 Size limits, and where they come from

A workbook is read as a stream, one row at a time, one worksheet only. Loading it whole costs hundreds of times its size on disk: independent review measured about 850 MB for a 2.6 MB workbook, on a web service with 512 MB that idles near 270 MB. Streamed, a real supplier catalogue of about 15,500 lines (1.0 MB on disk) added about 40 MB, a made-up 0.9 MB workbook about 80 MB, and a 1.9 MB one about 180 MB; a 4.8 MB CSV of 52,000 lines added about 65 MB. Hence 1.5 MB for a workbook and 5 MB for a CSV, and one sheet read at a time in the process: a second upload while one is being read is told to try again.

A workbook is a zip, and nothing fixes the order of its parts. Excel writes the part naming the worksheets first, and those workbooks stream. Some generators write it last; the stream cannot tell their worksheets apart, so those are read whole, and only when the file is under 250 KB. A larger one is refused with a request for CSV.

Costs are read strictly. A comma is a thousands separator only when exactly three digits follow it; `12,50` is refused, not read as 1,250.

## 3. Controls

- **Flag.** Every mutation re-checks `pricing.intelligence`. The export and the read pages are not gated on it, following the pricing-run export: tripping the flag must stop new activity, not withhold a stored list.
- **Permissions.** View: `pricing.view`. Upload and cancel: `pricing.create_runs`. Include, leave out, restore: `pricing.review_recommendations`. Approve: `pricing.approve_recommendations`. Export: `pricing.export`.
- **Audit.** Creation, each decision (with the count of lines and the reason or line ids), approval, cancellation and each export write an audit entry. The export carries supplier costs, so who took it out is recorded.
- **One thing at a time.** A line decision, an approval and a cancellation on the same update each take that update's row lock inside a transaction and re-check that it is still a draft, so a line cannot change under an approval already recorded, and the count of lines written to the audit entry is the count approved. All the drafts from one upload are stored under one transaction: a failure on the second store leaves nothing behind for a retry to duplicate.
- **Export.** Text that came from the supplier's sheet (SKU, name) is written as plain text when it starts with `=`, `+`, `-` or `@`, so opening the export in a spreadsheet cannot run it as a formula.
- **No route to a store.** The feature's modules import no BigCommerce client, import no HTTP client and call no `fetch`, use no raw SQL, name neither write-back flag, and write only their own two tables, plus audit entries through the shared audit writer. A test walks every source file under the feature's three directories and fails if any of that changes.
- **Data.** Two tables, `supplier_price_updates` and `supplier_price_update_items` (migration `20261217040000_supplier_price_update`). Supplier costs live in the database only. The repository is public: a supplier's sheet is never committed to it, and no cost appears in these documents.

## 4. What stage 1 does not do

- It does not change a price, a cost or anything else in BigCommerce. An approved update is a recorded decision.
- It does not refresh prices at approval. The current prices shown are as of the last catalogue sync before the upload; stage 2 must read the live price again before any write.
- It does not record the costs against the catalogue (`ProductVariant.costPrice`, `SupplierProduct`). The costs are held on the update's own lines.
- It does not match on anything but the SKU. If a supplier's item numbers differ from the store's SKUs, those lines are blocked as not found, and the count says so.
- It cannot recover a leading zero that a spreadsheet has already dropped. An item number stored as a number in a workbook arrives without its zeros and is matched as written.
- It does not follow a listing that changes after the draft is built. If the sync removes a matched variant, the line keeps its status and loses its link; stage 2 must refuse a ready line with no listing.
- It does not stop the person who uploaded a sheet from approving it, and anyone who may upload may cancel an approved update. Both are the owner's to tighten.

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

**Checks.** Type check, lint, format, the unit suite and the production build, run locally on the branch and again by CI.

**Independent review.** The first review returned NO-GO on one point, that a workbook within the size limit could exhaust the web service's memory, and confirmed it found no path from the feature to a store. Its findings were addressed in a second commit: the streamed reader and measured limits (§2.4), the row lock (§3), a ceiling on costs and on the stored percent change, plain-text export cells, a wider source-reading test, strict reading of commas, and the smaller points listed in §4.

**The real sheet, read locally.** The supplier's catalogue was read from a copy outside the repository: one visible worksheet, headings on the second row under a disclaimer, about 15,500 lines, every one with an item number and a cost, no item number repeated. The reader chose the item number, the cost (not the suggested retail price beside it) and the description without being told. The sheet also carries manufacturer, category, barcode, suggested retail price, a heavy-item fee on a few hundred lines and a taxable flag, none of which stage 1 uses.

**Match rate, sampled.** A sample of 240 item numbers, every sixty-fifth in sorted order, was looked up in the production catalogue with one read-only query: 93% matched a live listing on WellmartMedical.com and 85% on LifeSupply.ca. A sample, not the full match; the draft gives the exact figures.

**At full size, locally.** Uploading the real sheet for both stores on the built application, against a local database, stored both drafts (about 31,000 lines) in about nine seconds, added about 125 MB to the server process at its peak, and the review pages answered in about a third of a second. The local catalogue holds a handful of test listings, so every line was "not found" there: this measured size, not pricing.

**The flow, locally.** Upload, review, include by reason, leave out, restore, approve, cancel and export were driven in a browser with a made-up eleven-line workbook whose SKUs do exist locally. Counts and prices matched hand calculation, the pages had no sideways overflow at 1440 or 390 wide, and no script error was raised. That run was before the review fixes; after them the unit suite and the full-size run above were repeated, not the eleven-line flow.

**Not verified.** The upload on production: the production database has a tenth of a CPU, and storing about 31,000 lines in one transaction there has not been timed. Prices against the production catalogue, which only the first real draft will show. A phone. The browser runs were one-off scripts, not part of the Playwright suite.
