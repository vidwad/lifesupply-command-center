# 90-Day Program — Work Package and PR Template

Create a new per-task brief under docs/90-day-program/work-packages/ or in the task PR. Do not invent an implementation claim.

## Identification and business case

- **Task ID / wave / priority:**
- **Business problem and customer/management value:**
- **Success metric and baseline (source/date/confidence):**
- **Task status:** PLANNED / IN DEVELOPMENT / IMPLEMENTED / DEPLOYED / PILOT VERIFIED / OPERATIONAL / MEASURED / BLOCKED
- **Owner / implementation agent / reviewer:**
- **Base SHA / branch / upstream PRs:**

## Scope and dependencies

- **Already-built modules/objects to reuse:**
- **Exact allowed paths to edit:**
- **Explicitly excluded files and systems:**
- **Interfaces, source-of-truth and DTO contract:**
- **Dependencies and owner decisions:**
- **Store(s) / country(ies) / data classes affected:**
- **Expected release type:** Preview / read-only / internal pilot / live external action (approval required)
- **Feature flags, RBAC, audit and rollback posture:**

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Key normal behavior | TBD | NOT RUN |
| WP-02 | Invalid/absent source or ambiguous mapping | TBD | NOT RUN |
| WP-03 | Permission / feature OFF refusal | TBD | NOT RUN |
| WP-04 | Mobile/accessibility/checkout as relevant | TBD | NOT RUN |
| WP-05 | Source reconciliation and confidence | TBD | NOT RUN |
| WP-06 | Production exposure, monitor and rollback | TBD | NOT RUN |

## Execution and review

- Branch/file owner:
- Unit/integration/Playwright tests:
- pnpm typecheck:
- pnpm lint:
- pnpm format:check:
- pnpm test:
- pnpm build:
- Screenshot/log evidence (sanitize):
- Independent reviewer findings:
- Production/release change classification:
- PR link / head SHA / merge SHA:
- Deployed host/SHA and exact authorization if applicable:
- KPI impact (observed / not yet measurable):
- Open defects and blockers:
- Next task:

## Stage closure

The coordinating lead records this task in STATUS.md when the evidence exists. A green build is IMPLEMENTED at most; it is never an automatic approval to send, publish, reprice, order, change domain or declare the program operational.
