# OPS-01 — Service exceptions and draft customer updates (human review)

## Identification and business case

- **Task ID / wave / priority:** OPS-01 / waves 4–6 / P1. Increments: OPS-01a worklist, next action, draft update, task assignment (this record); OPS-01b resolution recording and time-to-resolution measurement; OPS-02 staff efficiency measures.
- **Business problem and customer/management value:** Orders that are delayed, aged, supplier-failed, payment-blocked or flagged sit in several places with no accountable next action and no factual customer update ready for review. OPS-01a lists them in one worklist with the action and a draft that quotes only the record.
- **Success metric and baseline (source/date/confidence):** (1) One worklist per store with the next action per order; baseline none. (2) Draft updates that quote only the record and promise no delivery date; baseline none. (3) OPS-01b: baseline time to resolution and backlog over consistent periods; not yet measured.
- **Task status:** IN DEVELOPMENT. OPS-01a DEPLOYED (PR #310 merged `9ec792d`, live on Render web at about 06:05 UTC December 10, health ok): clinic/ops specialist in its own worktree; release review GO with fixes applied before merge; lead's production EXPLAIN 186 ms before and 218 ms after the abandoned-checkout exclusion; served-build 390 px check passed. Not PILOT VERIFIED: no operator has used the worklist.
- **Owner / implementation agent / reviewer:** Lead / lifesupply-clinic-ops / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** main `37d850f`; branch `claude/90d-ops-01-service-exceptions`.

## Scope and dependencies

- **Already-built modules/objects to reuse:** `operations/delay-rules.ts` thresholds, `tasks` service (`createTask` with validation and audit), exceptions, `order_shipments`, the scorecard query style.
- **Exact allowed paths to edit:** clinic/ops lane: `src/server/services/operations/**`, `src/app/(dashboard)/operations/**`.
- **Explicitly excluded files and systems:** any email, Mailchimp, Resend, OpenAI or BigCommerce write path; flags; schema; the sale rule.
- **Interfaces, source-of-truth and DTO contract:** One raw statement over the last 120 days of orders (active statuses or flagged exceptions; abandoned checkouts excluded unless flagged), LATERAL shipments and tasks, LIMIT 500 oldest first, store-scoped optionally; the delay rules applied in code. Row: order id and number, store, statuses, order date, last shipment, exception status and reason, days outstanding, delay kind, next action ("confirm shipment", "contact supplier", "review payment", "confirm delivery", "complete review", "resolve exception"), task link, repeat-contact indicator. No customer name, email or address anywhere. Draft: six fixed templates keyed by next action, quoting order number, placed day, status as of `updatedAt`, shipments with carrier and tracking, payment state; forbidden patterns (delivery promises, estimates, apologies admitting fault) and any date not in the facts are violations. The only write is "Assign action": `tasks.create`, re-read of the live order, refusal when no action is needed, dedupe on an active task, `createTask`, audit `operations.service_exception.action_assigned`.
- **Dependencies and owner decisions:** none for OPS-01a. Owner items surfaced: whether Incomplete checkouts should ever be listed; the awaiting-payment review threshold (3 days today) and whether payment review belongs to ops or finance; the apology ban in drafts; DAT-POL-5 for the dates.
- **Store(s) / country(ies) / data classes affected:** all stores; order, shipment, task and exception records; tracking numbers shown to staff only.
- **Expected release type:** class A (read-only worklist plus a permission-gated task creation through the existing service).
- **Feature flags, RBAC, audit and rollback posture:** No flag; page behind the operations view permission; the action behind `tasks.create` with two audit rows; rollback is a revert.

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given orders that are delayed, aged, supplier-failed, payment-blocked and flagged, then each is classified with its next action and ranked delayed → supplier → exception → payment → aged | `service-exceptions.test.ts` | PASS (CI on PR #310) |
| WP-02 | Given each next action, then the draft quotes only facts from the record with their timestamps and contains no delivery promise, estimate or date outside the facts | `draft-customer-update.test.ts` | PASS |
| WP-03 | Given a user without the operations permission, then the page refuses; without `tasks.create` the Assign button is absent and the action refuses | Lead's served-build run, December 10, 2026: refusal page for a permission-less user; action test with mocks | PASS |
| WP-04 | Given 390 px, then the worklist scrolls inside its card and the draft expander is readable | Lead's served-build run at 390×844 with delayed and awaiting-payment fixtures: `scrollWidth` 390, both rows classified | PASS (manual) |
| WP-05 | Given production, then the worklist statement is index-served within budget | Lead's read-only `EXPLAIN (ANALYZE, BUFFERS)`: 186 ms before and 218 ms after the abandoned-checkout exclusion (269 rows filtered before the 500-row limit), `orders_orderDate_idx` range scan, index-only lateral lookups on shipments, tasks and exceptions | PASS (recorded) |
| WP-06 | Given the service and page, then no send path exists and the only write is the audited task creation | `service-exceptions.no-send-canary.test.ts`; release reviewer's grep | PASS |
| WP-07 | Given an operator scenario, then they find an exception, assign the action, record the resolution and the time to resolution is measured | OPS-01b | NOT RUN |

## Execution and review

- Independent reviewer findings (December 10, 2026): GO; fixes before merge: abandoned checkouts excluded in the WHERE so they cannot crowd the row limit; disputed orders get the review wording rather than "nothing more is needed"; error text no longer echoes database messages; an action unit test. Recorded as owner items: the apology ban, the payment-review threshold, Incomplete listing.
- PR link / head SHA / merge SHA: PR #310, head `ff1473e`, squash-merged `9ec792d`.
- Next task: OPS-01b (resolution recording, baseline time to resolution) after an operator has used the worklist.

## Stage closure

Recorded in STATUS.md by the lead. The §5.11 pass (operator scenario, resolution, measurement) is OPS-01b's.
