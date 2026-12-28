# CLN-02 — Clinic supply lists and reorder drafts (working demonstration)

## Identification and business case

- **Task ID / wave / priority:** CLN-02 / waves 4–6 / P1. Increments: **CLN-02a** supply list → reorder or quote draft → staff review (this record); CLN-02b linking a placed storefront order, delivery acknowledgment and discrepancies (not built).
- **Business problem and customer/management value:** as in `CLN-01.md`: nothing in the Command Center knows what a clinic account reorders or holds a reviewed request for it. CLN-02a is the first working piece: a standing supply list per site, a draft made from it, and a two-person review.
- **Success metric and baseline:** one synthetic clinic account completes supply list → draft → review with 0 real purchases and 0 external writes; baseline none. Met locally on December 28, 2026 (see Evidence). Not measurable in production: no account exists there.
- **Task status:** CLN-02a IN REVIEW. CLN-GO NOT AUTHORIZED.
- **Owner / implementation agent / reviewer:** Lead (schema, permissions, approval type and module in one stage) / lifesupply-release-review; business acceptance by the clinic business owner.
- **Base SHA / branch:** main `015dcd6`; branch `claude/90d-cln-02-supply-list`.
- **Authority:** the product owner asked for the clinic supply portal to be built next on December 28, 2026. D-1 to D-7 of `CLN-01.md` §6 were not answered, so each stands at its written default. This record does not sign the CLN-01 journey; it is still a proposal that no clinic buyer has walked.

## What was built

| Piece | Where | What it does |
| --- | --- | --- |
| Tables | `prisma/schema.prisma`, migration `20261230120000_clinic_supply_lists` | `clinic_accounts`, `clinic_sites`, `clinic_account_members`, `supply_lists`, `supply_list_lines`, `reorder_drafts`, `reorder_draft_lines`; three enums. Seven new, empty tables; nothing existing is rewritten |
| Permissions | `src/lib/permissions.ts` | `clinic.access`, `clinic.view`, `clinic.manage_accounts`, `clinic.approve_drafts` |
| Row scoping | `src/server/services/clinic/access.ts` | Who sees and changes which account and site, as pure functions over a loaded actor |
| Supply lists | `src/server/services/clinic/supply-lists.ts` | Accounts the actor may see; a list per site; lines added from the account's own store catalogue by search |
| Drafts | `src/server/services/clinic/drafts.ts` | A reorder or quote draft from a list; quantity and an optional typed shelf count per line; one notes field; submit; cancel |
| Review | `src/server/services/clinic/draft-decision.ts`, `src/server/services/approvals/index.ts` | An `Approval` of type `clinic_reorder_draft`: approved, returned with a reason, or taken back by its submitter |
| Pages | `src/app/(dashboard)/clinic/**` | `/clinic`, an account, a supply list, a draft |
| Demonstration data | `scripts/clinic/seed-synthetic-clinic.ts` (`pnpm clinic:seed-synthetic`) | One synthetic account, two sites, two demonstration users, one list. Local database only; dry run by default |

### The journey as built

CLN-01 §2 steps 4 to 7. Steps 1 to 3 (approving an account, adding people and sites, verifying account prices) have no screen: an account exists only when the seed script makes one. Steps 8 to 10 (placing the order, acknowledging delivery, exceptions) are CLN-02b.

1. A buyer opens a supply list of their site and adds products by searching the account's own store catalogue. The pack wording is copied from the store's variant; nobody types it.
2. The buyer starts a reorder draft or a quote request from the list, sets a quantity per line and may type a shelf count. The count is recorded and changes nothing.
3. The clinic's account admin submits the draft. Prices are read again from the catalogue at that moment, every line is checked, and an approval is opened.
4. A member of staff who holds `clinic.approve_drafts`, and who is not the submitter, approves the draft or returns it with a reason. A returned draft can be changed and submitted again. The submitter may take a waiting draft back.
5. An approved draft is a reviewed request. The page says that no order has been placed. A person places any order on the storefront.

### Controls

1. **No route to a store.** No file in the module imports an integration, a model client, a mail service, a background function or a feature flag, and none reads or writes an order, a shipment or a customer row. A test reads every file and fails if that changes. A second test runs the whole journey and lists every table touched.
2. **Tenancy by rows.** `clinic.access` is the door. Inside, a member sees only their account, and a buyer only their assigned sites; a record of another account answers exactly as one that does not exist (the pages return "not found"). Staff see every account with `clinic.view` and may change one only with `clinic.manage_accounts`; such a change is marked `onBehalf` in the audit log.
3. **Two people.** The submitter of a draft cannot decide it, whatever permissions they hold. The check is in the approvals service, so it holds on the Approvals page as well as on the draft's page. Deciding needs `clinic.view` as well as `clinic.approve_drafts`. A decision made from the draft's page carries the submission the page showed: if the draft was taken back and submitted again since, the decision is refused and the reviewer is told to reload.
4. **The catalogue of the account's own store only.** A listing from another store, or a retired one, cannot be added. A draft line whose listing has since left the catalogue stops submission and is named.
5. **Prices are labelled.** Every line reads "List price, account price not verified" (D-3 default). The total is described as an estimate at list prices, not a quoted or agreed price.
6. **Typed text is labelled and kept out of the audit log.** A draft has one notes field, with "Delivery and ordering notes only. Do not enter patient information." beside it. Lines have none; the pack wording is copied. The two other places a person types words, a list's name and the reviewer's note, carry "Do not enter patient information." The audit log records the length of each, never the words.
7. **No field about the people a clinic looks after.** A test reads the module, the clinic models and the migration for a list of such words and fails on any of them, apart from the one sentence above.
8. **A submission and a change cannot interleave.** A submission claims the draft's row first and then reads, checks, prices and summarises its lines inside the same transaction; a line change takes the same row before it writes. Whichever comes second waits, and a change that waited is refused. The approval's summary and the audit row therefore describe the lines as submitted. A failed check undoes the claim.
9. **An approval and its draft are settled together or not at all.** Approving, returning and taking back each write the approval (only while pending) and the draft (only while it waits for that approval) in one transaction. A decision racing a withdrawal leaves one winner and tells the other it was refused.
10. **Approvals are not a way round the tenancy.** A clinic draft's approval names an account and a site, so the Approvals list, its counts, the approval page and its title, and the assistant's list of pending approvals show it only to staff with `clinic.view` and to the person who asked for it.
11. **Internal only.** `clinic` is in the list of route families the public website host refuses.
12. **Every change is audited:** list created, line added, changed, removed; draft created, line changed or removed, notes changed, submitted, cancelled, approved, returned, taken back.

### Differences from the CLN-01 contract

- **`clinic.access` is new.** CLN-01 §3 gave clinic-side people access by membership alone. The sidebar and the pages are gated by one permission key each, so the module needs a key that both clinic-side users and staff hold; membership still decides what a holder sees. It is the only key a demonstration clinic user holds.
- **Keys not yet created:** `clinic.manage_members`, `clinic.manage_price_terms`, `clinic.link_orders`. Nothing uses them yet.
- **No `ClinicPriceTerm` table.** D-3 is undecided, so no account price exists to store. `priceSource` on a draft line is ready for it.
- **`in_review` is not a status.** A submitted draft waits; nothing marks the moment a reviewer opens it.
- **The replenishment hint** ("last bought N days ago") is not shown.

## Production posture

- The migration adds seven empty tables. The pages are live but **nobody in production can open them**: permission rows are created by the seed or by a grant, neither of which runs in production on deploy, so no role there holds a `clinic.*` key and the sidebar shows no entry. No seeded role other than Super Admin is given one (a test holds that), and Super Admin gains them only where the seed is run.
- No account can be created in production: there is no screen for it, and the seed script refuses a production environment and any database host that is not local (D-7 default).
- Granting a `clinic.*` permission in production, or creating a real clinic account, is the owner's decision (CLN-GO, D-1, D-5, D-7).

## Test-first acceptance examples

| ID | Example (see `CLN-01.md`) | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Draft from a saved list, quantities, typed shelf count, price source shown | `clinic.test.ts` "makes a draft from the list…"; served-build walk | PASS |
| WP-02 | Unverified price label; a missing variant stops submission and is named | `clinic.test.ts` "names each line…", "refuses to submit a draft with a line that has left the catalogue…" | PASS |
| WP-03 | Account A cannot reach account B; approving needs the permission; the submitter cannot approve | `clinic.test.ts` "who sees and changes what", "staff review"; served-build walk with three users | PASS |
| WP-04 | 390 px: pages hold their width | served-build walk: home, account, list, draft, approved draft, overflow 0 | PASS |
| WP-05 | Linking a placed order with a customer-match check | CLN-02b | NOT BUILT |
| WP-06 | No store, mail or model client; 0 purchases | `clinic.test.ts` source guards and "the whole journey touches only…" | PASS |
| WP-07 | A short delivery raises an exception and a task | CLN-02b; needs OPS-01b to list it | NOT BUILT |
| WP-08 | No field or label about the people a clinic looks after; the notes label | `clinic.test.ts` "holds nothing about…", "has one free-text field…" | PASS |

## Evidence

- **Checks, December 28, 2026:** `pnpm typecheck`, `lint`, `format:check`, `test`, `build` all pass locally (the test count is on the pull request).
- **Served-build walk, local database, December 28, 2026:** the synthetic account was seeded (`pnpm clinic:seed-synthetic --apply`), then three people were signed in. Buyer at 390 px: home, account, list and draft at status 200 with no horizontal overflow; the People card and the second site were not shown; a draft was started, a quantity and a shelf count saved, a note saved; no submit button, and the page said the account admin submits. Clinic admin at 1440 px: made a list at the second site, searched the catalogue, submitted the buyer's draft, saw no review form and could take the submission back. The buyer opening the second site's list got 404. Staff: returned the draft with a reason, which the admin saw; after resubmission, approved it; the page then read "Approved" and "a reviewed request, not an order". The buyer saw no clinic draft on the Approvals page.

## Review record

Independent release review of the first commit, December 28, 2026: GO to merge on production-safety grounds (additive migration, existing Approvals behaviour unchanged, no route to a store), with defects in the two-person review to fix before any permission is granted. All were fixed before merge:

| Finding | Fix |
| --- | --- |
| The draft page approved whatever was current, not what the reviewer saw | The form carries the approval id it showed; a different current one is refused |
| Submission summarised lines read before the draft was claimed (witnessed 25 of 25 against Postgres) | Control 8 |
| Approve and withdraw could both succeed and leave the two rows disagreeing (25 of 25) | Control 9 |
| Eleven guards whose removal no test noticed, and source guards that were a list of forbidden words | A test per guard; an import allow-list for the module |
| A list's name and the reviewer's reason reached the audit log, unlabelled | Control 6 |
| Counts, the page title and the assistant listed other accounts' clinic approvals | Control 10 |
| `clinic.approve_drafts` alone could decide | Control 3 |
| The seed accepted any named remote host and could reset an existing user's password | It refuses hosted databases and any existing user who is not a demonstration user |
| Submitting for an inactive site; raw error text returned to the browser | Refused; only refusals written for the person are shown |

After the fixes, 25 concurrent submit-and-change pairs and 25 concurrent approve-and-withdraw pairs were run against a throwaway Postgres database: no summary disagreed with its lines, no empty draft was submitted, and no pair ended with the approval and the draft disagreeing or with both callers told they had succeeded. The fixes themselves were not re-reviewed.

Recorded, not fixed:

- **A variant the store stops returning is deleted by the product sync**, which detaches list and draft lines for good: they read "No longer in the catalogue" even if the variant returns. A person adds the product again. A match by SKU within the store is a possible later repair.
- **There is no switch for the module.** It is closed by permissions, and a signed-in person's permissions are refreshed only when their session is (up to 24 hours), so taking a staff grant away is not immediate. Membership rows are read on every request.
- **A buyer's counts on the first page cover the whole account**, not only their sites. They name no site.

## What could not be verified

- **No clinic buyer has used it.** The journey is the CLN-01 proposal; the role split, the admin-submits rule and the wording have not been tested with a clinic.
- **Nothing was run against production data.** The catalogue search (a name match over a store's listings) was not measured on the production database; it should be measured with `EXPLAIN (ANALYZE, BUFFERS)` before any real use (docs/44).
- **Clinic-side sign-in is a demonstration.** Under D-5's default the "clinic" users are ordinary Command Center users who hold only `clinic.access`. Other pages gated only by sign-in (Approvals, for approvals that are not clinic drafts) remain open to any signed-in user. That, a privacy review and a data-processing decision all come before any person outside LifeSupply is given an account.
- **The in-memory database used by the tests** evaluates the module's queries but is not Postgres. The served-build walk is the evidence against the real database, for one account.

## Owner decisions still open

D-1 to D-7 in `CLN-01.md` §6, unchanged. New from this stage:

| ID | Decision | Default until decided |
| --- | --- | --- |
| D-8 | Which staff roles hold `clinic.view`, `clinic.manage_accounts` and `clinic.approve_drafts` in production | None; the module is closed in production |
| D-9 | Whether staff with `clinic.manage_accounts` may submit a draft on a clinic's behalf | Yes, audited as on behalf, and never reviewed by the same person |

## Stage closure

CLN-02a is PARTIAL against the CLN-02 pass condition in docs/45 §5.10: the saved list, the draft and the internal review are demonstrated; the "status/confirmation mock" after an order (placed, acknowledged) is CLN-02b. Nothing here authorises a real clinic account, an external order or a delivery claim.
