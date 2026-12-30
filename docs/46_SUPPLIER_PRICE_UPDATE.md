# 46 — Supplier Price Update

**Opened:** December 17, 2026 (UTC), at the product owner's instruction.
**Status:** Stage 1 built (upload, match, propose, review, approve). The full-catalogue stage built (§7: new products, listings no longer on the list, the heavy-item fee, bulk decisions). Stage 2, first part, built behind a switch that is off and must stay off until the open items in §5.1 are closed (sending approved regular prices to a store, with rollback). Stage 2, second part, built behind a switch of its own that is off (§5.4: hiding listings the supplier no longer lists, with put-back). Creating new products in a store is not built. While `pricing.supplier_price_writes` and `pricing.supplier_listing_archive` are off, no part of this feature changes anything in a store.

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

### 2.4 Reading a workbook, and the limits

A workbook is read by this feature's own reader, not by the general spreadsheet library the application uses to write exports. Two independent reviews found that library unfit for the job on a web service with 512 MB that idles near 270 MB: loaded whole, a 2.6 MB workbook took about 850 MB; and its streaming reader returned blank text for most reads of a small workbook saved by Excel, depending on timing.

The reader is short and strict. A workbook is a zip of XML parts, and it:

- reads the zip's directory itself, once, and works from that one reading throughout. A zip that could be read two ways (zip64 records, entry counts that disagree, two entries of one name, bytes after the end record, a local header that names another entry) is refused: the third review got a 700 MB part past an earlier version by making the directory say one thing to the size check and another to the unzip library;
- refuses the file before unpacking anything when the worksheet and the shared strings together declare more than 16 MB;
- unpacks only the list of sheets, the shared strings and the one worksheet asked for, with the platform's own inflater and a hard limit on its output set to the length the directory declared. Unpacking stops at that length. The fourth review showed why the limit has to be the inflater's own: the library used before it kept decoding past a full buffer and threw the surplus away, so a 1.4 MB file was accepted after nineteen seconds of work;
- checks each part against that length and its checksum, so a damaged file is refused and never read as a shorter list;
- walks the worksheet a row at a time with plain forward searches, so the work grows with the size of the file and not its square; counts the rows itself instead of believing the row numbers in the file; keeps the first 40 columns and the first 200 characters of a cell; and refuses a single row or shared string of more than 1 MB, a row of more than 16,384 cells, and more than 400,000 shared strings;
- reads a tag's attributes in order, so a `>` inside a value does not end the tag and text inside one value is never taken for another attribute;
- refuses XML it does not read exactly: comments, CDATA sections, processing instructions, an encoding other than UTF-8, an end tag written with a space, an element opened and never closed, a shared string that is not there. No spreadsheet program writes these in a worksheet. A grid read wrong without complaint is the worst outcome, and a refusal costs a re-save;
- is synchronous and uses no temporary files, so the same bytes give the same grid every time.

Limits: a workbook up to 1.5 MB on disk, a CSV up to 5 MB, about 60,000 lines, and at most 50,000 stored lines per upload across its stores; past that the operator is asked to upload one store at a time. One sheet is read at a time in the process.

Measured with this reader, as memory added at the peak in a fresh process: the real supplier catalogue (about 15,500 lines, 1.0 MB on disk) about 54 MB in a third of a second; a 4.8 MB CSV of 52,000 lines about 57 MB. Workbooks made by me and by the fourth review to be as costly as the limits allow (60,000 rows of cells, 16 MB of unique shared strings, cells crowded with attributes, rich text, character references, names that begin like the ones read) took at most about a second and about 105 MB. That is the measured worst, not a proven bound: the web service idles near 270 MB of 512 MB, which leaves room for it, and one sheet is read at a time. The reviews' attack files (a 400 MB cell in a 0.4 MB file, 3.4 million rows carrying one row number, a part hidden from the size check, a part that unpacks past its declared length, eighty thousand unclosed cells, files cut short or corrupted) are each refused within a few tens of milliseconds, the two that blocked the fourth review in one or two.

A numeric cell that Excel stored in scientific notation, as it does for a cost under ten cents, is read as plain digits; text that merely looks like such a number, whether typed or produced by a formula, is left as written, and a number keeps all fifteen of its significant digits.

Costs are read strictly. A comma is a thousands separator only when exactly three digits follow it; `12,50` is refused, not read as 1,250.

## 3. Controls

- **Flag.** Every mutation re-checks `pricing.intelligence`. The export and the read pages are not gated on it, following the pricing-run export: tripping the flag must stop new activity, not withhold a stored list.
- **Permissions.** View: `pricing.view`. Upload and cancel: `pricing.create_runs`. Include, leave out, restore: `pricing.review_recommendations`. Approve: `pricing.approve_recommendations`. Export: `pricing.export`.
- **Audit.** Creation, each decision (with the count of lines and the reason or line ids), approval, cancellation and each export write an audit entry. The export carries supplier costs, so who took it out is recorded.
- **One thing at a time.** A line decision, an approval and a cancellation on the same update each take that update's row lock inside a transaction and re-check that it is still a draft, so a line cannot change under an approval already recorded, and the count of lines written to the audit entry is the count approved. All the drafts from one upload are stored under one transaction: a failure on the second store leaves nothing behind for a retry to duplicate.
- **Export.** Text that came from the supplier's sheet (SKU, name) is written as plain text when it starts with `=`, `+`, `-` or `@`, so opening the export in a spreadsheet cannot run it as a formula.
- **No route to a store.** The feature's modules import only from a fixed list of modules, none of which reaches a store; they call no `fetch`, use no raw SQL, name neither write-back flag, and write only their own two tables, plus audit entries through the shared audit writer. A test walks every source file under the feature's three directories and fails if a file imports anything off the list or writes to another table. The test reads source text, so it is a tripwire for an honest change, not proof against a determined one; the review of each change is the other half.
- **Data.** Two tables, `supplier_price_updates` and `supplier_price_update_items` (migration `20261217040000_supplier_price_update`). Supplier costs live in the database only. The repository is public: a supplier's sheet is never committed to it, and no cost appears in these documents.

## 4. What stage 1 does not do

- It does not change a price, a cost or anything else in BigCommerce. An approved update is a recorded decision.
- It does not refresh prices at approval. The current prices shown are as of the last catalogue sync before the upload; stage 2 must read the live price again before any write.
- It does not record the costs against the catalogue (`ProductVariant.costPrice`, `SupplierProduct`). The costs are held on the update's own lines.
- It does not match on anything but the SKU. If a supplier's item numbers differ from the store's SKUs, those lines are blocked as not found, and the count says so.
- It cannot recover a leading zero that a spreadsheet has already dropped. An item number stored as a number in a workbook arrives without its zeros and is matched as written.
- It does not follow a listing that changes after the draft is built. If the sync removes a matched variant, the line keeps its status and loses its link; stage 2 must refuse a ready line with no listing.
- It does not stop the person who uploaded a sheet from approving it, and anyone who may upload may cancel an approved update. Both are the owner's to tighten.

## 5. Stage 2: sending approved prices to a store (design; see §5.1 for what is built)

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

### 5.1 Stage 2, first part: sending regular prices (built, switched off; judged fit for a ten-line trial, which awaits the owner's decisions)

The owner asked for stage 2 on December 17, 2026 and decided the open points:

- **Sale prices:** a listing that is on sale in the store is skipped, not written. It stays on the send page for a person. "On sale" here means a sale price on the listing or its product: price lists, customer-group prices and promotions are not read, which matters most for LifeSupply.ca.
- **Variants:** a variant with its own SKU gets its own price. A product without options is written on the product.
- **New products:** to be created as hidden drafts from the whole sheet line. Not built yet.
- **Archive:** hide and make not purchasable, keeping the record. Built, behind its own switch (§5.4).
- **Cost in the store:** not written. The owner's rule is that an existing listing gets its price and nothing else (§7.6.1).

What is built:

| Piece | Where | What it does |
|---|---|---|
| Regular price writer | `src/server/integrations/bigcommerce/regular-price-write.ts` | One request body, one key: `price`. A positive amount in whole cents, or no request. |
| Listing reader | `src/server/integrations/bigcommerce/listing-read.ts` | GET only: a product's or variant's SKU, price, sale price and base variant. Refuses an answer for another record. |
| Rules | `src/server/services/pricing/supplier-price-send/rules.ts` | Pure decisions: write, already there, skip or refuse; and the same for putting a price back. |
| Send service | `.../supplier-price-send/send.ts` | The gates, the lease, the loop, the log, the audit entry. The only importer of the writer. |
| Read side | `.../supplier-price-send/send-read.ts` | Counts, flags and lists for the page. No route to a store. |
| Page and actions | `src/app/(dashboard)/products/pricing/supplier-sends/` | "Send prices to the store", reached from an approved update. Separate from the review pages, whose guard tests still forbid them any route to a store. |

Controls, as built:

1. Three flags must be on: `pricing.intelligence`, `pricing.supplier_price_writes` (new, off by default, in the kill-switch set and the health probe) and `external.writebacks`. The switch is the owner's.
2. The `pricing.writeback_bigcommerce` permission, checked in the action and again in the service. Approving is not enough.
3. Only an approved update, and only its ready price lines for listings the store has. The listing must belong to the update's store. A send also needs an Approval row of its own (type `supplier_price_send`, tied to the update), asked for on the send page and decided on the Approvals page by someone holding `pricing.approve_recommendations`. Owner decision, December 18, 2026: the row is required, and the person who approved the update may also approve the send, so the control is that the record exists in the standard place, not that two people were involved. Putting prices back needs no approval. Each batch's audit entry names the approval and the update's approver it relied on. An approval once given cannot be taken back: cancelling the update stops a send for good, and the flags stop it for now. For that reason approval can be asked for only while all three flags are on, so that none has been asked for before the switch is first turned on. That is as far as it goes: a request made while the flags are on can be decided after they go off, and an approval given before the kill switch is tripped authorises sending again the moment the flags return. The flags stop a send for now; only cancelling the update stops it for good. The seed gives `pricing.writeback_bigcommerce` to Super Admin only and `pricing.approve_recommendations` to Super Admin and Executive, so a Super Admin can upload, approve, ask, approve the send and send alone; roles can be edited in Admin, and the grants in production should be read before the trial.
4. Each line is read from the store first. Refused: a live SKU that differs from the one reviewed, or that cannot be compared; a price at or below cost; a listing the store no longer has; a listing with no regular price reviewed or none in the store, because it could not be put back. A product whose answer does not say whether it has a base variant is not placed on a guess: the read counts as failed and stops the batch. Skipped: a listing on sale; a live price that is no longer the price reviewed. A store that already shows the target price is marked sent with no write.
5. A log row with the old price is written before the request. The store's answer must repeat the price sent, or the line is failed and the batch stops. A price the store rejects for one listing (400, 404, 409 or 422) leaves that line to be tried again after every line that has had no turn, and the batch carries on. Three such rejections in a row, among lines not already being tried again, stop the batch, because that is more likely the request than the listings; ten in a row among lines being tried again stop it too. When a write's outcome is unknown (no answer, an error on the store's side, an answer that did not repeat the price), the next batch reads that listing before any new line, and if the price is there it marks that attempt as sent. An attempt the store rejected or refused outright is never marked sent, even if someone later sets the same price by hand. An attempt that was only judged, from one reading, not to have landed is marked sent if its price is later found on the listing, since a store can apply a write late (see the fifth review below); that cannot be told apart from a person setting that exact price by hand.
6. A batch is one press of 10, 50 or 200 lines, at most a minute of new lines, one batch per update at a time (a lease only its holder can release), and it stops at the first answer it does not expect. Before every request that changes a price it reads the flags and the update's status again, so the kill switch or a cancellation stops a batch that is already running. The form needs a ticked confirmation that it changes live prices.
7. Rollback, per update and in the same batches, also after the update has been cancelled: the old price is put back only where the store still shows the price that was sent. It takes sent attempts and attempts of unknown outcome alike, so a price whose answer was lost can be put back without a send batch having read it first; where the store shows the old price, such an attempt is recorded as never having landed. A rollback the store rejects is marked to be tried again and goes behind the rows not yet rejected; three in a row among rows not yet rejected stop the batch, and ten in a row among rows being tried again. Not put back: a line the store already showed at the new price when it was read (this update did not write it); a price someone has changed since; a listing the store no longer has, or whose SKU has changed since. A listing put on sale after the send still has its regular price put back. Rollback needs the same three flags as sending, so the kill switch stops both: to stop sending and still put prices back, cancel the update and leave the switches on. A variant that took its price from its product is given that price explicitly, so the shopper's price is restored but the variant no longer follows its product.
8. No scheduler and no AI. One background function can reach the send, by a run a person starts (§5.3). The local catalogue is not edited: the product sync reads the new price.

What BigCommerce's own reference says, read on December 17, 2026, and what it leaves open:

- A product carries `id`, `sku`, `name`, `price`, `sale_price` and `base_variant_id`, and an update answers with `{ data: product }`. `base_variant_id` is the base variant of a product without options and is null for a product with real variants. The code places a line by that: the product when the line's variant is the base variant, the variant when the product has none.
- A variant's `price` that is null takes the product's price, and its `sale_price` likewise. The code reads both that way.
- The reference does not say whether an update may carry `price` alone. It lists no required field for either update. The first live batch settles it.
- Limits are per store and shared by every app on it: 150 requests in 30 seconds on some plans, 450 on others. A 200-line batch can make several hundred requests in a minute, so on a smaller plan it may be answered with 429. The batch then stops and says so; nothing is lost, and the next press carries on. Pacing by the limit headers, and BigCommerce's batch updates (10 products or 50 variants a request), are for the supervised background run.

**The switch `pricing.supplier_price_writes` stays off: the owner decided on December 18, 2026 that no live trial runs yet.** Seven independent reviews have read this path. No review clears the switch: that is the owner's. The fifth (of PR #358), the sixth (of PR #359) and the seventh (of PR #360) judged the code fit for one thing: a supervised trial of an update of ten lines on one store, under the operator rules in §5.2, which the sixth and seventh each had corrected. Neither judged it fit for batches of fifty or two hundred, and the page offers a batch of ten and no other size. The trial needs `external.writebacks` on, which is the platform's gate for every write-back path; each such path also has a flag of its own.

The third review (of commit `1cc1e9e`) found the items below, each reproduced against a mocked store and none reachable while the switch is off. The follow-up change answers them as follows:

1. **A price of unknown outcome could be stranded if the local listing was retired or its variant unlinked before it was read again.** A line set aside without the store's price being read (no usable link, the listing gone, or a SKU that does not match) no longer concludes anything about its earlier attempts: their rows are left as they are, and a rollback settles them from the ids the rows hold.
2. **Three rollback rows the store rejected every time blocked the rows behind them.** A rejected rollback row is marked to be tried again and goes behind every row not yet rejected, so it can hold nothing up. Three rejections in a row still stop a batch.
3. **The page could not start a rollback the service supported.** The page's count and the rollback's query now share one definition of what can be put back, sent or of unknown outcome, and the reviewed update links to the send page whenever it is approved or was cancelled after approval.
4. **"Read before anything else" failed after one failed re-read.** A line of unknown outcome that cannot be read keeps that standing, and is still the first thing the next batch reads.
5. **Twenty-six of a hundred single-clause breakages passed the tests.** The tests now include rows of a second update and a second line, and each item here has its own. Broken one clause at a time, seventy-two ways across the service and the shared definition, seventy-one fail a test; the one that does not is a filter made redundant by another (rows put back are already excluded by their status).
6. Smaller: a line the store rejects is no longer marked refused for good, but is tried again after every line that has had no turn, so a rejection at the end of a batch loses nothing; a rollback whose own answer is lost on an attempt of unknown outcome is first recorded as having landed, so the next reading is understood as a rollback done; the rollback's stop message for an unclear answer says so; the action file's exports are pinned.

A fourth review, of that follow-up (PR #357), cleared its merge and found no path that writes a wrong price, writes to the wrong listing or record, sends anything but `price`, or loses the record of a price that may be live. It did not clear the switch, on the owner's decision about the approval record and on one defect: a single listing that could not be read, or whose rollback write ended unclear, stopped every rollback at itself and so held every row behind it. A second follow-up answers that and three smaller points:

- A rollback row that cannot be read, or whose write ends unclear, is marked to be tried again like a rejected one, so the next press starts with the rows it was holding up. The batch still stops there, since the store may be in trouble altogether.
- The three-in-a-row stop does not apply to rows or lines already being tried again, so a few the store will never take cannot starve the retry of the others. A batch's size bounds the cost.
- When an attempt of unknown outcome is found live during a rollback, its line is settled as sent along with its row, so a send pressed after a lost rollback answer does not write the new price again.
- A line never written that cannot be read waits with the rejected lines, behind every other line, so it does not hold up the retry of failed lines.

A fifth review, of that second follow-up (PR #358), cleared its merge and judged the code fit for the ten-line trial under operator rules. It reproduced one remaining path in which a price this code wrote could be left with nothing for the page to put back, and asked for three smaller things before anything larger than the trial. A third follow-up answers them:

- **A write the store applies late.** A send answered with an error and not yet applied; a rollback reads the old price and judges the attempt never to have landed; the store then applies the write. The next send found the price there and took it for someone else's. Now an attempt judged from one reading not to have landed, at the proposed price and from the price that was reviewed, is taken to be how the price got there, and can be put back. The same reading cannot be told apart from a person setting that exact price by hand after such an attempt; rule 4 in §5.2 covers what to do.
- **A stop of their own for retries.** Ten rejections in a row among lines or rows already being tried again stop a batch, so a store that rejects everything is not sent a whole batch of two hundred.
- A row found never to have landed drops any note of a retry, and tests pin that such a row is not taken again, that the tiers together never exceed a batch's size, and that a line left open is settled with its row during a rollback.

A sixth review, of that third follow-up (PR #359), cleared its merge and judged the code fit for the ten-line trial once two of the operator rules were corrected, which they now are in §5.2. It found that the stop for repeated retries, at batch sizes above ten, lets ten lines the store keeps rejecting lead every press, so the lines behind them are never reached. That cannot happen while no more than ten lines or rows are being tried again, which holds for an update of ten lines; the seventh review reproduced it at a batch of ten with twelve being tried again. The page then offered ten and no other size (it offers 10, 50 and 200 again since the rotation below), and the trial's update must hold ten lines in all (rule 1 in §5.2). Updates of more than ten lines, and larger batches, wait on the retries being rotated by when each was last tried, which needs a new column, and on their own review.

Still open, and to be weighed before a first live batch:

- **One listing the store cannot be read for stops every send batch at itself** when its last attempt is of unknown outcome, because it stays first in line. That is deliberate: the alternative is to send new prices past a price that may be live and unrecorded. The way out is a rollback, which reads the listing by the ids its row holds, does not need the base variant, and no longer waits on that row to reach the others; if a rollback cannot read it either, a person must look at the listing, and its earlier price is in the page's "Price before" column.
- A product whose answer leaves out the base variant stops a send batch at that line once; after that the line waits behind the others. It fails closed; a pattern of these needs a change to the code.
- A base variant that is stated but is not a usable id (zero, or not a number) is read as "none", and the price goes on the variant record. BigCommerce documents an integer or null.
- "On sale" does not see price lists, customer-group prices or promotions.
- **Retries are taken in rotation**, least recently tried first, in sending and in putting back (two timestamps added on December 27, 2026). That answers the sixth and seventh reviews' finding that ten lines the store keeps rejecting could lead every press: the next press now starts with the ones that have waited longest. With it the page offers batches of 10, 50 and 200 again. **The trial is still an update of ten lines** (rule 1 in §5.2): larger batches, larger updates and background runs (§5.3) have not been judged fit by any review of a live run, and wait on the trial.
- **The repair for a write the store applies late is reached only by a send.** If a put-back found the earlier price and the new price appears afterwards, nothing is waiting to be put back until a send has read that listing again and found the price; and a send needs an approved update. A send press also sends every line not yet tried, so it is not a harmless way to trigger the repair. Rule 3 in §5.2 says what to do, including when the update has already been cancelled.
- A line that was skipped or refused after an attempt of unknown outcome (for example because the listing went on sale) is not read again by a send. If its price was applied late, it is restored by hand from the prices written down under rule 2.
- **Putting a price back and sending it again cannot be done on the same update:** a line that was put back is in no send. The trial's "put back and send again" needs a second update. If a product sync read the new prices while they were live, run another sync after the put-back before making it; otherwise its lines are skipped because the store's price is not the one reviewed.
- The owner's decisions still open: whether a price is put back on a listing since put on sale; whether the kill switch should stop rollback as well as sending. To stop sending and still put prices back, cancel the update and leave the switches on. Decided on December 18, 2026: a formal Approval row authorises a send and the same person may give it (built; control 3), and no live trial runs yet.

### 5.3 Background runs

Owner decision, December 27, 2026: the send may run in the background, as the catalogue sync does, when a person starts it. Fifteen thousand lines a store is too many to press through by hand, and a run does not need the page left open.

What a run is: a row in `supplier_price_send_runs`, an event, and one worker function that calls `sendSupplierPriceBatch` or `rollbackSupplierPriceBatch` over and over, twenty-five lines at a time, until the update is worked through or something needs a person.

| Piece | Where |
|---|---|
| Starting, stopping and working a run through | `src/server/services/pricing/supplier-price-send/run.ts` |
| Whether a run is still going (pure, for the page) | `.../supplier-price-send/run-state.ts` |
| The worker function | `src/server/inngest/functions/pricing/supplier-price-send-run.ts` |
| Buttons and progress | the send page, "Run in the background" |

What it may and may not do:

1. **A person starts it**, with the write permission and a ticked confirmation, from an approved update that has its approval to send (a rollback run needs no approval and also runs for a cancelled update). There is no schedule, and a test fails if the worker function gains one or a second trigger. Run rows are created only by that start.
2. **It does nothing a pressed batch cannot.** It calls the same two batch functions, so every gate, every per-listing check, the log row before each request, the lease and the re-check of flags and status before every write apply unchanged. It has no client for the store of its own.
3. **It acts as the person who started it**, with the permissions that person holds at each batch, read again from the database: a permission taken away stops the run at its next batch.
4. **It carries on only when a batch ended for want of time or lines.** When the store asks for fewer requests (429) it waits thirty seconds and tries again, five times at most; a listing it could not read for that reason is not counted as tried. On anything else (an unclear answer, rejections in a row, the store unreadable, a switch turned off, the update cancelled, the approval or permission gone) it stops and says why.
5. **It tries a line the store rejected, or could not be read for, once.** Only lines last tried before the run began are tried again, so a run always comes to an end and never sends the same refused price twice. A later run tries them once more. The exception is a request the store answered with 429: that line or price keeps its place and the same run comes back to it after the wait, so one write can be sent again up to five times in a run. A run that works through and still leaves lines rejected, failed or not put back ends as completed with a message saying so, counted from what the database holds at the end. Lines that were refused (the listing is gone, or is not the one reviewed) are named apart: no run tries those again, and they are left for a person.
6. **It is paced**: a wait of 400 ms before each line, which with two or three requests a line keeps it near or under five requests a second. BigCommerce's limits depend on the plan and are shared with everything else that reads the store.
7. **No run in the nightly sync window** (06:30 to 09:30 UTC): none is started then, and one that is going stops as the window begins. A person-started full catalogue sync at another hour shares the limit too; that is left to the operator.
8. **A person can stop it** from the page. It stops before its next batch: usually within half a minute, at worst about two and a half (a batch's time budget, one slow line, a wait). The kill switch stops it before its very next write. Cancelling the update does the same for a run that is sending; a run that is putting prices back goes on, since putting back is allowed for a cancelled update, and is stopped from the page or by the switch.
9. **One run at a time, for any update.** A second is refused while one is going, so none waits unseen behind another; two presses at the same moment leave one run, or in a rare interleaving none (each gives way to the other, nothing is sent, and a person starts again), never two: the later row gives way when it is made, and a run is checked once more when the worker takes it up, where it gives way without touching the store if another is alive. That is two checks, not a database constraint. While a run is going for an update, a batch pressed by hand for that update is refused.
10. **A run that was closed starts no further batch.** The batch it is in is finished first, up to twenty-five lines, unless the switch or a cancellation stops that batch. It reads its own row before every batch, and its heartbeat and its ending are written only while the row still says running, so a run closed as dead cannot carry on behind the page's back or overwrite what the page shows.
11. **Ninety minutes at most.** The job system allows one invocation two hours; a run stops well inside that, and a person starts another to continue. A run that waited more than five minutes to be taken up is not begun.
12. **If the worker restarts mid-run, the run ends where it was.** Nothing in this code starts it again: only a queued run is ever taken up. Each line's state is in the database, so a new run carries on from there; the page shows a run not heard from for five minutes as stalled and lets another be started. **Nothing should be merged to `main` while a run is going**, since a deploy restarts the worker.

At nearer one line a second (a 400 ms wait and two or three requests a line), fifteen thousand lines take roughly four hours: three or more runs. This is an estimate from the pacing, not a measurement.

What changed in the guards, on purpose: the tests that said no background function could reach the send now say exactly one can, by name, and only through the run; that the function has one trigger, no schedule and no retries; that the run has no store client and no timer of its own; that run rows are created in one place; and that the event is sent from one place.

Review. The first independent review of the run (PR #363) cleared its merge with the switch off and refused a live run on four points, each reproduced or read from the job system's documentation: a run did not end when only lines the store kept rejecting were left (two thousand batches of the same refused price in its probe); a queued run shown as dead still began, possibly hours later; a run closed as dead kept going and could not be stopped; and six hours in one invocation is beyond the job system's two-hour limit. Items 5, 9, 10 and 11 above answer them. It also asked that two simultaneous presses leave one run, that the service refuse a pressed batch beside a run, that an unexpected error close the row, and that the nightly window be enforced in code; all four are done.

The second review cleared the merge with no blocking finding and listed smaller items, answered in a follow-up: a price the store was too busy to take back (429) was marked as tried, so a run could end as completed with it not put back (it now keeps its place, and a completed run says what is left); two starts forced to interleave could both begin (the take-up check in item 9); a run the worker could not be told of stayed queued for five minutes and blocked another (the row is now closed and the person told nothing began, or, if the worker had taken the run up all the same, told to look at the runs); and the wording of items 8, 9 and 10 and of the paragraph below said more than the code does. Known and left: a run whose worker died shows as stalled and has no Stop button, since there is nothing to stop; and the page reloads its counts every ten seconds while a run is going.

Not verified: no run has reached a real store. The worker function itself was not executed against the job system: its body is one call to `executeSupplierPriceRun`, which the tests drive directly with a mocked store and database. What the job system does with an invocation when the worker restarts, and whether a ninety-minute invocation behaves as its documentation says, cannot be watched with the write flags off, because a run refuses to start without them: the first observation is the first small run itself. The ten-line trial by hand (§5.2) comes before any run, and the first run should be small: an update of a few hundred lines, watched.

### 5.4 Stage 2, second part: hiding listings the supplier no longer lists (built, switched off)

Owner decision, December 17, 2026: a listing the supplier no longer lists, once a person has marked it "to archive" and the update is approved, is hidden from shoppers and made not purchasable. The record is kept. Nothing is deleted, in the store or here.

What "hidden" is in the store, checked against BigCommerce's own reference for updating a product (December 28, 2026): `is_visible: false` hides the listing, and `availability: "disabled"` stops it being bought. BigCommerce describes "disabled" as listed but not purchasable, so both are set. The reference says nothing about a hidden product's address changing; that is not verified here.

| Piece | Where |
|---|---|
| The store writer: two fields, by PUT, and nothing else | `src/server/integrations/bigcommerce/listing-visibility-write.ts` |
| The rules (pure) | `src/server/services/pricing/supplier-listing-archive/rules.ts` |
| Hiding a batch, putting a batch back | `.../supplier-listing-archive/archive.ts` |
| Counts and lists for the page (reads only) | `.../supplier-listing-archive/archive-read.ts` |
| The approval | `.../supplier-listing-archive/approval.ts` |
| The page | Products, Pricing, Supplier price updates, the reviewed update, "Hide off-list listings" |
| The record of every attempt | `supplier_listing_archive_logs` |

The controls:

1. **Its own switch.** `pricing.supplier_listing_archive`, off by default, in the kill-switch set and reported by the health check. It is the owner's. The switch for sending prices is a different one: turning that on hides nothing, and turning this on sends no price. `pricing.intelligence` and `external.writebacks` must also be on.
2. **The permission to write to the store** (`pricing.writeback_bigcommerce`), checked by the action and again by the service.
3. **Its own Approval row**, type `supplier_listing_archive`, asked for on the page while the switch is on and decided on the Approvals page by a person who may approve pricing. The approval to send prices does not cover it. As for prices, the update's approver may give it. Putting listings back needs none.
4. **Only lines a person marked.** A batch takes the update's "no longer on the list" lines that are ready, which is to say marked "to archive" before the update was approved. A line still waiting, kept, or of another kind is never taken.
5. **Each listing is read first.** Its SKU in the store must be the one reviewed. A listing the store already shows as hidden and not purchasable is skipped and no record is written for it, so a later put-back does not unhide what someone else hid. There is one window in which that cannot be told apart from this feature's own work: see control 9.
6. **Whole products only.** For every line the store must say the product has a base variant, which is to say no options, and the variant on record must be that one. A line that is one option of a product with several is refused and left for a person: hiding works on the product, and its other options may still be the supplier's. A line with no variant on record (the product gained options after review, say) is refused too, and where the store's answer does not say, nothing is guessed.
7. **The record before the request.** A row holding how the store showed the listing (shown or not, and its availability) is written before the request goes out.
8. **Read again before every write**: the three flags, the update's status and the lease. The kill switch or a cancellation stops a batch before its next write.
9. **An unclear answer is settled by reading.** The row stays open, the batch stops, and the next press reads that listing before anything else, by the store id the attempt wrote to: hidden means the attempt landed and is marked so, before any other check can refuse the line, so a hidden listing always keeps its row; not hidden means it did not, and the line is judged afresh. A write that lands after it was judged lost is recognised only when the line is read again, only from the latest attempt on that line, and only within an hour of that judgement. In that hour a listing a person hid by hand would be taken for this feature's and could be put back by it; outside it, a hidden listing is someone else's and is left alone. A late write that nobody reads again in that hour stays hidden with no row: the operator rules below cover it.
10. **Putting back** sets the two fields to what the row recorded, only while the store still shows the listing exactly as this feature left it. A listing someone has changed since is left as it is, with the reason. It works for a cancelled update too.
11. **A person presses each batch**, of 10, 50, 200 or 500, to hide and to put back (500 by the owner's instruction of December 28, 2026; a batch has twelve minutes and renews its lease on every line, as creating does, §5.5 item 13; the first live batch of fifty, on December 29, 2026, took about a third of a second a listing). To stop a batch, cancel the update: turning the switch off also stops putting back. Operator rules: a batch of ten or fifty checked in the store before the first large one, none in the nightly sync window (06:30 to 09:30 UTC), and none beside a price run. There is no background run for this and no schedule; a test fails if a worker function or a script names the service. A batch shares the update's lease with the price send, so the two never work one update at once, and it is refused while a background price run is going.

Not done, and to be weighed before the switch is turned on:

- **No request from this code has reached a real store.** Whether BigCommerce accepts an update that carries these two fields alone, and repeats them in its answer, is unproven. Both fail closed: nothing is written, or the row stays open and the batch stops.
- **Stock and sales are not read again.** The decision to archive was made by a person looking at stock and ninety-day sales from the day the sheet was loaded. A listing that has sold since is still hidden. Until that is built, archive soon after approval, or look at the "has stock or recent sales" lines again first.
- **Options are left for a person** (control 6), by hand in BigCommerce.
- **The local copy is not changed.** The Command Center's product row keeps its old visibility until the next product sync reads the store.
- **Turning the switch off also stops putting back**, as it does for prices: listings already hidden stay hidden until it is on again. To stop hiding and keep put-back, cancel the update and leave the switches on.
- **One person can ask, approve and press**, if that person holds both the permission to write to the store and the permission to approve pricing. That is the owner's decision of December 18 for prices, carried over here; the owner has not been asked it for hiding.

Operator rules for a first trial, once the owner has turned the switch on (not reviewed as rules; the review asked for them):

1. One store. An update whose lines to archive are a handful of simple products, none with options, each with no stock and no sales, looked at again by hand that day.
2. Before pressing, write down for each listing whether BigCommerce shows it and whether it can be bought, and its address.
3. A batch of ten. After it, look at each listing in BigCommerce: hidden, not purchasable, address unchanged.
4. After any message that the store "did not answer clearly", wait a few minutes, look at that listing in BigCommerce, and press again within the hour so the page reads it; do not cancel the update first.
5. Put the batch back and look at each listing again against the note made under rule 2.
6. No price batch or background price run on the same update during the trial, no merge to `main`, and nobody edits those listings by hand.
7. Do not turn any of the three switches off while listings are waiting to be put back.
8. Record the result as trial evidence only. It accepts no gate.

Owner decision, December 30, 2026: every listing the supplier no longer lists is kept, on both LifeSupply.ca and WellmartMedical.com, for now. No archive batch is to be pressed until the owner says otherwise. What the records showed that day: the December 29 updates on both stores have all their "no longer on the list" lines kept (2,812 on WellmartMedical.com, 2,676 on LifeSupply.ca), because those updates repeated the same Best Buy Medical sheet; the first WellmartMedical.com update still has 2,801 such lines marked "to archive" and not sent, and 5 waiting; the first LifeSupply.ca update has 2,710 waiting. Every listing the one archive batch of December 29 hid had been put back. The lines are left as they are, not marked kept, so that the decision can be taken later without a new sheet; what holds them is that nobody presses an archive batch, and the archive switch, which is the owner's to turn off.

Review. The independent review of this part (PR #365) cleared its merge with the switch off and refused the switch on three points it reproduced: a line that had lost its variant row could hide a product with options; an unsettled attempt whose line was then refused left the listing hidden with no row to put it back; and a listing a person hid by hand could be claimed, at any later time, by an old attempt judged lost. Controls 6 and 9 as now written answer them, each with a test that fails without the fix. It also found the approval labelled and linked as a price approval on the Approvals page, which is corrected. The fixes were not themselves reviewed.

### 5.5 Stage 2, third part: creating the supplier's new products as hidden drafts (built, switched off)

Owner decisions, December 17, 2026: a product on the supplier's sheet that the store does not have, once a person has marked it "to add" and the update is approved, is added as a hidden draft; and for a SKU being added, all the information the supplier gives is kept.

What is sent, checked against BigCommerce's own reference for creating a product (December 28, 2026). The reference names four required fields: `name`, `type`, `weight` and `price`. It says a name and a SKU must each be unique, and that a duplicate is answered with a conflict. Its field list also marks `categories` as required on creation, which its own summary does not; that disagreement is not settled here, and no category is sent.

| Sent | From |
|---|---|
| `name`, `sku` | The sheet line, trimmed. A name over the store's 250 characters is refused, not shortened. |
| `price` | The regular price the reviewed update proposed. |
| `cost_price` | The supplier's cost with the heavy-item fee added, the cost the multiplier was applied to. Left out when the sheet gave none. |
| `upc` | The sheet's barcode, when it fits the store's 32 characters. Otherwise left out. |
| `bin_picking_number` | The supplier's marker (§7.2), written the way the store's own listings most often write it without a note (`BBM01`, not `BBM01-No Image`); when the store has none, the update's first marker in capitals. |
| `description` | The supplier's own description of the item, and the manufacturer the sheet names, each as a paragraph (owner decision, December 28, 2026). The text is escaped where the request is built, so no markup from a sheet reaches the store. On a sheet with one descriptive column, as Best Buy Medical's is, the description is the same text as the name. The only words written here are the label "Manufacturer:"; the listing a shopper reads comes from Product Studio. |
| `is_visible: false`, `availability: "disabled"` | Always. Hidden, and not purchasable. |
| `type: "physical"`, `weight: 0` | Always. |

Also sent since December 28, 2026: `categories`, one id, chosen as "A category is sent" below describes. Not sent: images, a brand, a real weight, stock, a sale price, an address. The rest of the sheet's line (§7.6.1) stays on the reviewed update, shown under the line.

**Flagged for Product Studio (owner decision, December 28, 2026).** Every product this part creates is listed in Product Studio under "New from supplier" (`/products/studio/supplier-new`, `src/server/services/product-studio/supplier-new-products.ts`) until a Studio project has been opened for it. The list is read from the record of created products and the synced catalogue; a product can be ticked once a product sync has read it from the store, and ticked products are opened with the products list's existing bulk action, which creates projects and starts no research or generation. The list shows what still needs opening (a product with a live Studio project leaves it and is only counted), the newest 500 per store at a time, so it drains as projects are opened. The list itself reaches no store and no model. For an unattended Studio run on these products, the description mode must be "replace" (the default): the supplier's placeholder description means "fill empty" would leave it in place. Images and the full description are then Product Studio's work, under its own switches and approvals, before a person shows the product. **The weight is 0 until someone sets it: a product shown with no weight is shipped as weighing nothing.**

| Piece | Where |
|---|---|
| The store writer: one POST to the product collection, fixed fields | `src/server/integrations/bigcommerce/product-create-write.ts` |
| The store reader: what the store holds under a SKU (reads only) | `src/server/integrations/bigcommerce/new-listing-read.ts` |
| The draft, its limits and its validity (pure) | `src/lib/new-product-draft.ts` |
| The rules (pure) | `src/server/services/pricing/supplier-product-create/rules.ts` |
| Creating a batch | `.../supplier-product-create/create.ts` |
| Counts, lists and the marker for the page (reads only) | `.../supplier-product-create/create-read.ts` |
| The approval | `.../supplier-product-create/approval.ts` |
| The page | Products, Pricing, Supplier price updates, the reviewed update, "Create new products" |
| The record of every attempt | `supplier_product_create_logs` |

The controls:

1. **Its own switch.** `pricing.supplier_product_create`, off by default, in the kill-switch set and reported by the health check. It is the owner's. The switches for sending prices and for hiding listings are different ones: neither creates anything, and this one sends no price to a listing the store has and hides nothing. `pricing.intelligence` and `external.writebacks` must also be on.
2. **The permission to write to the store** (`pricing.writeback_bigcommerce`), checked by the action and again by the service.
3. **Its own Approval row**, type `supplier_product_create`, asked for on the page while the switch is on and decided on the Approvals page by a person who may approve pricing. The approvals to send prices and to hide listings do not cover it. As for those, the update's approver may give it.
4. **Only lines a person marked.** A batch takes the update's new-product lines that are ready, which is to say marked "to add" before the update was approved.
5. **The store is asked first.** Before anything is created the store itself is asked what it holds under the SKU, as a product or as one option of one. The Command Center's copy of the catalogue can be hours behind and is not relied on. If the store has the SKU, nothing is created and that listing is not written to. An answer that is not a clean list, or that fills a page, is no answer, and nothing is created.
6. **It can only create, and only hidden.** The writer makes one kind of request, a POST to the product collection, with the fields above. It names no existing product, so it cannot change one; it has no way to be asked for a visible or purchasable product, and no field can be passed through it. Tests fail if any of that changes.
7. **Nothing is created unmarked.** An update with no supplier marker is refused whole: a product without the marker would not be recognised as this supplier's by the next sheet.
8. **The record before the request.** A row holding what is asked for is written before the request goes out; the store's id for the product is added when the store answers.
9. **Read again before every write**: the three flags, the update's status and the lease. The kill switch or a cancellation stops a batch before its next product.
10. **An unclear answer is settled by asking the store.** The row stays open, the batch stops, and the next press asks the store about that SKU before anything else. A product there is taken for this feature's only when it is what the line's own latest attempt asked for, and that attempt could have reached the store unheard (still open, or judged not to have landed; one the store plainly refused claims nothing): the same SKU, name and marker, hidden and not purchasable, with runs of spaces in the name read as one. Then the attempt is marked as having landed, with the store's id. A hidden, not purchasable product with the SKU and marker under another name may be the attempt's with its name altered by the store or a person: it is neither claimed nor disowned; the line stays unsettled with the store's id shown, for a person to look at. Any other listing under the SKU is someone else's: the line is refused and the listing left alone. No SKU there means the attempt did not land, and the line is tried afresh. The store rejects a second product under one SKU, which is what keeps a late first attempt from becoming two products; that conflict is settled the same way, and when the store cannot be read after it the line stays unsettled, not refused.
11. **A product the store says it created, without confirming it is hidden**, is recorded as created with its id and stops the batch at once with the SKU to look at.
12. **A rejection is left for a person**, with what the store said shown on the page, and is not tried again. Three rejections running stop the batch. A refusal of access (the store's API account may not create products) is different: it stops the batch at once, says so, and the line is tried again on a later press.
13. **A person presses each batch**, of 10, 50, 200 or 500 (500 by the owner's instruction of December 28, 2026, after the first live batches of fifty; a batch has twelve minutes, at about a second a product, and stops cleanly when it runs out). Closing the page does not stop a batch: it runs to its end and only the report on the page is lost. The lease is renewed on every line, since a batch now outlasts it. A deploy during a batch ends it, so before a merge check for a held lease (`select id from supplier_price_updates where "sendLeaseUntil" > now()`) as well as for a price run. There is no background run for this and no schedule; a test fails if a worker function or a script names the service. A batch shares the update's lease with the price send and the archive, and is refused while a background price run is going.

Not done, and to be weighed before the switch is turned on:

- **A category is sent (December 28, 2026).** The first live batches settled the question below: WellmartMedical.com accepted products with no category and LifeSupply.ca refused every one ("Missing Required Fields categories"). Owner decision the same day: match the supplier's category to the store's as well as can be, and use the store's "Unassigned" category for the rest, to be filed properly in Product Studio. `chooseCategory` in `supplier-product-create/rules.ts` takes the supplier's category from the line's kept details and picks, among the store's own BigCommerce categories as last synced: an active category of the same name ("&" and "and" read alike), top-level before nested; else the single active top-level category whose name begins with the supplier's; else "Unassigned", shown or not; else none. A category switched off in the store is never chosen for its name. The writer sends that one id as `categories` and nothing a caller could widen. The page lists each supplier category with the store category chosen and how many products carry it. A line the store refused before this change is not tried again by a batch; it stays under "Lines left for a person". If the store refuses a category it is given (one removed since the last catalogue sync), the line is marked to be tried again and the batch stops, so a stale category cannot use up a batch. A batch opened while a catalogue sync is rewriting the category tree may see nested categories as top-level and send more products to "Unassigned" than the page showed. The approval to create on LifeSupply.ca was given hours earlier, when its text said no category was sent; the category was then added on the owner's instruction to this session the same day.
- **Written before the first live batch, kept as the record:** Whether BigCommerce accepts a product with no category, and repeats `is_visible` and `availability` in its answer, is unproven. So is whether the store's search of every listing by SKU returns a product that has no options; whether the store's API account may create products at all; whether the store checks a barcode's form, alters a name it is given, or assigns a new product to a storefront channel; and whether any app installed on the store reacts to a product being created. All three fail closed: a rejection creates nothing and shows what the store said, an answer that does not confirm stops the batch, and a SKU the search missed is refused by the store itself as a duplicate.
- **Two lines with one name.** The store requires every product name to be unique. Of several sheet lines that share a name, the first is created and the rest are rejected and left for a person; so is a line whose name an existing listing already has. Three such lines together stop a batch. Nothing here adds a suffix to tell them apart, and nothing on the page puts a refused line back in the queue.
- **An unsettled line can only be settled while the switch is on and the update approved.** After an unclear answer, turning the switch off or cancelling the update leaves the line "Not settled" and the store unread: a person looks the SKU up in BigCommerce. Settling is part of creating; a read-only check is not built.
- **The page shows the first fifty lines left for a person and the last twenty-five attempts.** The store ids of a batch of fifty are in `supplier_product_create_logs`; there is no export of them yet.
- **The marker read** groups the store's whole catalogue once per batch and once per view of the page; not measured on production.
- **There is no undo.** This code deletes nothing, so a draft created by mistake is removed by a person in BigCommerce. Each stays hidden and not purchasable until a person changes that.
- **The local copy is not written.** A created product appears on the Products page when the next product sync reads the store. Until then the reviewed line shows "created" with the store's id, and a new sheet loaded before that sync would raise the same SKU as new again; the store would be asked, and would refuse it (control 5).
- **Whether a hidden product can be bought by a direct request to the store** is not relied on: `availability: "disabled"` is set as well. Showing a product later therefore takes two changes, visible and purchasable.
- **Product Studio is not wired.** Starting image and content work for the new products costs money and waits for the owner's word (§7.6).
- **Brand and weight** are a person's to set, and so is a better category than the one matched by name (or "Unassigned").
- **One sheet line is one simple product.** A product the supplier sells in sizes is created as separate products, one per SKU, as the sheet has them.
- **Turning the switch off stops creating and nothing else**: there is nothing to put back.
- **One person can ask, approve and press**, as for prices; the owner has not been asked it for creating.

Operator rules for a first trial, once the owner has turned the switch on (not reviewed as rules):

1. One store. An update with a handful of lines marked to add, each looked at by hand that day: the name, the price and the cost. Every name different from the others and from every listing the store has.
2. A batch of ten. After it, look at each product in BigCommerce: hidden, not purchasable, the name, SKU, price, cost, barcode and Bin Picking Number as expected, and not reachable from the storefront.
3. If the store rejects the first products, stop and read what it said on the page. If it asks for a category, this part needs a change before it can be used; that is the first thing the trial settles.
4. After any message that the store "did not answer clearly" or reported a conflict, wait a few minutes and press again so the page asks the store; do not cancel the update or turn a switch off first, and do not rename a draft in BigCommerce while its line is "Not settled".
5. No price batch, archive batch or background price run on the same update during the trial, and no merge to `main`.
6. Run a product sync afterwards and confirm the new products appear on the Products page with the supplier's marker.
7. Record the result as trial evidence only. It accepts no gate.

Review. The independent review of this part (PR #368) cleared its merge with the switch off and held the switch on two points it reproduced, both ways for a product this feature created to go unrecorded: a conflict followed by a failed read marked the line refused for good; and a draft whose name the store held differently was called someone else's. Control 10 as now written answers them, each with a test. It also found that a refusal of access was reported as an unclear answer, that an attempt the store had plainly refused could claim a product made later by someone else, and that the guard against anything turning the switch on did not read the migrations; all three are corrected. Lines that share a name, and settling with the switch off, are recorded above as not done. The fixes were not themselves reviewed.

### 5.5.1 Filing created products under a category (built December 28, 2026)

The first products created, 1,109 on WellmartMedical.com, went to the store before a category was sent with them and have none. Owner instruction the same day: give them the category in the app, not by hand.

`supplier-product-filing/file.ts` is the only module that sets a listing's categories, through `integrations/bigcommerce/product-category-write.ts`, which makes one request, a PUT to one product, whose whole body is `{ "categories": [id] }`. No caller can pass another field or a second category.

1. **Which products.** Only those an approved update created, by the store's own id on the record of their creation (`supplier_product_create_logs`, `sent`, with a product id), and not yet settled as to their category.
2. **Read first.** Each product is read from the store with `readFiledListing` (a GET). It is left alone, and recorded as such, when the store no longer has it, when it is not still the hidden, not purchasable draft under the same SKU and supplier marker, or when it is already in any category. A product a person has since filed, shown or changed is theirs.
3. **Which category.** The one it would be created with today: `chooseCategory` on the supplier's category kept on the reviewed line. With no match and no "Unassigned" in the store, nothing is sent.
4. **On record before the request.** The category asked for is written to the product's record (`categoryState: queued`, `categoryId`) before the PUT, and settled after it.
5. **An answer not heard is read again.** Setting a category twice gives the same result, so the next press reads that product first and finds it filed or not. The store's answer counts as filed only when it names that category and no other.
6. **Stops.** A category the store refuses stops the batch (every other product of that category would be refused too); so do a busy store, three unreadable products running, the kill switch, a cancellation and a lease taken over.
7. **What it needs.** What creating needs: `pricing.supplier_product_create`, `pricing.intelligence` and `external.writebacks`, read before every product; the `pricing.writeback_bigcommerce` permission; the approved `supplier_product_create` approval for the update; and the update's lease, renewed on every product. No flag or approval of its own: the owner's decision of December 28 was to use the create switch and the create approval.
8. **Batches a person presses**, of 10, 50, 200 or 500, from the new-products page, with a ticked confirmation. No background function; a test fails if a worker or a script names the module.

A product created from now on is recorded as filed when it is created with a category, so this step has nothing to do for it. The migration marks the same way every product already created with one (2,606 on LifeSupply.ca), from the request its own record holds. Five nullable columns on `supplier_product_create_logs` hold the state (migration `20270101120000_supplier_product_category_filing`).

Not done: nothing here changes a category once a product has one, files a product that is shown or purchasable, or touches a listing this feature did not create. No request from this module has reached a real store when this was written: whether the store repeats `categories` in its answer to the PUT is unproven, and an answer that does not is treated as not confirmed and read again.

### 5.5.2 A SKU the store writes differently (found and fixed December 28, 2026)

The first live update created 304 products the stores already listed. A sheet line is matched to a listing by SKU, ignoring case and outer spaces, and two differences defeated that:

- **A prefix the store adds.** Every 3M product is "3M 1527-0" on Best Buy Medical's sheet and "A3M 1527-0" in both stores: 171 on WellmartMedical.com and 133 on LifeSupply.ca, of which 171 and 123 were created again as hidden drafts.
- **Spaces and punctuation.** "DYND 11554" against "DYND11554", "WA 777-PM2WAS" against "WA-777-PM2WAS": ten on LifeSupply.ca, all created again.

Three things followed for each such product: a duplicate hidden draft, no new price for the real listing, and the real listing raised as "no longer on the list". On WellmartMedical.com 171 were marked to archive; the one hide batch that ran there (49 listings, 42 of them A3M) was put back in full the same hour, and no listing is hidden by this feature now.

`src/lib/sku-match.ts` now gives the forms a store may hold a sheet's SKU under: its letters and digits alone, and the store's known prefix (`STORE_SKU_PREFIXES`, one entry, 3M to A3M; add to it only when a store's own listings show a pattern). The exact SKU is always tried first.

1. **Matching** (`matchRows`). A line with no listing under its very SKU is matched to the listing under one of those forms. It becomes a price change for that listing, under the store's SKU, and waits for a person with the reason "matched to a listing whose SKU is written differently". Two such listings block the line as ambiguous.
2. **Off the list.** A listing whose SKU is a form of any sheet SKU is on the list, and is not raised.
3. **Hiding** (`archive.ts`). A line marked to archive whose SKU is a form of a sheet SKU in the same update is refused before the store is read. This is what protects the 171 already marked.
4. **Creating** (`create.ts`). A line the synced catalogue shows under another form is refused, "the store already lists this product under a SKU written differently".
5. **Filing** (`file.ts`). A created product with such a twin is a duplicate to be removed: it is set aside, not given a category.

`sku-twins.ts` reads the synced catalogue for 4 and 5; it has no route to a store. The catalogue can be hours behind, so 4 is a second line behind the matching, not the first.

### 5.5.3 Removing the duplicates (built December 28, 2026; a repair, run from a script)

Owner instruction: remove the duplicates from the stores and correct the records. `supplier-duplicate-drafts/remove.ts` is the only module that deletes a listing, through `integrations/bigcommerce/product-draft-delete.ts`, which makes one request, a DELETE to one product by its id, with no body and no filter. It is run from `pnpm pricing:remove-duplicate-drafts` by a named person holding the store write permission, a dry run unless `--apply` is given (and, in production, the acknowledgement flag). No page, action, worker or schedule can reach it; a test fails if one names it.

For each new-product line of an update whose SKU the synced catalogue shows once more, written differently, on a listing this feature did not create:

1. **A draft was created for the line.** The draft is read from the store, then the twin. The draft is deleted only when the store still shows it hidden, not purchasable, under the same SKU and supplier marker, and still has the twin under another way of writing the SKU. Otherwise it is kept, with the reason. A draft the store no longer has needs only its records corrected.
2. **Nothing was created for the line.** It is set aside (`excluded`), so nothing ever is.
3. **The twin listing** is taken off the update's "no longer on the list" lines (`excluded`, kept), whether marked to archive or still to decide.
4. **Records.** A deleted draft's line becomes `rolled_back` with the note `duplicate_removed`, and its record of creation `rolled_back` likewise, so it leaves Product Studio's "New from supplier" and the filing step.

A product this feature created is never the twin that justifies a delete: two sheet lines that read alike ("DM TR 8024", "DM TR8024") made drafts of each other, and both are left for a person. It takes the update's lease, reads the create flags before each delete, stops at the first delete the store refuses, and can be bounded with `--limit`.

A line it declines to judge is listed as kept with the reason (`several_twins`, `twin_is_our_draft`), and the audit row is written even when a run fails part way, naming only products the store deleted.

**The run of December 29, 2026 (UTC).** Render one-off jobs on the web service, under the owner's account: a dry run (`job-dcpkpf3tqb8s73b5vbhg`, 06:01), then five on WellmartMedical.com (`job-dcpkrfcs728c73chcehg`, 06:05), then the rest (`job-dcpks4lckfvc73c4h7g0`, 06:07 to 06:10). The dry run matched an independent count made by read-only SQL. Deleted: 171 on WellmartMedical.com and 132 on LifeSupply.ca, none failed and none kept; eight LifeSupply.ca lines that were never created were set aside; 130 and 133 twin listings were taken off the off-list lines. The owner's full catalogue syncs at 06:15 and 06:40 then retired all 303 copies here, which is the store saying it no longer lists them. The owner's instruction of December 28 to the coordinating session ("just do it", to the question of how the duplicates should be removed) stands in place of an Approval row for this one repair. Left for a person on LifeSupply.ca: the draft for `3M 1527-3` (store id 83381; the store has two listings it could be) and the drafts for `DM TR 8024` and `DM TR8024` (two different products that read alike).

After a run, this database's copy of each deleted draft stays until a full catalogue sync retires it. **The sheet must not be uploaded again before that sync**: the exact SKU is tried first, and it would match the dead copy instead of the real listing. Order: remove, full catalogue sync, upload.

### 5.6 Progress and the verification check (built; reads only)

Owner request, December 28, 2026: while an update runs, one screen shows what is progressing and on which store, how many prices went up, went down or did not change, how many products were added and how many archived; and afterwards a random check, on about a hundred products, that the right things happened under the rules.

**The progress page** (`/products/pricing/supplier-progress/{update}`, "Progress and verification" on a reviewed update). An update is for one store, and the page names it; other approved updates are linked with whether each is running. It shows:

- **What is running:** the background price run (batches, lines tried, written, when last heard from), a batch a person pressed, and whether new products or hidden listings were written in the last minute and a half. While any of these is true the page refreshes itself every ten seconds.
- **Prices:** of the approved lines, how many are sent, waiting, skipped, refused, failed or put back; among those sent, how many were adjusted upward, downward or sent at the same price, comparing the price sent with the regular price reviewed; how many still waiting will go each way; and how many listings needed no change and were never sent.
- **New products** and **listings no longer on the supplier's list:** approved, added or hidden, waiting, refused, failed, put back.
- **Latest activity:** the ten most recent attempts across the three.

It is one grouped read of the update's own lines and a few small reads of its logs, one after another (`supplier-update-progress/progress.ts`). It imports no integration and writes nothing; sending, creating and hiding stay on their own pages.

**The verification check** (`supplier-update-verify/`). A person holding `pricing.run_checks` presses it; `pricing.intelligence` must be on. It needs no write switch, so it can be run after the kill switch has stopped everything else. It takes up to 100 lines at random: at least ten of each kind that has lines (so a few created or hidden listings are not crowded out by thousands of prices), the rest in proportion. Each sampled listing is read from the store, at most two GET requests a line, four lines at a time, within 75 seconds; lines not reached are reported as not checked. What each kind is held to:

| Kind of line | Checks |
|---|---|
| Price sent | The approved price is the rule's (cost with the heavy-item fee, times the multiplier, with the update's rounding); the price sent is the price approved; the store shows it; same SKU; the sale price is as it was before the write; name and description match the catalogue's copy. |
| Price left alone: already at the right price | This update sent no price that still stands; the store shows the regular price that was reviewed; same SKU; name and description unchanged. |
| Price left alone: skipped by the send (on sale, or the store's price had moved since the review) | This update sent no price that still stands; same SKU; name and description unchanged. The store's price is not compared with the one reviewed: for these lines it is expected to differ, or the sale may since have ended. |
| New product | Same SKU and name as asked; the approved price; the supplier's marker; hidden; not purchasable; the description that was sent. |
| Listing hidden | Still in the store; hidden; not purchasable; same SKU; price, name and description unchanged. |

A listing the store says it does not have is a failed line. A read that fails for another reason is "could not be read", neither passed nor failed. Each check is stored with what was expected and what was found in `supplier_update_verifications`; a description is never stored, only its length.

What the check does not prove, stated on the page as well:

- A sample that passes says those lines are right. It does not prove every line of the update is.
- Name and description are compared with the catalogue's copy from the last product sync. If that sync ran before the update was sent, this is a true before and after. If it ran since, it can only show a change made after that sync. The price writer cannot send either field, so this check corroborates that rule and does not replace it.
- A price a person changed in the store after the send shows as a failed line. That is a difference worth seeing, not proof the send was wrong. The same goes for a created product since published through Product Studio, which then fails "hidden" and "description" by design.
- Lines the send refused or failed on, lines still waiting, and prices put back are not sampled. The check says nothing about them; they are listed on the send page.
- The rule is recomputed from the cost as stored, to the cent. A sheet cost with more than two decimals that sits on a half cent can price one cent apart from the draft, and would show as a failed rule check.
- The "catalogue's copy" date is when the catalogue row last changed, which is normally its last sync.
- While a price send is running, a batch is held, or the nightly syncs are on (06:30 to 09:30 UTC), the check refuses to start, because it shares the store's request limit. If the store asks for fewer requests during a check, no further line is started and the rest are reported as not checked.
- A price the store already showed when the send read it is counted under "no change needed", not as adjusted by this update.

The store reader it adds (`integrations/bigcommerce/listing-audit-read.ts`) makes one GET and nothing else. `verify.ts` imports the store's readers and no writer, and writes only its own table; tests hold both.

### 5.2 Operator rules for the first trial

Most of these come from the fifth review; rules 3 and 4 were corrected after the sixth, which read them against what the page actually shows, and rules 1, 3 and 4 again after the seventh. The corrections after the seventh were not themselves reviewed. They are conditions on which the reviews judged the code fit for the trial. They apply once the owner has turned the switch on. The update must also have its approval to send (control 3) before the first batch.

1. An update of ten price lines in all, on one store: not ten of a larger update, and sent with the batch size left at ten. The rules below assume there are no more lines than one batch takes. Use an update approved after the go-ahead, not one approved when the page still said nothing would be sent.
2. Before sending, write down the ten listings' current prices from BigCommerce. Check each by eye after the send and after the put-back. This list is the last resort for every case below.
3. After any message that the store "did not answer clearly" or that an outcome is "not known", wait a few minutes and look at that listing in BigCommerce before pressing either button, and do not cancel the update yet.
   - If the new price is there: press put back, not send.
   - If the earlier price is there and a put-back then reports the line as "already at the earlier price", look again a few minutes later. If the new price has appeared after all, the simplest course is to restore that listing by hand from the list made under rule 2. The page can do it too, but not without sending: a send press first sends every line not yet tried, and only then finds that price and records the attempt as having landed, after which a put-back takes all of them. Use that only if the remaining lines are meant to go.
   - If the update has already been cancelled when the new price appears, the page can no longer put it back: restore it by hand from the list made under rule 2.
4. A send's result says how many lines were "already at the new price". The page does not list which: with ten lines they are the ones that are neither in "Lines left for a person" nor newly in "Latest attempts". For each, look at "Latest attempts": if an attempt for that SKU reads "An earlier attempt was found to have landed", the price is this update's and a put-back will take it. If there is no such attempt and nobody set the price by hand, treat it as this update's and restore it from the list made under rule 2. Nobody should edit those ten listings by hand during the trial: a put-back takes every row it can and cannot be told to leave one out, so a price somebody set by hand to exactly the proposed price would be put back with the rest and would have to be set again afterwards.
5. Do not turn any of the three switches off while prices are waiting to be put back: putting back needs them. To stop sending, cancel the update and leave the switches on.
6. No merge to `main` and no deploy while a batch runs. One person presses, one batch at a time.
7. Include one product with options and one listing on sale. A variant that takes its price from its product ends with a price of its own after a put-back: prefer a variant that already has its own price, or accept and record that.
8. Press again at most twice on the same stop message; then stop and look at the listing.
9. Do not expect to send the same update again after a put-back. A second update is needed (see "Still open").
10. Record the result as trial evidence only. It accepts no gate and does not clear batches of fifty or two hundred.

The trial also settles two things no reading of the code can: whether BigCommerce accepts an update that carries `price` alone, and whether its answer repeats the price. Both fail closed: nothing is written, or the line is failed and the batch stops.

Review. Two earlier independent reviews. The second, of the fixes to the first, again returned GO for merge with the switch off and NO-GO for turning it on: a price whose answer was lost could still be stranded when more lines were waiting than a batch takes, or when a rollback or a cancellation came before the next send; a rollback the store rejected lost its way back for good; a store that rejected every request would have marked a whole batch refused; an attempt the store was known not to have taken could be marked sent after a manual change; and the service's tests passed with fourteen of twenty-two of its clauses broken one at a time, because the mock database ignored what it was asked. Those were fixed as described then; later reviews found the further items listed above, and one of those fixes (never marking sent an attempt judged not to have landed) was deliberately relaxed for writes applied late. The tests now run on an in-memory database that evaluates each query, and of twenty-seven clauses broken one at a time twenty-six fail a test; the one that does not is a filter made redundant by another. The first independent review of this part returned GO for merge with the switch off and NO-GO for turning it on, on four points it reproduced against a mocked store: a write whose answer was lost left a live price with no usable rollback record; cancelling an update made its sent prices impossible to put back; the kill switch and a cancellation did not stop a batch already running; and a listing with no price could be written and then not put back. All four are fixed and each has a test that fails without the fix, along with the lease owner, the stranded open row, the rejected line that blocked the rest, and a base variant left out of an answer.

Before the first live batch: use an update approved after the go-ahead, not one approved when the page still said nothing would be sent; do not merge to `main` or cancel the update while a batch runs (a deploy restarts the web process mid-loop; the next press recovers, but it is better not to); include one product with options and one on sale among the ten lines.

Not verified, and to be said plainly: **no request from this code has reached a real store.** The clients are tested against a mocked `fetch` and the service against a mocked database and store. The first live batch should be ten lines on one store, checked by eye in BigCommerce, then put back, before anything larger; sending them again needs a second update (see "Still open" above). Whether BigCommerce's answer to a product or variant update carries `price` as these tests assume, how it treats a base variant, and its rate limits under a 200-line batch are all unproven until then. At about two requests and one write a line, a 200-line batch is some hundreds of requests; a catalogue of fifteen thousand lines is about seventy-five presses, which is slow on purpose for the first run and would need a supervised background run later.

## 6. Verification record

**Checks.** Type check, lint, format, the unit suite and the production build, run locally on the branch. CI's result is read from GitHub before any merge, and is not assumed from the local run: it was red once on this work when the local run was green.

**Independent review.** Three rounds so far.

- The first returned NO-GO on one point, that a workbook within the size limit could exhaust the web service's memory, and reported finding no path from the feature to a store. A second commit addressed it and the review's other findings: the row lock (§3), a ceiling on costs and on the stored percent change, plain-text export cells, a wider source-reading test, strict reading of commas.
- The second returned NO-GO on that second commit. CI was red on it: a test passed or failed by chance, which the local runs had not shown. Behind that, the spreadsheet library's streaming reader, which the second commit had moved to, returned blank text for most reads of a small workbook saved by Excel, and a crafted workbook could still take the process past its memory. It confirmed the lock, the numeric ceilings and the migration, and found the source-reading test still possible to walk around.
- The third commit replaced the reader (§2.4), built its tests from hand-made workbooks in several part orders, including Excel's, listed the modules the feature may import, reports a database timeout in words, caps the lines one upload may store, and takes timestamps under the lock. The full-catalogue stage (§7) went into the same pull request.
- The third review returned NO-GO, narrowly, on that. It reported no path from the feature to a store, cell-for-cell agreement between the new reader and the spreadsheet library on a workbook saved from real Excel, and the earlier fixes intact. It found two ways a small crafted workbook could still take the web process down (a part hidden from the size check, and a pattern whose cost grew with the square of the row), a heavy-item fee that could not be read being dropped without a word, a listing marked for another supplier being priced on a SKU match, and unusual but legal XML read wrong without complaint. Each needs a signed-in person with the upload permission acting on purpose, and none reaches a store.
- The fourth commit addressed all of it: one reading of the zip directory; forward searches in place of the patterns; refusal of XML not read exactly; a 16 MB unpacked limit and a 1 MB limit on any one row; a blocked line for an unreadable fee and a field to name the fee column; a hold for a listing marked for another supplier; and the unused index removed from the migration.
- The fourth review returned NO-GO, narrowly, on that: one blocking case, again in the reader. The unzip library, given a buffer of the declared length, kept decoding past it and discarded the surplus, so a 1.4 MB crafted workbook was accepted as valid after blocking the process for about nineteen seconds; memory was bounded and time was not. It confirmed the third review's findings fixed, compared about 6.3 million cells from files written by Excel, openpyxl, pandas and the spreadsheet library against that library's reading with no wrong grid, found no super-linear path, and found nothing in the migrations or the deploy path to stop a merge. It also measured within-limit files costing more than this document then claimed.
- The fifth commit unpacks with the platform's inflater and a hard output limit; bounds the cells in a row and the shared strings in a workbook; reads attributes in order; refuses processing instructions and encodings other than UTF-8; checks the local header's name; refuses the upload before reading the file when the feature is switched off; holds a listing marked for another supplier in a prices-only upload too, when a marker is given or known; and treats a dash or "n/a" in the fee column as no fee. The owner's statement that BBM, BB and the like all mean Best Buy Medical went into the same push.
- The fifth review returned GO on that, with no blocking finding. It measured the fourth review's reproductions refused in two to three milliseconds, compared about 5.9 million cells with no reader error, and judged the migrations additive. A follow-up change takes its smaller points: numbers stored in scientific notation, a bound on the text runs in a cell, and a line on the review page saying when no supplier marker was used. A sixth review, of that follow-up, returned NO-GO narrowly: the conversion also rewrote a formula's text result, so an item number such as `12E3` built by a formula was read as `12000`, and it kept twelve significant digits, which changed a thirteen-digit number. Both are corrected: only a numeric cell is converted, at fifteen digits. Left open, for the first real draft to settle: the known Best Buy Medical markers match a few tags that may not be theirs (`BB Braun`) and miss a few spellings (`BestBuyMedical`), so the distinct marker values in production should be read before the first full-catalogue run is trusted.

**The real sheet, read locally.** The supplier's catalogue was read from a copy outside the repository: one visible worksheet, headings on the second row under a disclaimer, about 15,500 lines, every one with an item number and a cost, no item number repeated. The reader chose the item number, the cost (not the suggested retail price beside it) and the description without being told, and every one of about 123,000 cells agreed with the spreadsheet library's own whole-file read of the same workbook, apart from a title merged across the first row, which the library repeats in each merged cell. The sheet also carries manufacturer, category, barcode, suggested retail price, a heavy-item fee on a few hundred lines and a taxable flag, none of which stage 1 uses.

**Match rate, sampled.** A sample of 240 item numbers, every sixty-fifth in sorted order, was looked up in the production catalogue with one read-only query: 93% matched a live listing on WellmartMedical.com and 85% on LifeSupply.ca. A sample, not the full match; the draft gives the exact figures.

**At full size, locally.** Uploading the real sheet as a full catalogue for both stores on the built application, against a local database, with the reader described in §2.4, stored both drafts (about 31,000 lines) in about eleven seconds and added about 135 MB to the server process at its peak; the review pages answered in about a quarter of a second and the export in about a second. The local catalogue holds a handful of test listings, so every line was a new product there: this measured size, not pricing.

**The flow, locally.** Upload, review, include by reason, leave out, restore, approve, cancel and export were driven in a browser with a made-up eleven-line workbook whose SKUs do exist locally. Counts and prices matched hand calculation, the pages had no sideways overflow at 1440 or 390 wide, and no script error was raised. That run was before the review fixes; after them the unit suite and the full-size run above were repeated, not the eleven-line flow.

**Not verified.** The upload on production: the production database has a tenth of a CPU, and storing about 31,000 lines in one transaction there has not been timed. Prices against the production catalogue, which only the first real draft will show. A phone. The browser runs were one-off scripts, not part of the Playwright suite.

## 7. The full-catalogue stage

Added December 17, 2026 (UTC), at the product owner's instruction, after the supplier's real catalogue had been read.

### 7.1 The owner's decisions

- **Heavy-item fee.** Where the sheet carries a heavy-item fee for a line, it is added to the cost before the multiplier: price = (cost + fee) × multiplier. The fee is stored on the line as its own figure and shown beside the cost.
- **Suggested retail price.** Ignored. The sheet's SRP column is not read.
- **Listings no longer on the supplier's list.** Only a listing clearly marked as this supplier's is considered. A listing marked for another supplier, or not marked at all, is disregarded: its absence from this supplier's catalogue says nothing about whether it can still be bought.
- **Existing products.** Only the price changes. Descriptions, names and images are not part of an update.
- **New products without photos** are to be recommended for images.

### 7.2 The supplier marker

The stores mark a listing's supplier in BigCommerce's Bin Picking Number: `BBM01` and `BBM01-No Image` for Best Buy Medical, and other suppliers' names on theirs. The Command Center held that value only inside each product's stored raw record, which the production database cannot search at a useful speed, so the product sync now keeps it as `Product.supplierTag`. There is no index on it: a draft reads a store's whole catalogue and matches in memory, so nothing filters on the column in SQL.

**The field is empty until a sync has read each listing since the migration.** The daily incremental sync only reads listings the store has changed, so filling it for the whole catalogue takes one full catalogue sync from the Products page, which is the owner's to start. A full-catalogue draft built before that sees few or no marked listings; the review page says so in a warning, with the counts, rather than showing an empty tab that would read as "nothing is missing".

At upload the operator gives the marker as the start of the tag, for example `BBM`. A tag matches when it is the marker alone, or the marker followed by digits and then, if anything, a separator and a note: `BBM` matches `BBM01` and `BBM01-No Image`; `BB` matches `BB` and `BB2`; neither matches `BBraun`, and `BB` does not match `BBM01`, so a supplier marked two ways needs both typed. A marker that ends in a digit takes no further digits: `BBM01` does not match `BBM011`. For Best Buy Medical the owner's word is that "BBM or BB or BBM01 or anything like that" is theirs, so the markers `BBM`, `BB` and `Best Buy` are known for that supplier: when it is chosen at upload and the marker box is left empty, those are used, and the review page shows them. A full-catalogue upload with no marker, typed or known, is refused.

The review page states how many of the store's listings carried this supplier's marker and how many carried any, and warns when fewer than half carry any. A null marker means both "no sync has read this listing yet" and "the store has none", so the counts are what to read; the warning is a prompt, not a test.

### 7.3 Three kinds of line

A full-catalogue draft has three tabs. All three use the same statuses and the same decisions underneath, so every bulk action serves all of them; the page words each for what it means.

| Kind | What it is | Waiting | Decided to go ahead | Set aside |
|---|---|---|---|---|
| Price changes | A product on the sheet that the store lists. | Needs review | Ready | Left out |
| New products | A product on the sheet that the store does not list, with the price the markup would give. | To decide | To add | Ignored |
| No longer on the list | A listing marked as this supplier's that the sheet does not have, with its stock and its units sold in the last ninety days. | To decide | To archive | Kept |

A listing off the list always waits for a person. Its reason carries a recommendation: no stock and no sales in ninety days suggests archiving; stock on hand or recent sales suggests keeping it until that is dealt with. Units sold are counted through the sale rule, like every other order figure. The owner confirmed the ninety days and the two-way split on December 17, 2026.

Without the full-catalogue tick, a sheet is treated as a partial price list: a line the store does not have is blocked as "not found", as in stage 1, and no listing is raised as missing.

### 7.4 Abnormal lines

Two more reasons hold a price line for a person, ahead of the percentage threshold:

- **The listing is marked for another supplier.** Whenever a marker is typed or known for the chosen supplier, in a full-catalogue draft or a prices-only one, a listing whose SKU is on the sheet but whose marker is some other supplier's is priced and held: the SKU agrees, and the store says the product comes from someone else. A listing with no marker is not held for this.
- **The new cost is at or above the current selling price.** The clearest sign that the sheet's unit is not the listing's, a case cost against a listing sold by the box.
- **The cost moved sharply since this supplier's last list**, by more than the review threshold either way. The previous cost is read from the supplier's last approved update for the same store, so it applies from the second list on and only when the supplier is recorded at upload.

A heavy-item fee that is written but cannot be read as an amount (`5,00`, `yes`, `5.00 per unit`) blocks the line; an empty cell, a dash or `n/a` is no fee. When the sheet has a fee column the reader does not recognise and the operator does not name, lines are priced without it and the review page says "None found" beside the fee column: that line on the page is the check. Leaving the fee out would price the line below what the owner decided, and nothing on the page would say so. The fee column is found under the names suppliers use for it, and the upload form takes its heading outright when it is called something else; the review page states which column was used, or that none was found.

### 7.5 Deciding in bulk

- **By reason:** every group of waiting lines has "all" buttons, within the open tab.
- **By tick box:** each page of a hundred lines has tick boxes and a bar to apply one decision to the ticked lines, with "tick all on this page".
- **Line by line**, as before.

Approval covers every ready line across the three tabs, and the approval panel says how many of each. It records the decisions and changes nothing in a store.

### 7.5.1 Deciding after approval (December 28, 2026)

Both of the first live updates were approved with every new product and every off-list listing still "to decide", and an approved update showed no way to decide them: the sheet would have had to be uploaded again. Lines of those two kinds that are still "to decide" can now be decided on an approved update, with the same three ways of deciding.

- **What stays fixed:** every price line, and every line already decided. A decision cannot be taken back after approval.
- **Why this adds nothing to what was approved:** creating products and hiding listings each need their own `Approval` row (§5.4, §5.5), asked for after the lines are marked. A late decision only settles what that later request will cover.
- **When it closes:** once approval to create the products (or to hide the listings) has been asked for or given, lines of that kind can no longer be decided. A refused or withdrawn request reopens them. The decision and the request take the update's row lock, so a request always covers exactly the lines marked when it was made.
- **Who:** a person holding both the review and the approve permission.
- **Code:** `decideApprovedSupplierPriceUpdateItems` in the stage 1 service, which still writes only its own two tables and reads the approvals table.

### 7.6 Photos

A matched listing with no image, or whose marker says it has none, is flagged. A new-product line is not flagged: it has no listing and so no photos by definition, and its images belong to the stage that creates it. For the flagged listings the draft has a "Listings without photos" filter and a column in the export. Sending those to Product Studio as projects is not wired: it would start image work that costs money, so it waits for the owner's word.

### 7.6.1 New products carry everything; existing listings carry a price

The owner's rule (December 17, 2026): for a SKU being added, all the information the supplier gives for that product is copied; for a SKU the store already has, only the new price is updated.

- **A new product** keeps the headed cells of its sheet line, as written, as an ordered list of heading and value pairs (`sheetDetails`): the columns this reader has a name for and the ones it does not, such as a suggested retail price, a tax marker or a size. The review page shows them under "Everything on the supplier's line", and the export carries them in one column. Whatever later creates the listing is to be built from this record.
- **What is not kept**, so that this is not read as more than it is: columns past the fortieth; a cell under no heading; anything past the first 200 characters of a cell, cut without a mark, which would shorten a long description (the Best Buy Medical sheet has no such column); and anything past about 1,140 characters on one line, headings included, where the line then ends with a pair saying it was cut (1,200 with that pair). Control characters are removed from every cell and every heading, and half of a character pair left by a cut is dropped.
- **Limits on one upload, over every store it is for:** 250,000 filled cells and 12 million characters of new products' details. The count is kept while lines are built, so an upload over either limit is refused the moment it passes it, before the rest of its details exist and before anything is stored. A real catalogue of 15,500 lines and eleven columns is about 170,000 cells if every line were new, so a sheet that wide with mostly new products is uploaded one store at a time. The limits bound what one upload costs the web process and the database.
- **Lines are stored in statements of at most a thousand lines or about ten thousand details pairs**, whichever comes first. The fourth review of this change measured that a statement's cost follows the pairs it carries: a thousand lines of forty pairs in one statement cost about a hundred megabytes that the same lines without details did not, which left a wide, mostly new upload a thin margin on the web service. With statements of 250 such lines the reviewer measured the peak back near what the same upload costs without details (at a 128 MB heap). The review of the change measured it on the code as merged, locally: the wide upload at the limit peaks at about 300 MB against about 400 MB before at a 256 MB heap, takes about a second longer, and leaves the narrow fifty-thousand-line upload, which it does not change, as the worst case.
- **The export reads a draft two thousand lines at a time and streams it**, so it never holds a whole draft. Before this, fifty thousand lines read at once could take the web process past its memory, with or without details (measured in review). The same fifty-thousand-line draft now exports in a few seconds with no growth in the process.
- **Details are built only for a line that becomes a new product**, not for every row of the sheet.
- **A new SKU is only a new product when the sheet is ticked as the full catalogue.** In a prices-only upload a SKU the store does not have is blocked as not found and keeps no details.
- **A listing the store already has** carries a proposed regular price and nothing else to change. Its line shows the store's own name, not the sheet's, and stores no sheet details; a test fails if that changes. The sheet's name, category, barcode and the rest are never proposed for an existing listing.

Nothing here reaches a store or the product tables: the details sit on the draft line until the stage that creates listings is built and switched on. This is what the draft holds; §7.8 binds the store writes to the same rule. A price line still stores and shows the sheet's manufacturer, category and barcode for the reviewer, and that stage must not write them to a listing the store has.

### 7.7 What this stage does not do

- It does not create a product, hide a listing or change a price in a store. "To add" and "To archive" are recorded decisions; stage 2 (§5.1, §5.4, §5.5) acts on them, each part behind its own switch.
- It does not check whether another supplier could provide a listing that is off this supplier's list. The marker says whose a listing is; the catalogue holds one marker per listing.
- It does not tell a listing marked for two suppliers from one marked for this supplier with a note: `BBM,MCK` counts as this supplier's.
- It does not read a marker set on a variant. The marker is the product's, and every variant of a product carries it.
- It does not raise a listing with a blank SKU as off the list: there is nothing to compare with the sheet.
- It does not use the sheet's barcode to match. Matching is by SKU only; the barcode, manufacturer and category are kept on the line for the new-product stage.
- It does not treat a multi-variant product as one decision: each variant is its own line.

### 7.8 Stage 2 and after, revised

Stage 2 (§5) now has three parts, each a store write that does not exist today and each the owner's to switch on:

1. **Prices:** set the regular price on approved price lines, and nothing else on the listing: not its name, description, category, barcode, images, stock or sale price (§7.6.1).
2. **Archive:** hide approved off-list listings and stop them being bought. Never delete; keep the address. Built, switched off (§5.4).
3. **New products:** create approved new products as hidden drafts that cannot be bought, from the sheet line kept on the draft (§7.6.1). Built, switched off (§5.5). Content and images through Product Studio, and showing a product, are not part of it.

### 7.9 Verification record for this stage

**Checks.** Type check, lint, format, the unit suite and the production build.

**The flow, locally.** A made-up six-line catalogue was uploaded as a full catalogue against local listings carrying markers. The draft showed four price lines (one with a heavy fee, priced on cost plus fee; one held for a cost above the selling price; one for a large decrease), two new products priced at the markup, and three off-list listings, all marked for the supplier. A listing marked for another supplier and several unmarked ones, also absent from the sheet, were not raised. Tick-all and bulk add, keep one by tick, archive the rest by reason, the photos filter, approval across the three kinds, and the export were exercised; the pages had no sideways overflow at 1440 or 390 wide and raised no script error. A full-catalogue upload with no marker was refused.

**Not verified.** The marker on production data beyond a 4% sample read to find it. A full-catalogue draft on production: it needs the migration, then a full catalogue sync to fill the marker. The off-list check at production size, where it also counts ninety days of sales for a few thousand listings. A phone.
