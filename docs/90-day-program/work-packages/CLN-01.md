# CLN-01 — Clinic reorder journey, permission contract and data contract (document only)

## Identification and business case

- **Task ID / wave / priority:** CLN-01 / waves 4–6 / P1. CLN-01 is this brief: a journey and a permission/data contract for the owner to sign. CLN-02 is the working demonstration on synthetic data. Neither places an order.
- **Business problem and customer/management value:** LifeSupply.ca is the B2B/institutional/clinic-facing storefront (CLAUDE.md §3), but nothing in the Command Center knows which accounts are clinics, what they reorder, at what interval, at what agreed price, or whether a delivery arrived. `customerType` is `unknown` for all 74,597 customers (STA-00 §4); the only B2B signal in code is the CSV export's inference from a company name or BigCommerce customer group 4 or 8 (`src/server/integrations/bigcommerce/customer-stream.ts`). The repeat-purchase signal exists: 310 company customers had at least one repeat purchase pair of the same product (growth specialist, production read, December 9, 2026, MKT-01). A clinic with a kept supply list and a reviewed reorder draft has a reason to reorder from LifeSupply. The prototype is procurement and delivery administration only; it never holds patient or clinical records.
- **Success metric and baseline (source/date/confidence):** (1) CLN-01: the journey, permission table and data contract below signed by the owner, with the seven decisions in §7 answered; baseline none. (2) CLN-02: one synthetic clinic account completes supply list → draft → review → status mock → acknowledgment with 0 real purchases and 0 external writes; baseline none. (3) Later, if CLN-GO is authorised: reorder cycle time (draft submitted → delivery acknowledged) and exception count per cycle for the pilot account; not measurable before a pilot.
- **Task status:** PLANNED (this document). CLN-GO NOT AUTHORIZED (STATUS.md §4). CLN-02a was built on the defaults in §6 on December 28, 2026 at the owner's instruction; `CLN-02.md` records what was built, where it differs from this contract, and which examples below pass.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-clinic-ops / lifesupply-release-review; business acceptance by the clinic business owner.
- **Base SHA / branch / upstream PRs:** main `8d020c7`; branch `claude/90d-cln-01-journey`; depends on nothing merged; OPS-01a (PR #310) is the exception worklist the journey routes to.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `Customer` (`customerType` clinic/b2b/institutional, `companyName`, `shippingAddress`, `storeId`); `Product` / `ProductVariant` (`sku`, `optionSummary`, `price`); `Order`, `OrderItem`, `OrderShipment` from the BigCommerce sync; `Task` (`createTask`, validated and audited); `Approval` (`approvalType` → approve permission in `src/server/services/approvals/index.ts`); `Exception`; `AuditLog` via `writeAudit`; `requirePermission`; the OPS-01a worklist (`src/server/services/operations/service-exceptions.ts`); the replenishment cadence (`src/server/services/customers/replenishment.ts`) for a "due about now" hint on a supply list line, cadence only, never a product's meaning.
- **Exact allowed paths to edit:** CLN-01: this file only. CLN-02 (when assigned): a new clinic module location agreed with the lead (proposed `src/server/services/clinic/**`, `src/app/(dashboard)/clinic/**`), tests, and this brief. New permission keys, the approval-type mapping and any schema change are lead-only integration stages.
- **Explicitly excluded files and systems:** every BigCommerce write path, the orders service, `sale-rule.ts`, feature flags, `prisma/schema.prisma` and migrations (proposed below, lead-owned), the public site, Mailchimp, OpenAI. No smart-cabinet device, counting hardware or firmware; no Pookt component, design or code without written authorization.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca only. Account, site address, buyer name and work email, product, quantity, price, order and shipment facts. No patient or clinical data of any kind.
- **Expected release type:** CLN-02 is preview/draft with synthetic data (docs/45 §7.1 level 1). Any real clinic account, external order or delivery claim is a controlled pilot behind CLN-GO.
- **Feature flags, RBAC, audit and rollback posture:** CLN-02 behind new `clinic.*` permissions (§3), no flag needed because nothing leaves the Command Center; every state change writes an `AuditLog` row; rollback is a revert plus, if a migration shipped, a lead-run down migration of empty tables.

### 1. Roles and tenancy

The Command Center authenticates internal staff only (`User`, Auth.js); it has no customer login. The journey therefore has two kinds of actor, and where the clinic-side actors sign in is owner decision D-5.

| Role | Who | Tenant scope |
| --- | --- | --- |
| Clinic buyer | A person at the clinic who keeps the supply list and raises drafts | One clinic account, the sites they are assigned to |
| Clinic admin | The clinic's account owner: approves buyers and sites, may submit drafts | One clinic account, all its sites |
| Internal staff | LifeSupply operations or account management | All clinic accounts of the store they work; cross-store access is a separate grant |

Clinic scope is procurement and delivery administration. Nothing in these roles reads, writes or implies patient records.

### 2. The journey (proposal, to be confirmed with one real clinic buyer)

| # | Step | Actor | Record touched | Note |
| --- | --- | --- | --- | --- |
| 1 | Approve the clinic account: confirm the customer is a clinic, set `customerType = clinic`, record the account terms reference | Internal staff | `Customer`, new `ClinicAccount` | The sync never sets the type; this is an audited staff decision |
| 2 | Add buyers and sites (ship-to addresses with a site name) | Clinic admin, or staff on the admin's instruction | new `ClinicAccountMember`, new `ClinicSite` | `Customer.shippingAddress` holds one address; a clinic has several |
| 3 | Verify the product list and price list for the account | Internal staff | `Product`, `ProductVariant`, new `ClinicPriceTerm` | `ProductVariant.price` is the storefront list price; BigCommerce customer-group pricing and price lists are not synced and cannot be read until a store admin grants access (STA-00 §6). Until D-3 is decided, a line shows "list price, account price not verified" |
| 4 | Build the standing supply list: product, variant, pack description as the store names it, default quantity | Clinic buyer | new `SupplyList`, `SupplyListLine` | Pack size is not a field anywhere; staff copy it from the variant's option summary, never guess it |
| 5 | Create a reorder (or quote) draft from the list: quantity per line; optionally a manually entered cabinet count per line | Clinic buyer | new `ReorderDraft`, `ReorderDraftLine` | The count is a number the buyer typed after looking at a shelf; no device, no automatic count, no "smart cabinet" wording |
| 6 | Submit the draft | Clinic buyer or admin (D-6 decides whether buyers may submit alone) | `ReorderDraft.status = submitted`, `Approval` (`clinic_reorder_draft`) | The replenishment cadence may show "last bought N days ago" as a hint; it never changes a quantity |
| 7 | Review and approve or return the draft; check price terms, units, site, credit hold flag | Internal staff with `clinic.approve_drafts` | `Approval`, `ReorderDraft.status = approved / returned` | Two-person rule: the submitter cannot approve |
| 8 | Place the order on the storefront | A person: staff on behalf of the account, or the buyer, per D-4 | BigCommerce; later `Order` by sync | The prototype never calls BigCommerce. Staff then link the synced `Order` to the draft; the link is refused unless the order's `customerId` is the account's customer. Order sync is manual today (STA-00 §3) |
| 9 | Delivery acknowledgment: received at site, date, discrepancy from an enumerated list | Clinic buyer or admin | new `DeliveryAcknowledgment`; `OrderShipment` shown read-only | Shipments come from the sync; the acknowledgment is the clinic's statement, not a carrier event |
| 10 | Exceptions: short delivery, wrong item, price mismatch, supplier block, late | Whoever sees it; staff own the next action | `Exception`, `Task`; `Order.exceptionStatus` through the existing orders exception path | Once an `Order` exists, flagging it puts it on the OPS-01 worklist with no new code. A draft-stage exception (no order yet) is an `Exception` + `Task` and needs OPS-01b to list it |

### 3. Permission contract

Existing keys where they fit; new keys named. Clinic-side permissions mean nothing without row scoping by `ClinicAccountMember`, which the service enforces on every read and write; the global permission tables have no tenancy today.

| Capability | Clinic buyer | Clinic admin | Internal staff | Key |
| --- | --- | --- | --- | --- |
| See own account, sites, members | yes (own sites) | yes | yes, all accounts in store | new `clinic.view` (staff); membership row (clinic side) |
| Approve account, set `customerType`, record terms | no | no | yes | new `clinic.manage_accounts` + existing `customers.update` |
| Add or remove buyers and sites | no | yes | yes | new `clinic.manage_members` (clinic admin via membership role) |
| See product list and verified account prices | yes | yes | yes | existing `products.view` (staff); membership (clinic side) |
| Verify a price term | no | no | yes | new `clinic.manage_price_terms` |
| Edit supply list | yes | yes | yes, audited as on-behalf | membership; staff `clinic.manage_accounts` |
| Create draft, enter cabinet count | yes | yes | yes, on-behalf | membership |
| Submit draft | D-6 | yes | yes, on-behalf | membership |
| Review and approve or return a draft | no | no | yes, not the submitter | new `clinic.approve_drafts` mapped in `approvals/index.ts` |
| Link the placed storefront order | no | no | yes | new `clinic.link_orders` + existing `orders.view` |
| Record delivery acknowledgment | yes (own site) | yes | yes, on-behalf, audited | membership |
| Raise an exception; assign the action | yes (raise only) | yes (raise only) | yes | existing `orders.manage_exceptions`, `tasks.create` |
| Read the account's audit trail | no | own account | yes | existing `admin.view_audit_logs` (staff); scoped view later |
| Any write to BigCommerce | no | no | no | none exists in the module |

### 4. Data contract

| Fact | Existing table | Gap | Record a prototype needs |
| --- | --- | --- | --- |
| Clinic account | `Customer` (`customerType`, `companyName`, `storeId`) | type never set; no terms, no approval record | `ClinicAccount { customerId, storeId, status, termsReference, approvedById, approvedAt, isSynthetic }` |
| Buyer / admin | `User` (internal only) | no clinic-side identity | `ClinicAccountMember { clinicAccountId, userId, role: buyer \| admin, siteIds[], addedById }` |
| Site (ship-to) | `Customer.shippingAddress` (one JSON) | one address, no name, no history | `ClinicSite { clinicAccountId, name, address JSON, active }` |
| Product and unit | `Product`, `ProductVariant.sku/optionSummary` | no pack quantity field | `SupplyListLine.packDescription` copied by staff from the variant |
| Account price | `ProductVariant.price` (list) | group pricing and price lists not synced; no read access yet | `ClinicPriceTerm { clinicAccountId, variantId, unitPrice, currency, source, verifiedById, verifiedAt, validTo }`; blank until D-3 |
| Supply list | none | — | `SupplyList { clinicAccountId, siteId, name, createdById }`, `SupplyListLine { productId, variantId, packDescription, defaultQty }` |
| Reorder draft | none; `Approval` exists | — | `ReorderDraft { supplyListId, siteId, kind: order \| quote, status, submittedById, approvalId, placedOrderId?, returnReason? }`; `ReorderDraftLine { variantId, requestedQty, cabinetCountEntered?, unitPriceAtDraft, priceSource: term \| list_unverified }` |
| Draft status | — | — | `draft → submitted → in_review → approved \| returned → placed → acknowledged`, plus `cancelled`; transitions only through the service, each audited |
| Approval | `Approval.approvalType` string | no `clinic_reorder_draft` mapping | one line in `APPROVE_PERMISSION_BY_TYPE` (lead-reviewed) |
| Placed order | `Order`, `OrderItem` by sync | manual sync; no link to a draft | `ReorderDraft.placedOrderId`, set by staff after a customer-match check |
| Delivery | `OrderShipment` (synced) | no receipt by the clinic | `DeliveryAcknowledgment { reorderDraftId, siteId, memberId, acknowledgedAt, discrepancy: none \| short \| wrong_item \| damaged \| other }` |
| Exception | `Exception`, `Task`, `Order.exceptionStatus` | draft-stage exceptions not on the worklist | `Exception.entityType = 'clinic_reorder_draft'`; OPS-01b extension |
| Audit | `AuditLog` | — | actions `clinic.account.approved`, `clinic.draft.submitted`, `clinic.draft.approved`, `clinic.order.linked`, `clinic.delivery.acknowledged`, each with before/after |

**Synthetic in the prototype:** one `ClinicAccount` with `isSynthetic = true` on a synthetic `Customer`, two sites, two members, a supply list of real catalogue products from the synced `Product` table (names and SKUs are public storefront data), list prices marked unverified, and no linked `Order` unless the owner supplies a historical order of a demonstration account. Drafts never create `Order` rows, so no sales figure can be touched. Prefer a local or staging database; writing synthetic rows to production repeats the GATE-09 seed-data problem (STA-00 §4) and needs the owner's decision (D-7).

**Never present:** patient names or identifiers, procedures, diagnoses, prescriptions, lot-to-patient traceability, appointment data, any field or free text that infers a condition or treatment from the products bought (docs/45 DP-7 and §2.1). Line-level free text is excluded from CLN-02; discrepancy reasons are enumerated; the one notes field on a draft carries a label stating that patient information must not be entered, and the reviewer checks it before approval.

## Test-first acceptance examples

For CLN-02's demonstration; CLN-01 itself has no runtime test.

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a synthetic account with a saved supply list, a buyer creates a draft, sets quantities and types a cabinet count on one line; the draft shows each line's price source and the cabinet count as entered | unit test on the service; served-build walkthrough | NOT RUN |
| WP-02 | Given a line whose variant has no verified price term, the line is marked "list price, account price not verified"; given a line whose variant is missing, submit is refused with the line named | unit test | NOT RUN |
| WP-03 | Given a member of account A, reading or writing account B's list or draft is refused; a user without `clinic.approve_drafts` cannot approve; the submitter cannot approve their own draft | unit test + served-build check with two demo users | NOT RUN |
| WP-04 | Given 390 px, the supply list, draft and review pages scroll inside their cards; `scrollWidth` 390 | served-build run | NOT RUN |
| WP-05 | Given an approved draft, staff link an `Order` whose `customerId` differs from the account's customer: refused; with the matching customer: status `placed`, audit row written | unit test | NOT RUN |
| WP-06 | Given the module, no import of any BigCommerce client, orders write path, Mailchimp or OpenAI exists; 0 real purchases, 0 shipment changes | canary test like `service-exceptions.no-send-canary.test.ts`; reviewer grep | NOT RUN |
| WP-07 | Given a delivery acknowledged as `short`, an `Exception` and a `Task` are created and, once OPS-01b lists draft-stage exceptions, the row appears on the worklist | unit test; OPS-01b dependency recorded | NOT RUN |
| WP-08 | Given the schema and UI, no column, field or label refers to patients, conditions or clinical data; the notes field carries the exclusion label | canary test over the module's strings and Prisma models; reviewer read | NOT RUN |

## Execution and review

- Branch/file owner: clinic/ops lane; this file only for CLN-01.
- Unit/integration/Playwright tests: none (document). `pnpm format:check` run on this file.
- Independent reviewer findings: pending.
- Production/release change classification: none; no code.
- PR link / head SHA / merge SHA: recorded by the lead on merge.
- KPI impact: not measurable.

### 6. Owner decisions needed before CLN-02

| ID | Decision | Default until decided |
| --- | --- | --- |
| D-1 (CLN-GO) | Is any real clinic account, buyer or delivery ever in scope, and who is the clinic business owner who accepts? | Synthetic demonstration only |
| D-2 | Which real clinic account, if any, is interviewed to confirm the journey, and who arranges it | No interview; journey stays a proposal |
| D-3 | B2B price-list source: BigCommerce price-list read access, manual verified terms entered by staff, or list price only with the unverified label | List price, labelled unverified |
| D-4 | Quotes, orders, or both: does the draft end as a quote the clinic accepts, or as an order a person places on the storefront | Both kinds modelled; neither placed by the prototype |
| D-5 | Data-processing boundary: may clinic buyers' names and work emails be held in the Command Center, and do clinic-side actors ever sign in here or only on the storefront | Staff-only demonstration users; no external login |
| D-6 | May a buyer submit a draft alone, or must the clinic admin submit | Admin submits |
| D-7 | Where the synthetic account lives: local or staging database, or tagged rows in production | Local or staging |

### 7. What could not be verified

- No clinic buyer was interviewed. Steps 2–10 and the role split are a proposal from the storefront's role, the existing tables and the OPS-01 pattern; one real clinic buyer should walk the journey and correct it before CLN-02 is built.
- How LifeSupply prices B2B accounts today (customer groups, price lists, manual quotes, net terms) is not visible from the repository or the public storefront.
- Whether clinics order by purchase order, card or account terms, and who at a clinic is allowed to commit spend.
- Whether any current customer is a clinic: the type is `unknown` for every row.

## Stage closure

The lead records CLN-01 in STATUS.md when the owner has signed the journey and answered D-1 to D-7, or recorded them as open. A signed document is PLANNED for CLN-02, not an authorization for any clinic order, delivery claim or external access.
