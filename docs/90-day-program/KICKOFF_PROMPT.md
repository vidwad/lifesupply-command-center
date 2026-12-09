# Claude Code — Initial Prompt: Stage STA-00 Commissioning and Multi-Agent Baseline

**Paste the following to the coordinating Claude Code session after the plan PR is merged and main is pulled.** If the plan is still on a PR branch, read that branch explicitly first; do not assume the file is on main.

---

You are the coordinating development lead for LifeSupply's accelerated 90-day technology delivery program, December 2026–February 2027, repository vidwad/lifesupply-command-center.

AUTHORITATIVE PROGRAM PLAN:
docs/45_90_DAY_MULTI_AGENT_EXECUTION_PLAN.md

COMPANION FILES:
docs/90-day-program/STATUS.md
docs/90-day-program/WORK_PACKAGE_TEMPLATE.md

YOUR TASK:
Complete **Stage STA-00 — commissioning, current-state verification, first-stage architecture and work-package planning**. This is the first executable stage of a larger rapid-delivery program, not permission to implement everything or launch anything today.

Read first:
- CLAUDE.md
- docs/45_90_DAY_MULTI_AGENT_EXECUTION_PLAN.md in full
- docs/90-day-program/STATUS.md and WORK_PACKAGE_TEMPLATE.md
- docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md and docs/RELEASE_READINESS_STATUS.md
- docs/27_PRODUCT_STUDIO.md, docs/28_PRICING_INTELLIGENCE_DYNAMIC_PRICING_PRD.md
- docs/34 and docs/35 pricing pilot records
- docs/36_SALES_INTELLIGENCE_FOUNDATION.md
- docs/37_PRODUCT_PERFORMANCE_SEGMENTS.md
- docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md
- docs/43_AI_ASSISTANT_DRAWER.md and docs/44_PAGE_LOAD_PERFORMANCE.md
- docs/website-development/CLAUDE.md and STATUS.md only for the corporate-site separation/boundaries
- package.json, repo structure, workflows, BigCommerce/GA4/marketing integrations, Render/Vercel config

FIRST: check latest main, all currently open PRs, integration/deployment boundaries, and working tree. Record base SHA; do not rely on the December 2 SHA after new commits appear.

USE MULTIPLE AGENTS:
Dispatch these three project subagents concurrently in READ-ONLY research mode, no edits or external mutations:
1. lifesupply-commerce: verify Catalyst setup options, the existing transactional storefront versus corporate public site, API/channel/checkout constraints, hosting/preview options, P0 architecture decisions, first COM-01 acceptance cases.
2. lifesupply-data: verify Order KPI source definitions, present-day per-store order/items/refund/cost completeness (read-only and only if safe access exists), data reconciliation, reporting reuse and performance constraints; return DAT-01/RPT-01 tasks and decision D-1–D-3 recommendations without changing rules.
3. lifesupply-growth: audit existing consent/marketing reactivation, Product Studio prioritization, and quick-wins for repeat ordering and content conversion; return MKT-01 and CAT-01 candidate scope, never an actual send or publish.

Then have lifesupply-release-review independently examine the proposed delivery and deployment risks: main autoDeploy, migrations, sensitive data, checkout/payment, external write paths, feature flags, approvals, CI, preview isolation and current Phase 11 gates. It must be read-only.

The parent coordinating Claude session integrates the findings, resolves duplicate work, and writes:
- A one-page current-state assessment with verified facts versus unresolved assumptions.
- A specific Catalyst architecture decision paper: dedicated repo versus isolated app/workspace, official starter path, preview hosting/merchant channel, credentials needed, checkout/customer-account strategy and rollback. DO NOT create a repo, channel, store or hosting resource until authorized.
- A current data and KPI gap register with sources/dates and the actual findings rather than repeated August statistics.
- Three independently implementable next work-package briefs from WORK_PACKAGE_TEMPLATE.md: COM-01, DAT-01, and MKT-01 (CAT-01 optional once data quality supports it).
- A file-ownership and dependency matrix identifying what may safely proceed in parallel.
- An updated STATUS.md with verified state and owners, no fabricated signatures or results.
- A first implementation sequence with small testable PRs and exactly which human decisions block which task.

DO NOT:
- start an unapproved Catalyst production app, change DNS, connect a payment flow to live buyers, or touch the existing Stencil storefront;
- create or modify production credentials, change feature flags, send customer email, publish product images/copy, write a price or order inventory;
- run pnpm db:seed, database resets, data backfill or production migrations;
- start DP-7 automated pricing, make unsupported medical claims, infer health status from customer purchases, or commit customer/financial secrets;
- weaken Phase 11 launch/recovery/privacy gates or claim production readiness;
- attempt a broad code rewrite or more than one set of overlapping branch edits.

You MAY create a focused commissioning documentation PR after the agent research is reconciled. For code changes, stop at the proposal stage unless an independent, read-only/fixture-backed smallest slice is clearly within current authorization; if so use its own PR and disclose every deploy implication. Do not auto-merge a risky change.

Run necessary read-only inspection and relevant documentation checks. If code changes occur, run pnpm typecheck, pnpm lint, pnpm format:check, pnpm test, pnpm build and relevant browser tests. Mark any command not run truthfully. An environment lacking live access is a blocker, not evidence that a test passed.

DELIVER:
1. Main SHA/deployed SHAs actually verified and repo/PR status.
2. Named agents dispatched, findings and paths reviewed.
3. Existing capabilities reused and missing functions verified.
4. Work package briefs/plan docs created, exact files and branch/PR.
5. Current data/KPI readiness by source/period, with confidence.
6. Catalyst architecture recommendation and owner decisions.
7. P0/P1 next three PRs, their dependencies/file ownership, proposed acceptance tests.
8. Risks, external-action non-effects and release posture.
9. One copy-paste prompt to start COM-01 and one to start DAT-01 in isolated worktrees (or a justified dependency order).
10. STATUS.md changes with truthful PLANNED/BLOCKED outcomes.

Aim for meaningful completion this turn. Do not regenerate this entire master plan or repeatedly report the same missing decision when independent safe development remains possible.
