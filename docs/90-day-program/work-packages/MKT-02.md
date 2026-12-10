# MKT-02 — Replenishment reminder drafts with human approval (no send)

## Identification and business case

- **Task ID / wave / priority:** MKT-02 / waves 3–4 / P1. Increments: MKT-02a offline draft preview (this record), MKT-02b approval-gated Mailchimp draft (needs MKT-CONSENT and GATE-08), MKT-03 any actual send (needs MKT-GO).
- **Business problem and customer/management value:** MKT-01 shows which customer-products are due for replenishment; nobody can see what a reminder would say, whether the customer could lawfully receive it, or how a result would be measured. MKT-02a drafts the reminder from purchase cadence alone, re-checks eligibility per entry, and proposes the control group, all offline.
- **Success metric and baseline (source/date/confidence):** (1) A draft per worklist entry with its facts and verdict, in three variants; baseline none. (2) Eligible drafts: 0 until a consent source exists (measured; MKT-CONSENT open). (3) After MKT-GO only: incremental sale orders and net sales against the held-out control over 30 days.
- **Task status:** IN DEVELOPMENT. MKT-02a DEPLOYED: PR #309 squash-merged `0e270cc` on December 10, 2026, live on Render web at 05:30 UTC, health ok (growth specialist in its own worktree; release review GO; lead-verified at 390 px with a due fixture). Nothing is stored, approved, sent, exported or synced.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-growth / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `37d850f`; branch `claude/90d-mkt-02-draft-preview`; depends on MKT-01 (PR #300).

## Scope and dependencies

- **Already-built modules/objects to reuse:** `marketing/cohorts` (worklist, `cohortEligibility`), `marketing-eligibility.ts` (casl-v1, unchanged), the existing campaign draft and approval shapes in `campaigns.ts` for MKT-02b.
- **Exact allowed paths to edit:** growth lane: `src/server/services/marketing/replenishment-drafts/**`, `src/app/(dashboard)/marketing/replenishment-drafts/**`, one link from the cohorts page.
- **Explicitly excluded files and systems:** `marketing-eligibility.ts`, the Mailchimp client, export and send paths, OpenAI, flags, schema.
- **Interfaces, source-of-truth and DTO contract:** Drafts from `ReplenishmentWorklistEntry`: product name and SKU, cadence ("about every N days"), due date (UTC calendar day), store, a plain reorder call to action; no customer name, email, price or reason-for-purchase language; forbidden-term canary over templates and rendered output (flags only, never blocks). Variants `due_soon` (> 3 days ahead), `due_now` (±3 days), `overdue` (> 3 days past), relative to the worklist's computed time. Eligibility per entry through `cohortEligibility` (unknown consent never eligible). Control group: a stable hash of the customer id, lowest 20 of 100 buckets held out, per customer.
- **Dependencies and owner decisions:** MKT-CONSENT (consent source) before any eligible count is non-zero; GATE-08 addendum (`transactional`); MKT-GO for any audience, copy approval, suppression check or send; DAT-POL-5 for the dates.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca first; internal customer ids and product names only.
- **Expected release type:** MKT-02a read-only preview, class A. MKT-02b a Campaign/Approval row, class A. MKT-03 a live external action.
- **Feature flags, RBAC, audit and rollback posture:** No flag; `MARKETING_VIEW`; the customer id links to the customer page only for users holding `customers.view`; nothing audited because nothing is written; rollback is a revert.

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given a worklist entry due in 10 days, then the draft is the due-soon variant with the product, cadence and due date as facts | `templates.test.ts` | PASS (CI on PR #309) |
| WP-02 | Given every template and a fixture of neutral products, then no forbidden health term appears; a product name carrying one is flagged for review, not hidden | `templates.test.ts`, `preview.test.ts` | PASS |
| WP-03 | Given a user without `marketing.view`, then the page refuses; given unknown consent, every entry reads "would be excluded: no consent evidence" | Lead's served-build run, December 10, 2026: refusal page for a permission-less user; 0 eligible shown | PASS (manual + unit) |
| WP-04 | Given 390 px, then the banner, variant groups and drafts are readable without horizontal overflow | Lead's served-build run at 390×844 with a due fixture: `scrollWidth` 390, one draft due soon, control split shown | PASS (manual) |
| WP-05 | Given 1,000 customer ids of two shapes, then the control hash holds out 18–22% deterministically | `control-group.test.ts` | PASS |
| WP-06 | Given the service and the page, then no mailchimp, fetch, send, export, form, button, server action or integrations import exists | `no-send-canary.test.ts`; release reviewer's grep | PASS |

## Execution and review

- Independent reviewer findings (December 10, 2026): GO; lane scope and byte-identical eligibility, export and send paths verified; customer link gated by `customers.view` (applied before merge); GATE-08 hazard carried; docs/45 DP-7 reference ambiguity noted (the program uses DP-7 for no health inference, as KICKOFF_PROMPT.md and MKT-01 do).
- PR link / head SHA / merge SHA: PR #309, head `b9a8b81`, squash-merged `0e270cc`.
- KPI impact: not yet measurable; 0 eligible until MKT-CONSENT.
- Next task: MKT-02b only after MKT-CONSENT and GATE-08; MKT-03 only after MKT-GO.

## Stage closure

Recorded in STATUS.md by the lead. A draft on screen is not a campaign; MKT-GO decides any audience, content and send.
