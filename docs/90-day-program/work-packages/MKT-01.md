# MKT-01 — Eligible lifecycle cohorts (read-only, no send)

## Identification and business case

- **Task ID / wave / priority:** MKT-01 / waves 2–3 / P1
- **Business problem and customer/management value:** Repeat purchasing is the cheapest growth available. LifeSupply.ca has 623 individual and 310 company customers with at least one repeat purchase pair of the same product, a median gap of 112 days, and 148 pairs due within 30 days of today (growth specialist, production read, December 9, 2026). Nobody can act on this because there is no cohort view, consent is unknown for every one of 74,597 customers, and half of recent sales are unlinked from a customer record. MKT-01 defines and shows the cohorts; MKT-02 drafts; MKT-03 (not authorised) would send.
- **Success metric and baseline (source/date/confidence):** (1) A replenishment-due worklist and three lifecycle cohorts (active repeat, lapsing, lapsed) computed from the Order table through the sale rule, refreshed on sync; baseline none. (2) Consent coverage shown as a figure on the page: baseline 0% known (measured). (3) Cohort sizes after DAT-01a's customers re-sync compared with before: the 5,701 customers with purchases in 24 months (growth specialist) versus the lead's 7,271 order-based count including unsynced accounts is the gap DAT-01a closes.
- **Task status:** PLANNED. Cohort definitions can be built on fixtures now; production figures become reliable after DAT-01a and the customers re-sync.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-growth / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `f799812`; branch `claude/90d-mkt-01-<slug>`; depends on DAT-01a PR.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `src/server/services/marketing/marketing-eligibility.ts` (casl-v1 eligibility rule); `src/server/services/customers/lifetime-metrics.ts` and `summarizeCustomers`; `src/server/services/orders/sale-rule.ts`; the Marketing dashboard and reactivation scoring; `ttl-cache.ts`; the Customers list filters and totals (PR #286).
- **Exact allowed paths to edit:** new `src/server/services/customers/replenishment.ts` (+ test); new `src/server/services/marketing/cohorts/**` (+ tests); new `src/app/(dashboard)/marketing/cohorts/**`; `src/app/(dashboard)/marketing/page.tsx` (one link only); this brief; `docs/45` §MKT if definitions change.
- **Explicitly excluded files and systems:** Mailchimp client and any send path; `marketing-eligibility.ts` itself (changes need lead review); feature flags; `prisma/schema.prisma`; customer export routes; the AI assistant's tool registry (AI-01 owns it).
- **Interfaces, source-of-truth and DTO contract:** Orders and customers from the Command Center's synced copies of BigCommerce; consent from the Command Center's consent fields, which are unknown today. `ReplenishmentCandidate { customerId, productId, lastPurchaseAt, medianGapDays, dueAt, confidence }` and `LifecycleCohort { key, definition, size, consentKnownRate, eligibleCount }`, server-only. Eligibility is always computed through `marketing-eligibility.ts`; an unknown consent is **not eligible**. No health inference from purchased products (docs/45 DP-7): the cohort logic uses purchase cadence only and never names a condition.
- **Dependencies and owner decisions:** DAT-01a (customer identity); MKT-GO not needed for the read-only view; MKT-GO is required for any message, list export to Mailchimp or send. A consent source (Mailchimp audience status or a store consent field) is an owner decision before any eligible count can be non-zero.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca first; Wellmart has no repeat-purchase data yet. Customer and order records on screen for authorised marketing users only; no export.
- **Expected release type:** Read-only, internal (class A).
- **Feature flags, RBAC, audit and rollback posture:** Behind the existing `MARKETING_*` view permission; no new flags; viewing is not audited beyond the existing page access; rollback is a revert.

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a customer with three purchases of the same product 100, 110 and 120 days apart, then the candidate's median gap is 110 days and `dueAt` is the last purchase plus 110 days | `replenishment.test.ts` | NOT RUN |
| WP-02 | Given a cancelled or refunded order in the sequence, then it is ignored by the sale rule and does not create a pair | `replenishment.test.ts` | NOT RUN |
| WP-03 | Given a user without marketing permission, then the cohorts page refuses; given consent unknown, then `eligibleCount` is 0 and the page says so | page test / Playwright | NOT RUN |
| WP-04 | Given 390 px, then the worklist is readable and the consent banner is visible without scrolling horizontally | Playwright | NOT RUN |
| WP-05 | Given the production figures before and after the customers re-sync, then cohort sizes are recorded with dates and the difference is explained by newly linked accounts | STATUS.md evidence | NOT RUN |
| WP-06 | Given the page, then there is no button, link or API that sends, exports or syncs the list to Mailchimp; a reviewer confirms by grep and by browsing | reviewer evidence | NOT RUN |

## Execution and review

- Branch/file owner: growth lane per OWNERSHIP_MATRIX.md.
- Unit/integration/Playwright tests: see table.
- pnpm typecheck / lint / format:check / test / build: recorded per PR.
- Screenshot/log evidence (sanitize): cohort sizes only; no names or emails in any capture.
- Independent reviewer findings: lifesupply-release-review.
- Production/release change classification: class A.
- PR link / head SHA / merge SHA: TBD.
- Deployed host/SHA and exact authorization if applicable: Render auto-deploy from main.
- KPI impact (observed / not yet measurable): not yet measurable.
- Open defects and blockers: consent source; DAT-01a.
- Next task: MKT-02 draft templates with human approval; no send without MKT-GO.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A cohort on screen is not an audience; MKT-GO decides any audience, content and send.
