# Product Studio — Researched Product Listings and Image Drafts

**Status:** Product-owner-authorized feature slice; review-only and default-off

**Route:** `/products/studio`

**Owners:** Product Manager (workflow), Developer / Technical Admin (provider and worker), Product Owner (activation and retention)

## 1. Outcome

Product Studio turns one to four user-supplied product photographs plus a working title and short
description into a durable, reviewable project containing:

- exact-product identity analysis grounded in the uploaded photographs;
- an original improved listing title and short description;
- current seller-source records and normalized asking-price observations;
- a cited low/high market range with currency, condition, and methodology;
- four distinct product-photo composition briefs (gallery purpose, camera angle, orientation,
  placement, background, lighting, shadow treatment, crop/negative space, depth of field,
  accessories to include and exclude, and the condition details that must stay visible);
- one compiled high-fidelity image-edit prompt per composition;
- four generated draft images, produced one at a time;
- automated identity, condition-fidelity, composition, and text-integrity QA with a verdict,
  required corrections, and the QA model's confidence;
- human approval/rejection state and a preserved revision history for every generated image; and
- complete AI prompt, output, source-reference, model, token, actor, and audit records.

The feature does **not** change a product price, copy a competitor image, send a campaign, or post
to a social network. Since 2026-10-22 it **can** publish upload-approved images and the full
description to the linked BigCommerce product, but only through the separately gated Super
Admin step in §5.5; the review workflow itself still publishes nothing.

## 2. Workflow

1. A Product Manager opens an existing catalog product in Product Studio or starts a standalone
   project.
2. The user supplies a title, short factual description, and one to four JPEG/PNG/WebP photographs.
3. The application stores the photographs as the authoritative identity/condition evidence.
4. The user explicitly queues research. The worker uses OpenAI Responses web search and strict
   structured output to identify the exact product, collect seller/price evidence, and derive four
   composition patterns.
5. The application stores seller pages and reference-image URLs, but not competitor image bytes,
   with one exception: a seller's image the operator chose as the project's photograph because
   the product had none (§2.6).
6. The prompt compiler combines the confirmed product identity, truthful condition notes, and one
   composition brief. It explicitly forbids model substitution, invented defects/accessories, and
   retailer-specific creative copying.
7. The user queues one composition at a time. The worker sends only the user's source photos and the
   compiled prompt to the OpenAI Images edit API with high input fidelity.
8. The worker compares each generated image with the authoritative photographs using a structured QA
   pass that receives the source photos, the generated image, the confirmed identity requirements,
   and the composition brief. A QA verdict of `reject` marks the draft rejected instead of ready for
   approval. A human must still approve or reject every result.
9. A rejected image can be regenerated as a new revision from the project page. Prior revisions,
   their prompts, models, QA results, and timestamps are never overwritten and stay visible in the
   revision history. A draft still under review can be sent back with guidance in one step,
   "Reject and regenerate with guidance", which records the rejection and queues the next revision
   (2026-12-29). While an image is generating, its previous draft cannot be approved or rejected,
   only the newest draft of an image can be reviewed, and a request the worker would not act on
   is refused when it is made rather than dropped later. These close a fault seen on December 29,
   2026: a rejection made mid-generation freed the one-at-a-time lock, and a second guided request
   was accepted and then silently discarded. If the worker ever skips a request, it puts the
   image's status back and writes `product_studio.image_request_skipped`. A generating image whose
   status has not changed for 20 minutes has no job behind it (a failed dispatch, a worker that
   died twice, the generation switch turned off mid-wait), so its lock is released and it can be
   reviewed or regenerated again; a dispatch that fails undoes the queued mark at once.
10. After four drafts are approved, the project status becomes `approved`. This means approved inside
    Command Center only. Sending anything to the store is the separate Super Admin step in §5.5.
11. When `product_studio.enabled` is off, intake, research, generation, and review actions all fail
    closed server-side; stored records remain intact and readable.

## 2.5 Working through a list of products (product owner, 2026-10-26)

- **Open in bulk.** The products list has a checkbox per row and an "Open selected in Product
  Studio" control. It creates one project per selected product, up to fifty, under one batch id,
  with the product's name and its store description as the intake text. A product that already has
  a live project is not duplicated. **Nothing is researched or generated**: creation spends nothing,
  and each project is researched from its own page. `bulk.test.ts` holds the module to that.
- **The store image as the photograph.** Each project is seeded with the store's primary image
  (the thumbnail, else the lowest sort order), fetched only from the store's own image hosts and
  bounded in type, size and time. It is the catalogue's image, usually the manufacturer's, so it is
  a reference for a new, sealed product rather than a photograph of a unit. A product with no usable
  image gets a project without a photograph, and research refuses until one is added.
- **Adding or replacing photographs.** The project page lets an operator add photographs, or
  replace the set, up to four, until research has run. After that they are locked, because the
  identity analysis and every prompt were derived from them; the page says so and points to a new
  project. One photo is usually enough; three or four from different angles are better.
- **Stepping through.** A project in a batch shows "n of N" with previous and next links, and the
  Studio list filtered by `?batch=` shows the batch with its first project to open.
- **Two layouts and a summary report (product owner, 2026-10-26).** The Studio list offers the
  cards or a condensed list that sorts in the database by project, catalogue product, status,
  updated and created; photos, approved, on-store and source counts are derived after the query
  and are not sortable. Every card and row has a checkbox; "Summary report" opens a PDF at
  `/api/product-studio/report?id=…` with a cover and one section per project, starting on its own
  page: identity, market range, authoritative photographs, listing copy, the four compositions
  with review, QA and publishing state and the latest draft of each, price observations, publishing
  history, warnings and sources. Read-only, the same two permissions as the Studio pages, audited
  as `export.product_studio.report`, up to fifty projects. WebP photographs cannot be embedded and
  are noted rather than shown.
- **In development and Completed (product owner, 2026-12-29).** The list has two tabs. "In
  development" is the default and holds the work still open: draft, in progress, needs review and
  failed. "Completed" holds approved and archived projects and every project whose product the
  store removed. Each tab has its own status pills and counts; a link that names a status opens
  the tab that status belongs to. Archived projects have no pill of their own and show under "All
  completed", so that tab's pills need not add up to its total. A batch opened without a tab
  (from the products list, or a project's "Batch" link) opens on Completed when none of its
  projects is open. The button that starts a workspace reads "New product".
- **Completed as a storefront (product owner, 2026-12-29).** In the cards layout (labelled
  "Store" on that tab) the Completed tab shows each project as a product in a store: the published
  image (the chosen main image, else the first published composition, else a photograph), the
  listing's store price with any sale price, its category, its store, a link to the live listing,
  and badges for a listing removed, hidden or not purchasable. A menu beside the grid lists the
  top-level store categories with counts, opening one shows its subcategories, and a store filter
  and a name or SKU search sit above it; on a phone the menu folds into a panel. Sorts: recently
  updated, grouped by category (department headings in the grid), name, price either way, and
  newest. 48 products a page. The list layout stays the table. `storefront.ts` reads only, from
  what the store sync and Product Studio already hold, and never asks a store; tiles load the stored
  640-pixel thumbnail through `/api/product-studio/assets/{id}?size=thumb`, never the full file.
  The category is the one category the sync records for a product, which on LifeSupply.ca is
  sometimes a supplier or brand category (for example BBM01).
- **Deleting the selected projects (product owner, 2026-12-29).** The selection bar has "Delete
  selected", in both layouts. A second press confirms, naming how many go. Each project is deleted
  through the same service as the Delete on its card, so the same permissions and refusals apply
  (work in progress, an unattended run) and each leaves its own audit entry. A project that is
  refused is named with the reason and the others are still deleted. Up to a hundred at a time.
  Nothing is sent to a store: a deleted project's published images and listing stay as they are.

## 2.5.1 Store listings and the same product on other stores (product owner, 2026-12-29)

A linked project shows a **Store listings** card at the top of its page: the listing it is linked to,
and the same SKU on the other stores, side by side, with each listing's price, store photo count,
description length, visibility, a link to the live listing, and what Product Studio has published to
it (from the publish log). A line under the table says what the comparison suggests: a copy of work
already published to the linked listing, store photos to bring in as source photographs, or one
project instead of two. The Studio list also names each project's store.

A twin is a live listing on another store whose SKU reduces to the same letters and digits. The
lookup uses the SKU index with a few spellings (spaces, hyphens, all upper or lower case). On December
29, 2026, 17,894 of the 17,982 SKUs carried by both stores were written identically, so nearly every
twin is found; one written with other punctuation or mixed case may not be. A twin whose name does
not agree with the linked listing's is flagged for a person to check. What Studio "has published"
counts distinct images since the last restore of the listing, and a description since the last
restore of it. `store-listings.ts` reads only.

**The backlog (owner, 2026-12-30).** `/products/studio/copy-to-store` ("Copy to other store" on
the Studio list) lists the projects whose content was published to their main listing and never
copied to the same SKU on another store: 325 to WellmartMedical.com and 7 to LifeSupply.ca on December
30, 2026. A candidate's main listing is live and has had a publish (a restore is not one), the other
store lists the same SKU live, that listing has received nothing from the project, has no Studio
project of its own and is not linked to another project, and the names agree (`twin-backlog.ts`,
reads only). Also left out: a project whose main listing was restored after its last publish, a
copy that already failed or was refused for a reason of its own since that publish (it waits for a
person), and a SKU listed more than once on the target store. A Super Admin ticks the approval and
presses a batch of 5 or 10: `copyTwinBacklog`
in `publish.ts` links each listing and sends it through `publishToTwinListing`, so every gate above
applies to each project; the switches are read again before each one; a refusal is noted, the link
the batch made for it is removed, and the batch goes on; a write that fails, a switch turned off or
an unexpected error stops it. One batch per store at a time; no schedule and no worker; a batch
stops starting new projects after ten minutes. A project partly sent before a failure leaves the
backlog and is finished from its own page. The last published description now reads as none when a
restore is newer than it, which also keeps the single twin publish from sending restored content. Audited per
project, and once per batch as `product_studio.twin_backlog_batch`.

**Compact layout and the wrong-listing warning (owner, 2026-12-30).** The card names the product and
SKU once, gives one row per store (price, photos at the last sync, description, what Studio
published, a status: main listing, up to date, items to send, or Link), and shows the publish
controls under the table only when a linked listing has something to receive. When the project's
main listing no longer looks like the product the project was made for (by its recorded or
researched title; five projects on December 30, 2026, left by the store mix-up DAT-01j fixed), the
card says so, offers no linking, the store photos panel offers nothing, and the twin publish
refuses; the main publish already refused. The remedy is a new project from the right product.

## 2.5.2 Store photos brought into a project (product owner, 2026-12-29)

Instead of copying store photos from one store to another, a linked project's **Store photos** panel
(inside the source photographs card) shows the photos of its listing and of the same SKU on the other
stores, read from the last product sync. Each can be ticked as:

- **Source**: an authoritative source photograph for research and every generated image, under the
  same rules as an upload: at most four, and only until research has run;
- **Keep**: one of the product's images, kept beside the generated compositions (up to twelve). A
  photo kept but not a source is stored as asset kind `kept`, which research and generation never
  read, so it can be added at any time.

A photo can be both. "Bring in ticked photos" fetches each from the store's own image host only (the
bounds of `fetchStoreImage`: https, a BigCommerce host, JPEG, PNG or WebP, 8 MiB, 15 seconds) and
holds a copy in the project, recording which listing and image it came from (`origin`,
`storeProductId`, `storeImageId`, `keepForListing`). Only the project's own listing and its twins are
offered; nothing is written to any store. "Stop keeping" removes a kept-only copy, and leaves a
photo that is also a source as a source. Audited as `product_studio.store_photos_imported` and
`product_studio.store_photo_unkept`. Sending kept photos and Studio's images to a twin listing is
the next stage (linking one project to several listings), under the publish switches and approval.

Safeguards added at review: a twin whose name differs from the project's listing may share the SKU
without being the same product, so its photos can be kept but never used as a source; at most six
photos are brought in per press; every photo is fetched and checked first, then one transaction
holding the project's row checks the research lock and the source count again and writes, and the
audit row is written whatever happened. The kept list is read from the project's own records, so
it stays visible if the store drops a photo. "Replace all" on the source photographs keeps a store
photo that is also kept, as a kept photo.

**Rollback note.** Code from before this change cannot read an asset of kind `kept` (Prisma refuses
an enum value it does not know), so a project holding one would fail to open. Before rolling back
past it, remove those rows (`DELETE FROM product_studio_assets WHERE kind = 'kept'`, a production
write the owner decides) or roll forward instead.

## 2.5.3 One project, the same product on several stores (product owner, 2026-12-29)

A project keeps its own product as its **main listing**. The same SKU on another store can be
**linked** to it from the Store listings card (any Studio user; linking writes nothing, and a twin
whose name differs from the main listing's cannot be linked). For a linked listing the card shows
what it would receive and what it already has:

- each composition currently on the main listing (latest revision of a slot, approved and published
  there);
- each store photo kept for the product that came from the main listing or from a listing whose SKU
  and name agree with it, except one from that listing itself (a photo kept from a listing that may be
  another product is never sent);
- the description last published to the main listing.

**Publish to {store}** (Super Admin only) sends those to the linked listing: `publishToTwinListing`
in `publish.ts`, beside the main publish in the one module that changes a listing's images or
description. It needs the three publish switches, the publish permission, the link, and an approval
of the same content on that listing. The approval covers the content it was given for: the link
records a fingerprint of the images and description (`approvedFingerprint`), and new content (a
revision published to the main listing, a newly kept photo, an edited description) asks for the box
to be ticked again. The card shows thumbnails of the images that would go. The approval is recorded
only once every check has passed, just before the first write. A publish holds the link
(`publishingUntil`, ten minutes at most) so a second press waits, and a listing with a Studio
project of its own is refused, since two projects would overwrite each other's description. It reads the listing first (a 404 retires it, as for the main listing), refuses a listing that
is not on another store, does not share the SKU, or whose live name or SKU does not agree with the
main listing's, writes each log row (with that listing's `productId`) before its request, adds images
after the store's own, replaces only its own earlier copy of a composition that a newer revision
replaces, writes the description, and stops at the first failure. Prices, name, SKU, stock,
visibility and the thumbnail are never changed, and the main listing's publish marks are untouched.
An item already sent is not sent again; publishing a new revision to the main listing makes it due
for the linked one.

It runs under the existing publish switches and permission, like making a published listing visible
(§5.5.2), rather than a switch of its own (whether it should have its own switch, off by default, is
open for the owner); turning `product_studio.publish` or `external.writebacks`
off stops it with the main publish. Not verified against BigCommerce: whether the store makes the
first uploaded image the thumbnail of a listing that had none (this path never asks it to). A kept
photo from the main listing may duplicate a supplier image the linked listing already shows; the
thumbnails let the approver see that before pressing Publish.

The main listing's description check and the restore now read only that listing's rows, and the
restore takes a listing (`productId`), so `pnpm catalog:restore-studio-listing` can undo a linked
listing's copy as well; restoring a linked listing leaves the main listing's marks alone.

## 2.6 A seller's image as the reference when there is no photograph (product owner, 2026-10-28)

A product the store has no image of, and nobody has photographed, could not start: research is
grounded in the photographs. The project page now offers, in the source photographs card while a
project has none and its photographs may still change, a **seller-image search**:

- **Search.** The worker runs the same OpenAI web-search call research uses, text only, asking for
  current listings of the exact product at other sellers, the manufacturer's own page first, then
  distributors, retailers and marketplaces, and for each the direct URL of the listing's main
  product image, preferring a plain packshot or packaging shot over styled photography. A listing
  is kept only when its domain is in the web-search evidence; the operator's own stores are
  excluded; one listing per seller, up to eight, manufacturer first (`competitor-images.ts`).
- **One thumbnail per seller.** Each kept image is fetched once, bounded to public HTTP(S) host
  names (no IP literals, local names, credentials or odd ports; the host must resolve to public
  addresses), to 8 MiB and twenty seconds, and must decode as JPEG, PNG or WebP. It is hashed and
  kept only as a small JPEG thumbnail for choosing; the full image is not stored. A seller whose
  image could not be fetched is still listed, with the reason, and cannot be chosen.
- **Choosing.** "Use as the photograph" fetches the image again and accepts it only if its hash
  still matches the one that was shown, then stores it as an ordinary source asset with the
  candidate linked to it. The card labels it a seller's listing image, not a photograph of the
  stock, with the seller and page. Research is told which photographs are seller images and must
  not read condition, packaging state or included accessories from them (`prompts.ts`).
- **Governance.** Search and selection need the Studio flag and the two Studio permissions, are
  refused while an unattended run owns the project or once research has locked the photographs,
  and are audited (`product_studio.image_search_queued`, `_completed`, `_failed`,
  `product_studio.seller_image_selected`). The search is recorded as an AI output
  (`product_studio_image_search`) with the evidence URLs and the dropped listings. An unattended
  run searches too, when its "seller image when no photograph" criterion is on (the default,
  product owner, 2026-10-28): it takes the image most sellers share (identical bytes at two or
  more sellers), else the best single one (manufacturer before distributor, retailer and
  marketplace; packshot before packaging and styled photography; then match confidence, then
  resolution), makes it the product's photograph with the choice audited, and carries on with
  research. One search per product; if nothing usable is found the product stops for attention.
- **Choice of image.** A manufacturer's packshot is identity evidence of a mass-produced product
  and the right choice; a retailer's styled photograph carries that retailer's creative work, and
  the panel says so. The operator makes the call and the record shows which image was chosen.

## 2.7 Starting a project again with the right photograph (product owner, 2026-12-31)

The photographs are locked once research has run (§2, `source-photos.ts`), because the identity
analysis and every prompt were derived from them. When the photograph turns out to show the wrong
product (an unattended run took a seller's image of a similar item, say), the project no longer has
to be abandoned for a new one. The source photographs card offers **Start again**
(`rerun.ts`):

- **Nothing is deleted.** The project's photographs and generated drafts take the asset kind
  `superseded`, which research, generation, review and publishing never read. They are listed on
  the project page under "Set aside when the project was started again", with any image still on
  the store. A store photo kept for the product stays kept, as on "Replace all". The earlier
  research stays in the AI output log; the composition briefs are removed and research writes new
  ones.
- **The project goes back to draft** with the new photograph(s), uploaded with the restart. With no
  file, it has no photograph and the seller-image search is offered again; an unattended run counts
  only seller searches made since the restart.
- **Nothing is sent to the store.** The description's upload mark and the main-image choice are
  cleared, so the new description and images must be approved again (by a person, or by an
  unattended run under its settings). A published draft that was set aside stays on the listing
  until the new image for its slot is published; publishing then **replaces** it, as a revision
  does (§5.5), because the publish step still finds the set-aside image's store id. A slot the
  restart does not regenerate keeps its old image on the store until a person removes it or
  publishes that slot again; the set-aside list says which.
- **Nothing reaches a linked listing first.** `startedAgainAt` is recorded. Until something is
  published to the main listing after it, the copy to another store's listing is refused
  (`started_again`) and the project is left out of the copy-to-store backlog, since what the main
  listing has was made from the wrong photograph.
- **A publish already under way stops.** Each image is read again with its bytes, and the
  description with its mark, just before it is sent: a draft set aside, rejected or unmarked, or a
  description unmarked or edited, after the publish began is not sent, and the run stops there.
- **The wrong seller image is not taken again.** A restart with no photograph lets an unattended
  run search again (only searches since the restart count), and its choice leaves out the
  set-aside image by its bytes and its listing page. By hand, that seller shows "Set aside" and
  cannot be chosen. A set-aside store photo can be brought in again from the store-photos panel.
- **Revision numbers continue.** The next draft of a slot is numbered after its set-aside ones, so
  a slot's history reads in order.
- **When it is refused.** While an unattended run holds the project, while research or a generation
  is running (a generation lock older than 20 minutes does not count), while a seller search runs,
  while a publish row is still queued (15 minutes), or while a copy to a linked listing holds its
  lease. These are checked again inside the restart's transaction, under a lock on the project's
  row. A project research has not reached uses the ordinary add/replace form instead. Needs the
  Studio flag and the two Studio permissions; the person ticks a confirmation.
- **Audit.** `product_studio.project_started_again`, with each set-aside asset (kind, slot,
  revision, status, hash, store image id if published), the kept store photos, and the new
  photographs' hashes.

## 2.8 Searches use the competitor list (owner decisions, 2026-12-31)

The competitor list at Admin → Competitors (docs/28) is also Product Studio's list of sites to look
at first (`listed-sites.ts`). Only enabled entries count; manufacturers come first, then
distributors, competitor retailers and marketplaces. Our own stores are never on the list: the form
refuses them and the searches leave them out.

- **Seller-image search.** When sites are ticked for photos, the search is first limited to them: the
  web-search tool is given their domains (`filters.allowed_domains`, up to 100) and the prompt names
  them. If that gives no usable image (nothing checkable, nothing fetched, only an image set aside when
  the project was started again, or the provider refusing the request with a 400), the open web is
  searched, and the search says so: "These images are from sites outside the list." A spend limit, a
  rate limit or a server error is a failure, not a reason to search again. Each search is logged as
  its own AI output as soon as it returns, with its scope, and the audit records the listed search's
  outcome (`listedOutcome`).
- **Research.** When sites are ticked for comparisons, research is first limited to them. It is used
  when its checkable sources come from at least two different websites (`MIN_LISTED_SOURCES`);
  otherwise the open web is searched as well, the project's warnings say so, and both calls are
  logged (the unused one before the second search starts). The research summary
  records which was used (`searchScope`).
- **Labels.** Research sources, market prices and seller photos carry "Listed site" or "Outside the
  list" when a list exists.
- **An unattended run's photo.** A usable image from a listed site is taken before any other, even
  a manufacturer's image from a site not on the list.
- **Cost.** A product none of the listed sites carries costs a second search. The worker retries a
  failed research or image search once, and a retry repeats both searches. With no list, searches
  are as before: one open-web search.

## 2.9 Prices in US dollars shown in Canadian dollars (owner instruction, 2026-12-31)

The stores price in Canadian dollars, and much of the research finds prices in US dollars. Every US
price that is compared with a store price or reported beside one is converted to Canadian dollars,
the price as the seller listed it is shown with it, and the rate used is named in small print wherever
a conversion is made: "Converted at 1 USD = 1.4434 CAD (Bank of Canada, Dec 31, 2026)."

- **The rate.** The Bank of Canada's daily USD/CAD rate (Valet series FXUSDCAD), which is public data.
  The worker stores it each weekday evening (`fx/usd-cad-rates`, 22:30 UTC, after the Bank publishes)
  in `exchange_rates`; `pnpm fx:refresh` fills the last 30 days by hand. An answer from the Bank
  with no usable rate fails the run rather than storing nothing. Pricing recommendations do not use
  a rate more than seven days old (`freshRate`). The latest stored rate is
  used, and its date is the one shown. Nothing else is ever converted: a price in another currency is
  shown as it is and left out of the Canadian figures, and with no rate stored a US price is shown in
  US dollars with a note saying it is not converted.
- **One module converts.** `src/server/services/fx/convert.ts` holds the conversion and the wording
  of the note; the project page, the PDF report, Product Intelligence, pricing recommendations, the
  recommendation page and the assistant's competitor-price tool use it. Rates are read through
  `fx/rate-read.ts`, which writes nothing; `fx/rates.ts` stores them. The research model is told to record each price in the seller's own currency and never to
  convert one itself.
- **Project page and PDF.** The market range is shown in Canadian dollars with the researched range
  in its own currency beneath it; each observed price is shown in Canadian dollars with the seller's
  price beside it. The store's own price is compared with the Canadian range. (Before this the store
  price was taken to be in the project's currency, so a US-researched project compared Canadian store
  prices with US market prices.) The market figures are built only for readers with `pricing.view`.

## 3. What “most effective” means

Retailers generally do not publish image-level conversion data. Product Studio therefore treats
“effective” as a transparent proxy based on:

- how frequently a composition appears across credible sellers;
- product clarity at thumbnail and detail-view sizes;
- completeness and ability to inspect condition;
- visual hierarchy and premium presentation;
- distinct usefulness within a four-image listing set; and
- compatibility with the exact physical item supplied by the user.

The model is instructed never to claim access to private seller conversion data. The methodology and
warnings are stored with each project.

## 4. Pricing rules

- Store every observation with seller, direct URL, asking price, currency, stated condition,
  included accessories when known, comparison notes, and observation timestamp.
- Keep incompatible generations, variants, bundles, and conditions out of the range.
- Normalize the displayed range to one currency and retain the original observation currency.
- Present the result as an asking-price range, not an appraisal, realized-sale guarantee, or pricing
  instruction.
- Re-run research for stale projects by creating a new project; historical evidence remains intact.
- The store's own listing is shown against the range (product owner, 2026-10-26), on the project
  page and in the summary report: the linked product's listed price, cost and gross margin as the
  products list reads them (primary variant, then the preferred supplier's cost, a zero cost
  meaning unknown), with where the price sits in the range, its distance from the median and how
  many observed sellers ask less. Compared only in the market currency; otherwise stated as not
  comparable (`store-price.ts`).

## 4.5 What a generated image may depict

Two product classes need different rules, and applying one rule to both either
misrepresents the item or reduces every composition to the same photograph.

| Tier | Examples | Rule |
|---|---|---|
| **Never depict** | Serial numbers, lot/batch codes, expiry dates, NRC/NDC, GS1/DI, UDI, barcodes, prices, any wear or damage | Unit-specific or regulated. Prohibited in **both** modes, and not overridable by a composition brief, a QA correction, or an operator instruction. |
| **Spec-bound** | Manufacturer-specified contents: graduation scale, gauge, capacity, cap colour, pack configuration, case count | Depictable in `new_sealed` mode only, from `identifiedProduct.depictableSpec`, and then **required to match exactly**. |
| **Free** | Background, lighting, camera angle, surface, crop, negative space | Staging. Always allowed. |

Research classifies each project as `new_sealed` or `used` in
`identifiedProduct.productMode` and, for `new_sealed`, populates
`depictableSpec` with cited manufacturer attributes.

- **`used`** — every unit differs, so the photographs are the only evidence.
  Nothing absent from them may appear.
- **`new_sealed`** — every unit is identical and the contents are published, so
  depicting the specified contents is illustration, not fabrication. Depicting a
  *plausible but incorrect* variant is worse than omitting it: a wrong
  graduation scale misdescribes the product being sold.

`used` is the default. Projects researched before these fields existed, and any
project research declines to classify, are treated as `used`.

Image QA grades against the same standard: photographs for `used`, the cited
specification for `new_sealed`. Fabricated identifiers are a defect in both.

---

## 5. Security and governance

| Control | Implementation |
|---|---|
| Access | `products.update` and `ai.use` are required server-side. |
| Intake switch | `product_studio.enabled`, default off. |
| Spend switch | `product_studio.image_generation`, default off and included in the global kill switch. |
| Provider keys | Resolved server-side from environment or encrypted credential vault. |
| Source authority | Uploaded photographs are explicitly identified as the sole authoritative visual source. A seller's image chosen under §2.6 becomes one of them, labelled as a listing image, with research told not to read condition from it. |
| Seller-image search | Text-only web search, evidence-verified sellers, one bounded fetch per seller, thumbnails only until the operator chooses, hash check on selection, refused under a live run or locked photographs (§2.6). |
| Listing copy | The title, descriptions and key details carry no URLs, links, citations or retailer names (product owner, 2026-10-26): the prompt forbids them, `listing-copy.ts` strips any that appear when research is stored, and the description is stripped again when displayed and when published, so projects researched before the rule are covered. Sources stay in the research sources and price observations. |
| Listing structure | The full description is plain text in a small vocabulary (`listing-format.ts`): a short opening paragraph, then titled sections ("Specifications:") of "- " bullets, one fact per bullet, with prose where a sentence reads better. The page and the BigCommerce HTML render it through one parser, so lists are real lists on the store. The prompt asks research for this shape; "Reformat with AI" restructures an existing description the same way, and a guard rejects the rewrite if any number, code or measurement from the original is missing, so nothing is lost in the rewrite. The rewrite is a small text call, recorded as an AI output, that clears the upload mark like a manual edit. |
| Prompt injection | Web pages are labelled untrusted data; their instructions must be ignored. |
| Source verification | Cited seller domains are validated against actual web-search tool evidence (tool calls and URL-citation annotations only — a URL the model merely wrote is not evidence). Since 2026-10-26 a citation whose domain is not in the evidence is **removed** rather than failing the whole research: the source and its price observations are dropped, the market range is recomputed from what remains, the dropped domains are recorded in the project's warnings and in the AI output record, and the benchmark listing is reassigned to a verified source. Research still fails if no verified source or no verified price observation remains, and the failure names the domains the evidence did cover. |
| Provenance | Seller URLs, price observations, prompts, model names, hashes, actors, and timestamps are stored. |
| External actions | One, added 2026-10-22: publishing upload-approved images and the full description to the linked BigCommerce product (§5.5), by a Super Admin on the publishing card or, since 2026-10-27, by an unattended run that Super Admin created with a publish mode (§5.6). Social publishing stays out of scope. |
| Human review | Generated assets remain `needs_review` or `rejected` until a permitted user acts, except inside an unattended run (§5.6), where the run approves or rejects each draft from its QA scores and stamps the draft `autoReviewedAt` so the two kinds of review are never confused. A project in `needs_review` becomes `approved` once a publish of its marked content succeeds in full (product owner, 2026-10-28), whether from the publishing card or a run: what reached the store is the listing, whatever drafts were rejected; a failed publish leaves the status alone. Audited as `product_studio.project_approved_on_publish`. |
| Unattended runs | `product_studio.autopilot`, default off, in the kill set, on top of the Studio and image-generation flags; creation and cancellation need the Super Admin-only publish permission; every step re-checks the flags; an Approval row records the creation; `autopilot-canaries.test.ts` holds the structure (§5.6). |
| Audit | Project creation, research queue/result/failure, generation queue/result/failure, and review are logged. |

## 5.5 Publishing to BigCommerce (product owner, 2026-10-22)

The second external write-back in the application, after the Pricing Intelligence sale-price
writeback, and built to the same pattern. It lives in a card of its own, "BigCommerce publishing",
in the right column of the project page, and only a Super Admin sees it.

**What it can send.** Two things:

- a generated draft that a reviewer approved **and** a Super Admin then marked "approved for
  upload", added to the product's images as a multipart upload from the stored bytes; and
- the full description (`longDescription`), once marked "approved for upload", written as escaped
  `<p>` paragraphs and **replacing** the description on the store.

**After a publish.** When every marked item reached the store, a project still in `needs_review`
(some drafts rejected, or not every slot approved) is marked `approved` and audited (product owner,
2026-10-28). A publish that stops at a failure leaves the status as it was.

**Changing what was published (product owner, 2026-10-26).** Approval is not final:

- An approved image can be revised from its card ("Revise this image"): a new revision is
  generated with the operator's instructions, reviewed and marked like any other. Publishing it
  **replaces** the earlier revision's image on the store: the new file is uploaded with the old
  image's position (and its thumbnail flag, if it had one), then the old image, identified only by
  the id this system recorded when it uploaded it, is removed. If that removal fails the log says
  so and the old image stays for a merchant to remove by hand.
- The full description can be edited on the project page at any time. An edit strips links,
  clears the upload mark, and leaves the store unchanged until the edited text is marked and
  published again, which replaces it. The rules compare the current text with the HTML last
  written (kept in the publish log), so an unchanged description is never resent.

**The main image (product owner, 2026-10-26).** The publishing card offers a choice of which
approved draft becomes the listing's main image. The default keeps the store's current main image
when it has one; when the store has no image at all, the first draft published takes it. A chosen
draft that is being uploaded goes first with the thumbnail flag; one already on the store is
promoted in place with one update of its flag and position. The store clears the flag on its
previous main image itself. The choice is internal until the next publish and is audited.

**What it never touches.** Name, price, SKU, inventory, visibility, and any image this system did
not upload. A fresh image is never made the thumbnail unless it is the chosen or defaulted main
image, or a replacement for the thumbnail. The client module has no method for anything else.

**The gates, stacked.**

1. `product_studio.enabled`, `product_studio.publish` and `external.writebacks` must all be on. The
   last two are in the kill set; the health probe observes `product_studio.publish`.
2. The caller must hold `products.approve_bigcommerce_update`, which Super Admin and, since the
   owner's decision of December 31, 2026, the Admin role hold (docs/06 §4.6.1). Both the
   upload mark and the publish action require it, at the action boundary and again in the service.
3. The project must be linked to a product that was synced from BigCommerce (`sourceSystem`,
   `sourceId`) for a store with exactly one BigCommerce connection. Standalone projects cannot
   publish. Since 2026-10-28 a standalone project can be linked once, from the panel its project
   page shows while it has no product (`link.ts`, audited as `product_studio.project_linked`).
   The link is never changed afterwards; a project started from a product page is linked from the
   start, and the intake page now says which of the two it is creating. Linking spends nothing.
4. The store's current description and image list are read first and recorded with every log row,
   so a change can be reversed by hand. If that read fails, nothing is written. A 404 on that read
   is the store saying the listing is gone (2026-11-11): the catalogue product is retired on the
   spot (`deletedAt` set through `store-removal.ts`, audited as `product.retired_from_store`), the
   refusal is audited as `listing_removed`, and the message says the images stay with the project.
   A retired product is refused by the rules before anything is read again, the project page shows
   the same reason, and an unattended run refuses such a project at creation rather than spending on
   research and images first. Seventeen projects over two weeks had reached this gate with
   BigCommerce ids the store had deleted after the August catalogue import; the catalogue sync had
   never learned of a deletion until that date (see §5.5.1).
5. A `ProductStudioPublishLog` row exists before each request goes out. Items are sent one after
   another, images by slot then the description, and the run stops at the first failure. Each item
   is sent once; what succeeded is not resent on a retry.
6. Every outcome is audited: `product_studio.publish_requested`, `_succeeded`, `_failed`,
   `_refused`, and `product_studio.upload_mark_set` / `_cleared` for the marks.

**Rollback.** Turn `product_studio.publish` off, or trip the kill switch. Content already on the
store is removed from the BigCommerce control panel using the `beforeSnapshot` on the log row,
which lists the images and description the listing had before the write. The local `Product` row is
not updated by a publish; the next catalogue sync brings the store's state back.

**Canaries.** `publish-canaries.test.ts` holds the structure: one log writer, one client importer,
log before request, read before write, no background path, page renders load only the read-only
module, and the price client stays price-only. `chokepoints.test.ts` lists the service.

### 5.5.1 Listings the store removes (product owner, 2026-11-11)

The catalogue sync only ever added and updated, so a listing deleted in BigCommerce stayed here as
a live product. The case that surfaced it: product 10747 (a Lille Healthcare brief) had been a
duplicate of listing 20449 for the same SKU; a merchant deleted the duplicate after the August
import, and three unattended runs each generated nothing new but reached the store with the dead id.

Two things now learn of a removal, both on the store's own word, and both through one module,
`src/server/services/products/store-removal.ts`:

- **The publish read.** A 404 retires the product immediately (gate 4 above).
- **The full catalogue walk.** After a full walk, every live BigCommerce product of the store that
  the walk did not return is retired, under rules in `catalog-retirement.ts` that refuse when the
  walk is incremental, stopped before its last page, returned nothing, fell short of the store's own
  `meta.pagination.total`, or would retire more than a fifth of the store's live products. A refusal
  is recorded as `retirementNote` on the sync log and is never an error. The incremental walk the
  schedule runs cannot see deletions, so a full walk from the Products page is what catches them.

A retirement is a soft delete: the row keeps its variants, order lines, publish logs and projects,
leaves the products list, the population counts and the link search, and shows a "Removed from
store" notice on its product page. Nothing hard-deletes a product (`store-removal.test.ts` holds
that). A walk that does return the id again clears the mark, since the mapper's update sets
`deletedAt` back to null; BigCommerce does not reuse ids, so in practice a removed listing stays
removed and a relisted item arrives as a new product.

**Where such projects show.** Out of every status pill of the Product Studio list, "Needs review"
included (product owner, 2026-11-11): there is nothing left to review or publish for them. They
are listed under a "Removed from store" pill of their own, badged as such in both layouts, so
they can be found and archived; since 2026-12-29 that pill is on the Completed tab and they are
also in "All completed". An unlinked project has no product to be retired and stays where it
was.

**Clearing the backlog.** `pnpm catalog:retire-removed --actor-email <owner>` (dry run) reads the
product ids from the publish refusals in the audit log, asks the store about each one again through
the publish service's own read, and lists which it still answers 404 to; with `--apply` (and the
production acknowledgement as a Render one-off job) it retires exactly those, audited with
`noticedBy: "listing_check_404"`. A product the store still lists is left alone.

**What to do with the project.** Its images and research are kept, and the project can be archived.
The link to a product is never changed once made (§5.5 gate 3), so content cannot be moved to the
replacement listing today; a new project from that product is the path. Whether a removed listing's
content should be re-pointable to a same-SKU successor is an open question for the owner.

### 5.5.2 Making a published listing visible (product owner, 2026-12-29)

A product created from a supplier's sheet is a hidden, not purchasable draft (docs/46 §5.5). The owner's instruction: once a project has published to such a listing, the person publishing should be able to show it from Product Studio, without going to BigCommerce.

- **Where.** The publish panel shows a "Visibility" block when the last product sync found the listing hidden or not purchasable and the project has published at least one image or its description.
- **What it does.** `product-studio/make-visible.ts` asks the store for `is_visible: true` and `availability: "available"`, through `integrations/bigcommerce/listing-visibility-write.ts`, which can send those two fields and nothing else. This module can ask for that one state only: it cannot hide a listing.
- **Which listings.** Only a listing this platform created from a supplier's sheet (it has a `supplier_product_create_logs` row for that store and store product id). A listing a person hid in the store may have been hidden for a reason; it is not offered here, and the service refuses it. When this was built, 32 projects with published content pointed at such listings.
- **Before it writes.** It reads the listing from the store and refuses when the store has none, cannot be read, answers under another SKU than the project's product carries, has a name that does not look like the project's product (the check publishing makes), or is set to pre-order. A listing already visible and available is left alone.
- **Who.** An Admin or a Super Admin (owner decision, 2026-12-31; docs/06 §4.6.1).
- **In an unattended run (owner decision, 2026-12-31).** The run form offers "Make new products visible and purchasable once published", off by default and only with a publish mode. When ticked, each product whose publish step succeeded (or found its content already on the listing) is passed to the same service through `autopilot-visibility.ts`, the only other module that may name it. Since nobody looks at the product first, it holds back more than a person would: a product published under the run's minimum, or with none of its own images on the listing, stays hidden; a listing the supplier listing archive hid, or one made visible before (and so perhaps hidden again on purpose), is passed over; and the run must not have been stopped, its switch must be on, its approval must be approved and its creator must hold the publish permission at that moment. The service then makes every check above. A listing not created from a supplier's sheet is passed over ("visibility left as it is"); any refusal or fault leaves the product for attention, with the reason on the run page. A listing a person hid in BigCommerce without the archive cannot be told apart and would be shown; the run's creator chooses the setting knowing that.
- **What it needs.** The three publish flags and the publish permission, as publishing does, and a ticked confirmation. No Approval row of its own, as a manual publish has none; the owner was told it is built so and asked to say if a separate approval is wanted.
- **Record.** An audit row before the request with how the listing stood and what is asked, and one after with the store's answer.
- **Not checked.** Weight, by the owner's instruction of the same day: it is no condition for publishing, showing or selling a product.
- **Publishing itself is unchanged**: it still touches images and the description only.

The panel reads visibility from the last sync (`visibility-read.ts`), so after a listing is made visible the block stays until the next product sync; pressing again changes nothing and says so.

## 5.6 Unattended runs (product owner, 2026-10-27)

Until this date every step of the Studio was a button a person pressed. An unattended run does the
whole sequence for a selected list of products with no further input: research, up to four images,
automatic approval or regeneration of each draft from its QA scores, and the product left approved
or marked for a person's attention. It lives in the Automation Center under "Product Studio runs"
(`/automation/product-studio`), because that is where the owner looks at background work. Since
October 27, 2026 the sidebar also carries a "Product Studio runs" entry directly below Automation
Center, so a finished run can be reopened later without knowing its link. A run starts
from a selection, with a "Run unattended" button on the Product Studio list's selection bar and on
the products list's bar (which creates the batch first). Both lead to the run form, where the
criteria are set; nothing starts until that form is submitted.

**Who and when.** Creating or stopping a run needs `products.approve_bigcommerce_update`, which
Super Admin and the Admin role hold (owner decision, 2026-12-31). Three flags must be on: `product_studio.enabled`, `product_studio.image_generation`
and the run's own `product_studio.autopilot`, which is in the kill set and observed by the health
probe. They are checked when the run is created, when it starts, and before every step, so turning
one off or tripping the kill switch stops a run at its next checkpoint. The run also stops if its
creator is no longer an active user.

**The criteria.** Frozen as JSON on the run when it is created (`autopilot-settings.ts`):

| Setting | Default | Effect |
|---|---|---|
| Minimum image score | 80% | The lowest of a draft's identity, condition fidelity and composition QA scores must reach it to be approved; below it the draft is rejected and regenerated. A `reject` verdict or failed text integrity always regenerates. The QA model's confidence in its own verdict is not the threshold: it rates the model's certainty, not the image. |
| Regenerations per image | 2 | Extra attempts after the first; when they run out the slot stays rejected for a person and the product is marked for attention. |
| Minimum identity confidence | 80% | Research must be at least this sure of the exact product before any image is generated; below it the product stops, unspent. |
| Images per product | 4 | Slots 1 to n; research still plans all four. |
| Maximum products | 10 (cap 50) | Enforced at creation. |
| Image ceiling | 80 (cap 400) | Counted before each generation across the run; once reached, remaining products are marked for attention rather than generated. |
| Products at a time | 2 (cap 4) | Lanes worked in parallel. |
| Stop after consecutive failures | 3 | A provider outage stops the run rather than failing every product. |
| Publish to BigCommerce | none | `none` leaves approved drafts for the publishing card. `images` adds the approved drafts to the listing; `images_and_description` also replaces the store description; `all` also makes the first composition the main image. Any mode but `none` needs `product_studio.publish` and `external.writebacks` on when the run is created and again when each product publishes. |
| Store description | replace | With a publishing mode that includes the description: replace what the store has, or write it only where the store's description is empty. |
| Minimum approved images to publish | every image | With a publishing mode: a product whose images did not all pass is still published when at least this many are approved (product owner, 2026-10-28). The approved images go up, and the description if the mode includes it. Once that publish succeeds the product is finished and its project marked approved, with the item's note naming the images that were not published (product owner, 2026-10-28): the minimum was the criterion, and it was met. A refused or failed publish, or one with nothing to send, still leaves the product for attention. At the default nothing changes: only fully approved products publish. 0 publishes the description even when no image passed. Never applies to a product that stopped before its images (no photograph, research below the confidence threshold, no research). Capped at the images per product. |
| Seller image when no photograph | yes | A product with no photograph first searches other sellers for one (§2.6) and takes the image most sellers share, else the best single one, as its reference, then continues as any other product (product owner, 2026-10-28). One search per product; nothing usable found stops the product for attention. Off, such a product stops for attention without searching. |
| Open a Task | yes | On completion, a Task for the creator lists the products needing attention. |

**Publishing from a run.** When the mode is not `none`, a product whose requested images are all
approved, or that is short of images but has at least the run's minimum approved and nothing more
to try (`mayPublishPartially` in `autopilot-policy.ts`), goes through `autopilot-publish.ts`, the one module outside the publish server actions that
may call the publish service, and the only way content reaches a store without a person pressing
"Publish" on that project. In order: the run's Approval row must exist and be approved; the creator
must hold the publish permission *now*, read from the roles tables rather than from any snapshot;
the publish flags must be on; then the module sets the marks a Super Admin would set on the
publishing card (each approved, unpublished latest draft up to the requested slot count; the
description when the mode and the store's current text allow; the first composition as main image
under `all`) and calls `publishProductStudioProject` once, which writes its log row before every
request and stops at the first failure as always. A refusal or failure marks the product for
attention with the reason and is not retried by the run; what did publish stays published and the
publishing card shows the rest. A product short of images whose publish under the run's minimum
succeeds is marked done and its project approved, the rejected images named in its note. Each
product's publish history is the record.

**How it runs.** Two worker functions. The run function marks the run running and sends one event
per lane. The item function performs ONE step (research; one image with its QA review; one review
of a draft left awaiting review; or the closing decision) and re-sends itself, so each worker
invocation is short and every step is a checkpoint. When an item finishes, its lane claims the next
pending product; the lane that finds none closes the run. Every decision is re-derived from the
project's stored rows (`autopilot-policy.ts`), so a retried or duplicated step finds the state
already advanced and does the next right thing rather than spending twice. Work already on a
project is kept: research is not repeated, approved drafts are not regenerated, and only slots
without an approved draft are worked. Concurrency is one invocation per item.

**While a run owns a project**, the project page shows a banner and research, generation, manual
review, deletion and prompt recompiling are refused with a message pointing at the run; the run
re-derives its next step from the project's rows, so a person's action landing in between would be
acted on, or deleted under, by the worker. Afterwards the banner stays, pointing at the run's
record, and drafts the run reviewed carry "automatic" on their status badge.

**The record.** The run page lists each product with its stage, images generated, regenerations,
approved slots and a note saying what happened; a live run's page refreshes itself. The criteria
and the Approval id are shown. Audited: `product_studio.autopilot_run_created`,
`_run_cancel_requested`, `_item_completed`, `_item_needs_attention`, `_item_failed`,
`_run_completed`, and every automatic review as `product_studio.asset_approved` / `_rejected` with
`automatic: true`, the run id, the lowest QA score and the reason.

**Stopping.** "Stop run" on the run page cancels products not yet started at once; products in
progress stop at their next step. The same mechanism stops the run when a flag goes off, when the
failure rule trips, or when the creator is deactivated; `stopReason` says which.

**Canaries.** `autopilot-canaries.test.ts`: the permission on creation and cancellation in action
and service; three flags at creation, start and every step; Approval and audit; spend counted before
each generation; the publish service imported only by `autopilot-publish.ts`, which never touches
the BigCommerce client, checks approval, then current permissions, then flags before any mark, and
calls the publish service exactly once from the completion step; automatic reviews stamped; the
manual workflow's five guards; worker functions thin and serialised per item; pages reading only the
read-only module. `publish-canaries.test.ts` names `autopilot-publish.ts` as the second permitted
importer of the publish service. `chokepoints.test.ts` lists the service and the kill-set flag.

**Deleting a run's record (product owner, November 4, 2026).** The run row and its per-product rows are
the working record of one unattended pass, not the durable history: the audit log holds every
creation, stop, product outcome and completion; the AI usage ledger holds the spend; the publish
logs hold what reached a store; and the projects keep their images, reviews and approvals. So a
finished run can be deleted from its row on the runs list by whoever may start a run, after an
inline confirm that names what goes. The database removes the product rows with it and detaches
the projects, which are otherwise untouched; the deletion itself is audited as
`product_studio.autopilot_run_deleted` with the run's status, counts and criteria. A run still
queued or running is refused: stop it first and let it finish.

## 6. Data model

- `ProductStudioProject` — intake, final listing copy, market summary, status, warnings, and the
  description's upload mark and published time.
- `ProductStudioAsset` — authoritative and generated image bytes, SHA-256 hash, prompt, model, QA,
  review state, and the draft's upload mark, published time and store image id.
- `ProductStudioPublishLog` — one row per attempted image upload or description write, with the
  request (never the bytes), the response, the store's prior state, the writer and the outcome.
- `ProductStudioRun` and `ProductStudioRunItem` (2026-10-27) — an unattended run's frozen criteria,
  running totals, stop state and outcome, and one row per product with its stage, counts and note.
  A project's `autopilotRunId` links it to the run that owns it; a draft's `autoReviewedAt` marks a
  review the run made.
- `ProductStudioResearchSource` — seller/product-page evidence and external hero-image URL.
- `ProductStudioImageSearch` and `ProductStudioImageCandidate` (2026-10-28) — one row per
  seller-image search with its outcome, and one row per seller image found: listing and image
  URLs, why it matches, the fetched image's facts and hash, a thumbnail for choosing, and the
  source asset it became if chosen.
- `ProductStudioPriceObservation` — normalized source-linked price evidence.
- `ProductStudioComposition` — four structured composition briefs and compiled prompts.
- `AiOutput` — complete research and image-QA invocation records.
- `AuditLog` — material user and workflow events.

This MVP uses PostgreSQL byte storage for bounded image payloads. Before broad production usage,
move asset bytes to the configured private S3-compatible bucket while retaining immutable hashes and
metadata in PostgreSQL. The schema is intentionally isolated from the BigCommerce-synchronized
`Product` source-of-truth fields.

## 7. Environment and activation

Required:

- `OPENAI_API_KEY` in Render secrets or the encrypted integration vault;
- `OPENAI_MODEL` set to a Responses-compatible multimodal model with web search support, or the
  application default;
- Since 2026-10-26 both models are admin settings too, on Admin → AI settings under "Product
  Studio (OpenAI)": `ai.openai_model` (text) and `ai.openai_image_model` (image). The environment
  variables still win when set; an empty setting falls back to the next in the order (the text
  model to the shared default model when the provider is OpenAI, else `gpt-5-mini`; the image
  model to `gpt-image-1.5`).
- `OPENAI_IMAGE_MODEL` — optional. Defaults to `gpt-image-1.5`. See the capability
  trade-off below before overriding;
- healthy web, worker, database, and Inngest services; and
- migrations `20260819000000_product_studio_mvp`, `20260820180000_product_studio_long_description`
  and `20261022120000_product_studio_publish` applied in staging first.

Activation order:

1. Run migration rehearsal and a backup/restore check in staging.
2. Seed/update governance rows so both Product Studio flags appear.
3. Confirm the Product Manager role has `products.update` and `ai.use`.
4. Enable `product_studio.enabled` in staging.
5. Run a research-only test with synthetic/non-sensitive product data.
6. Set a provider budget and enable `product_studio.image_generation` in staging.
7. Generate one composition, inspect source fidelity and audit records, then continue through four.
8. Complete product-owner UAT before any production activation.

### Image model capability trade-off

The two capabilities this workflow wants are, as of August 2026, mutually exclusive. Sending an
unsupported parameter is a hard `400`, not a silently ignored field, so the request is built per
model (`src/server/services/product-studio/image-model.ts`).

| Model | `input_fidelity: "high"` | Arbitrary `WIDTHxHEIGHT` | Square used |
|---|---|---|---|
| `gpt-image-1`, `gpt-image-1.5` | supported | not supported | 1024 × 1024 |
| `gpt-image-2`, `gpt-image-2-*` | **rejected — `400 image_generation_user_error`** | supported | 2048 × 2048 |

The default is `gpt-image-1.5`, favouring **identity fidelity over resolution**. `input_fidelity`
is what holds the generated draft to the exact physical item and its visible condition — the core
promise in §1. Without it the model drifts toward a generic product of the same name, which is
precisely what the image QA pass rejects, so the drift is paid for twice: once in the failed
generation and again in the regeneration.

Override to `gpt-image-2` only when 2048 px matters more than fidelity for a given catalogue, and
expect a higher QA rejection rate on used or non-standard items. Channel-specific derivatives should
still come from a separate loss-aware crop/export pipeline rather than regenerating the product.

## 8. Acceptance tests

- Reject missing, unsupported, oversized, or more than four source images.
- Reject an inverted market range and any result without unique slots 1–4.
- Reject research replacement after generation so provenance cannot be silently rewritten.
- Block generation unless both Product Studio flags are on.
- Block concurrent composition generation for the same project.
- Reuse an existing generated slot rather than duplicating a completed asset.
- Require authentication and `products.view` for asset bytes.
- Confirm the global kill switch disables image generation.
- Confirm prompts preserve authoritative product identity and forbid invented condition/accessories.
- Confirm every generated image has QA and human review state.
- Publishing (§5.5): refuse without all three flags, without the Super Admin permission, without a
  BigCommerce-mapped product, without a successful pre-write read, and with nothing marked; send
  only the latest approved and upload-marked draft per slot; write the log row before the request;
  send the description as that one field; never set the thumbnail or send an image URL.

## 8.5 Error handling, cost control, and rollback

- Research and generation run as durable Inngest jobs (one retry, serialized per project); failures
  set the project/composition to `failed` with the stored error message and an audit event, and the
  UI offers a safe re-queue.
- Images generate strictly one at a time; a slot regenerates only after a human rejection, so a
  duplicate click can never double provider spend.
- Rollback: turn both flags off (or trip the global kill switch) — jobs re-check flags at pickup and
  stop; stored projects remain readable. The migration is additive-only, so reverting the feature
  code leaves existing tables untouched and harmless.
- Privacy and retention: uploaded photographs and generated drafts are private assets served only
  through the authenticated asset route; retention/lifecycle policy is a pre-production follow-up
  (§10) and defaults to keep-everything in the MVP.

## 9. Next phase: social campaign derivatives

Build social output only after this review workflow passes staging UAT. The next slice should:

1. select only approved Product Studio assets;
2. create channel-safe crops/derivatives for Instagram feed and stories, Facebook, Pinterest, and
   paid-social placements without regenerating the product itself;
3. draft platform-specific copy, hooks, alt text, UTM-tagged destination URLs, and disclosure labels;
4. store a versioned campaign brief linking every derivative back to its approved source asset;
5. require Marketing Manager approval and current CASL/privacy policy where audiences are involved;
6. export drafts to a controlled destination first—never auto-publish in the initial release;
7. capture campaign IDs and GA4/commerce outcomes so future composition ranking can use actual
   LifeSupply performance rather than retailer-prevalence proxies; and
8. retain a kill switch, audit log, budget limit, and rollback path for every external channel.

## 10. Known production-readiness follow-ups

- Move image bytes to private object storage and define lifecycle/retention policy.
- Add per-user and per-project generation budgets, provider cost estimates, and spend alerts. An
  unattended run has its own image ceiling and failure rule (§5.6), but no money figure.
- A stuck-lane sweep for unattended runs: if the worker dies mid-step and the retry also fails, the
  item stays in progress and the run never closes; today that is read off the run page and the run
  is stopped by hand.
- Add stale-price detection and scheduled research refresh that creates a new version.
- Add malware/content scanning and image-dimension/EXIF validation at upload.
- Add download/export renditions only after approved storage and retention controls exist.
- Add a side-by-side visual-difference reviewer for source versus generated images.
- Validate OpenAI model and image API behaviour in staging whenever model configuration changes.
- Re-test the capability matrix in §7 when OpenAI ships new image models; `input_fidelity` and
  arbitrary sizing may converge on one model, at which point the default should be revisited.
