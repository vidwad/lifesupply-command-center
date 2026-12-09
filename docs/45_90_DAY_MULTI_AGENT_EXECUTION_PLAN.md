# 45 — LifeSupply 90-Day Multi-Agent Development and Deployment Execution Plan

**Repository:** vidwad/lifesupply-command-center  
**Prepared:** 2026-12-08  
**Planning window:** December 2026–February 2027, approximately 13 delivery weeks (closeout may extend into early March when counted from December 8)  
**Status:** Proposed execution authority for development; NOT an authorization for production changes, external sends, price changes, purchasing, DNS cutover, or launch-gate acceptance  
**Business sponsor / Product Owner:** LifeSupply management  
**Execution model:** One coordinating Claude Code lead with specialized subagents; independently owned implementation worktrees/PRs when justified  
**Companion documents:** docs/90-day-program/STATUS.md, KICKOFF_PROMPT.md, WORK_PACKAGE_TEMPLATE.md, and .claude/agents/lifesupply-*.md

> **Program mandate.** Execute the stakeholder-facing *LifeSupply 90-Day Technology Development and Deployment Roadmap* (December 2026–February 2027) through small, testable and commercially useful releases. Reuse the Command Center, BigCommerce connections, Sales Intelligence, Product Studio, marketing eligibility, and operational services. Advance the BigCommerce Catalyst purchase experience in a separate, protected storefront development surface. Distinguish CODED, VERIFIED, DEPLOYED, ACTIVATED, and MEASURED at all times.

---

## 0. Authority, source material, and precedence

### 0.1 Why this plan exists

The stakeholder roadmap specifies nine delivery workstreams and six rapid-deployment waves: (A) Catalyst storefront, (B) commercial intelligence/reporting, (C) customer retention/replenishment, (D) Product Studio/catalogue conversion, (E) pricing/supplier cost/inventory, (F) clinic accounts, (G) service operations, (H) product conversion/attribution, and (I) AI decision support. This document turns that scope into individually executable Claude Code work packages with agent ownership, dependencies, acceptance evidence, review points, risk controls and handoff prompts. **It extends the earlier 60-day proposal; it does not reinstate the earlier services fee or convert the stakeholder roadmap into a commercial contract.**

### 0.2 Required source hierarchy

1. Human product-owner instructions for the specific stage, where consistent with security and operational safeguards.
2. Existing repository CLAUDE.md, docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md and docs/RELEASE_READINESS_STATUS.md for standing release/security controls. Their stale historical baseline SHA is NOT the current SHA.
3. Existing domain specifications: docs/27_PRODUCT_STUDIO.md; docs/28_PRICING_INTELLIGENCE_DYNAMIC_PRICING_PRD.md; docs/34 and docs/35 for the controlled production pilot; docs/36_SALES_INTELLIGENCE_FOUNDATION.md; docs/37_PRODUCT_PERFORMANCE_SEGMENTS.md; docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md; docs/43_AI_ASSISTANT_DRAWER.md; docs/44_PAGE_LOAD_PERFORMANCE.md; and current public-web ownership documents when applicable.
4. The December 2026 stakeholder-facing 90-day roadmap, summarized and mapped in this document. Its source DOCX was provided outside GitHub; do not imply the source DOCX is a repository file.
5. Current official BigCommerce Catalyst/Storefront API and Claude Code documentation, checked at implementation time rather than relying on frozen version assumptions.

Where sources conflict, report the precise conflict, designate the decision owner, and preserve the more restrictive external-action control until resolved. This document **does not supersede Phase 11 launch gates** and does not itself approve new high-risk feature flags.

### 0.3 Confirmed starting snapshot, not a guarantee of runtime readiness

| Item | Verified repository evidence as of 2026-12-08 | Next verification |
| --- | --- | --- |
| Main source baseline | f799812e986fa4121c4fa790a7159ef1b6b2d47a, merged PR #289, latest observed commit 2026-12-02 | Re-fetch at kickoff; do not hardcode the SHA for future work |
| Core stack | Next.js 16, React 19, TypeScript, Prisma/PostgreSQL, Auth.js, Inngest, Tailwind, OpenAI, Playwright, Render internal, Vercel public | Confirm package versions, runtime, CI and deployed SHAs |
| Corporate public site | Extensive LifeSupply Health frontend work through PRs #288–289 | This is not LifeSupply.ca transactional Catalyst; keep builds, hosts and routes separate |
| Commerce integration | BigCommerce products, customers, orders, variants, sync, mappings, and encrypted credentials have code | Confirm each configured store, live API status, data freshness and access scope |
| Sales and product analysis | Sales Intelligence service, product-performance segmentation, customer lifetime metrics and Order KPI audit | Verify actual data coverage and recognition rule; do not reuse old audit figures uncritically |
| Product Studio | Batch/unattended research, drafts and gated BigCommerce publishing paths | Verify publication switches, store-side receipts, rights and operator controls |
| Pricing Intelligence | Manual recommendations, approval, writeback, rollback and reconciliation code | Controlled production pilot, verified costs and approval are outstanding until evidenced |
| Marketing | CASL eligibility, audience streams, campaign draft/approval and Mailchimp draft export | Validate current eligibility, export environment and actual send gate |
| AI assistance | Page-aware text/voice workflows and usage controls | Verify actual activation, privacy controls, and strictly limited action permissions |
| Production deployment | Render blueprint currently declares autoDeploy on main; Vercel public-build separation exists | Confirm actual dashboard configuration before ANY merge/migration |
| Phase 11 | Numerous historical evidence gates are not signed | Obtain current register and confirm actual acceptance; never infer it from merged PRs |

**Source status rule:** Developed in code is not the same as working in production. Historical production-data counts, especially orders, line-item match rates, cost coverage and refunds, must be remeasured on a safe read-only path.

### 0.4 Delivery status vocabulary

- **PLANNED:** requirements defined; implementation not verified.
- **IN DEVELOPMENT:** work on a branch; not integrated.
- **IMPLEMENTED:** code merged with tests; not necessarily deployed.
- **DEPLOYED:** exact commit and environment verified, no feature-usage claim.
- **PILOT VERIFIED:** bounded functional exercise with recorded evidence and owner authorization when needed.
- **OPERATIONAL:** operating owner, monitoring and incident/rollback controls confirmed.
- **MEASURED:** trustworthy before/after commercial KPI evidence, with caveats.
- **BLOCKED / DEFERRED:** with owner, cause, next decision and date.
- **ACCEPTED:** only the authorized person can accept the relevant business/release gate.

Maintain this vocabulary in status reports, PR descriptions, dashboards and stakeholder handoffs.

---

## 1. Business outcomes and prioritization

### 1.1 North-star business outcomes

1. **Commerce conversion:** make real products, variants and pack sizes easy to discover and purchase without breaking checkout, accounts, shipping, tax or payments.
2. **Customer retention:** identify valid repeat-purchase and replenishment needs and provide approved, useful communications and reorder journeys.
3. **Contribution protection:** improve data completeness and verified landed-cost coverage so management can identify margin and stock opportunities instead of optimizing guesses.
4. **Service quality:** reduce time resolving order/supplier exceptions and avoidable customer follow-ups.
5. **Clinic/B2B growth:** test saved supply lists, quotations, replenishment drafts and delivery evidence for authorized clinic buyers.
6. **Management visibility:** deliver reconciled monthly reports and a commercially actionable worklist; disclose coverage and attribution limits.

### 1.2 Prioritization calculus

For every proposed stage, score **customer benefit, likely incremental contribution, observed data availability, implementation effort, risk/reversibility, and dependency clearance** on a documented ordinal scale. Label any ROI projection as a scenario, not a proven outcome. The sequence does not prioritize novelty or number of AI features over customer and operating benefit.

**Critical-path P0:** COM-01, COM-02, COM-03 (Catalyst); DAT-01 and RPT-01 (data/reporting); GOV-01 (release controls).  
**Early commercial P1 in parallel:** MKT-01 (consent-safe replenishment), CAT-01 (Product Studio listing uplift), ANL-01 (product funnel).  
**Bounded P1:** PRC-01 (6–9 SKU price/stock), OPS-01 (service exceptions), CLN-01 (clinic reorder prototype), AI-01 (source-aware assistant).  
**Explicitly deferred from automatic activation:** expanded sends, price automation/DP-7, automatic supplier purchasing, autonomous image/content publication, physical smart cabinets, unrestricted AI external actions.

### 1.3 Commercial experiment discipline

Each pilot needs a recorded baseline, cohort/selection criteria, exposure window, owner, measurable outcome, comparator when feasible, customer/privacy controls and a stop criterion. A completed software feature without measured behavior is classified IMPLEMENTED, not MEASURED. A 20-product first optimization batch or one consent-screened replenishment cohort is an initial experiment, not a promise of increased sales.

---

## 2. Architecture and authority boundaries

### 2.1 Distinct runtime surfaces (do not merge by accident)

| Surface | Primary responsibility | Isolation requirement |
| --- | --- | --- |
| LifeSupply.ca transactional storefront | New **Catalyst** React/Next frontend: browse, search, product detail, cart, approved checkout, account continuity | Develop in independent protected preview; preserve existing Stencil until owner-approved cutover |
| BigCommerce store | Catalog master IDs, variants, prices, carts, checkout, customers, orders and fulfillment truth | Use Storefront GraphQL/API for customer-facing interactions; admin write APIs only through approved controls |
| Command Center internal application | Operational/analytical data hub, approvals, tasks, Product Studio, pricing and reporting | Keep Auth.js/RBAC, Render web/worker/DB, vault secrets and existing routes intact |
| LifeSupply Health corporate information website | Public informational content and approved business claims | Maintain separately managed Vercel public-mode build, content governance, redirects and domain |
| QuickBooks/accounting | Accounting source of truth | Command Center analytical reconciliation only; no unapproved accounting postings |
| GA4 / advertising | Traffic, item-level events and attributed campaign signals | Respect consent, deduplication, timestamp/currency identity and attribution differences |
| Mailchimp | Campaign audiences, suppression and sending | Draft/export under gate; actual sends require separate approval and lawful contact evidence |
| Suppliers | Cost, availability, lead-time and order-status sources | Read where authorized; orders are human-approved and separately released |
| Clinic workflow | Account supply lists, reorder requests and delivery records | Capture only needed operational details; no clinical record or diagnostic profiling |

### 2.2 Catalyst architecture decision, made deliberately in Wave 1

Catalyst is a **separate commerce application**, not the existing corporate public website and not a replacement for the internal Command Center dashboard. Evaluate a dedicated repository versus an isolated app/workspace using the official Catalyst CLI/start template; record choice, owner, CI/build independence, hosting, preview URL, storefront channel/credentials, checkout and account strategy, deploy/rollback steps and maintenance responsibilities. **Do not insert a second Next app into the current Next application root or refactor the current build merely for convenience.** No new repository, DNS change, commerce channel, credential, subscription or production hosting is created without the necessary authorization. If tokens/preview cannot be provisioned, use fixtures for shell work and report the connection blocker honestly.

Catalyst official starting points (recheck versions): https://docs.bigcommerce.com/developer/docs/storefront/catalyst/getting-started/overview and https://docs.bigcommerce.com/developer/docs/storefront/catalyst/deployment/overview. GraphQL cart/checkout possibilities and limitations: https://docs.bigcommerce.com/developer/docs/storefront/headless/end-to-end-guides/graphql-storefront.

### 2.3 Data architecture

Read historical source exports or bounded API backfills into normalized Postgres entities with original source IDs, store/channel, date/timezone, currency, sync ID and confidence. Day-to-day analysis increasingly reads the normalized database, not an expensive live API per dashboard request. **Do not build another analytics database or generic AI-query system** until the current Sales Intelligence and caching modules have been audited and practical limitations measured.

One product may exist across stores with differing price/currency/availability; never join only on SKU if source/store/variant IDs are available. A zero or absent cost is UNKNOWN. Refunds, partial refunds, discounts, tax, shipping and payment status require agreed policies; do not equate raw order headers to net realized sales.

### 2.4 Operational safety boundary

The owner previously chose **controlled production testing for the internal Pricing Intelligence pilot instead of provisioning a separate Command Center staging database**. That choice does NOT authorize touching public customer-facing BigCommerce prices. A **protected Catalyst preview** remains mandatory for a replacement storefront. Live customer emails, product publishing, price updates, supplier ordering, payment/checkout transactions, AI external actions and DNS cutover are separately gated.

---

## 3. Multi-agent operating model

### 3.1 Coordinator and specialists

**One lead / integration owner:** the parent Claude Code session performs repo baseline, work-package selection, decision tracking, task decomposition, cross-agent synthesis, safe GitHub PR integration, releases and final evidence. This lead is the ONLY agent allowed to change central program status files and decide readiness recommendations.

**Use these project specialists when available in .claude/agents/:**

| Agent | Mission | Primary boundaries |
| --- | --- | --- |
| lifesupply-commerce | Catalyst architecture, catalogue/search/cart/checkout/account/SEO and safe preview | No corporate website/internal login refactor; no live cutover |
| lifesupply-data | Read-only source audit, sales/refund metrics, reconciliation, GA4 analysis, report definitions | No database mutation/backfill or hidden financial estimates |
| lifesupply-growth | CASL-safe customer lifecycle, draft campaigns, replenishment, conversion experiments | No actual email send; no health-condition inference |
| lifesupply-catalog | Product Studio, SKU/content quality, supplier cost, pricing/stock pilot | No price writes, publishing, unlicensed imagery or purchasing without separate authorization |
| lifesupply-clinic-ops | Clinic draft requests, B2B accounts, service-exception flows and operational UX | No real clinic orders or delivery claims without approval |
| lifesupply-release-review | Independent tests, security, privacy, data-quality, integration and rollback review | Read-only; must not mark launch gates Accepted |

Do not spawn every agent for a trivial change. **Default to up to three simultaneous research/implementation specialists**, plus the reviewer sequentially. At kickoff run commerce, data and growth research in parallel; catalog/clinic can follow in the second wave. More concurrency is appropriate only for genuinely independent code and adequate test capacity.

### 3.2 Subagents versus parallel coding

- **Research and independent QA:** use Claude Code subagents with focused prompts and isolated context. The lead receives concise findings and citations to repository paths.
- **Independent implementation:** use separate branches/worktrees or independently scoped Claude Code sessions; one writer per file tree. Claude Code's built-in worktree support can be used where available. Do not let two agents commit to the same branch or edit the same files.
- **Shared interfaces:** appoint one owner to define contract first. Other agents use documented DTOs/mocks until contract PR merges.
- **Agent Teams:** optional only when supported in the current Claude environment; never make Agent Teams a prerequisite. Subagents plus worktrees are the fallback.
- **Final review:** have a reviewer not responsible for implementation evaluate the patch, source-of-truth compliance, canaries, privacy/security and expected commercial behavior.

Reference: https://code.claude.com/docs/en/sub-agents ; https://support.claude.com/en/articles/14554000-claude-code-power-user-tips.

### 3.3 Ownership / collision matrix

| Ownership lane | Typical paths | Rule |
| --- | --- | --- |
| Commerce | Separate Catalyst application/repository AFTER architecture decision, its own tests and deploy config | Commerce agent sole writer; must not touch root internal package/build without lead-reviewed contract |
| Data/BI | src/server/services/sales-intelligence, analytics, dashboard, reconciliation, reports | Data agent sole writer per PR; shared sale-rule changes require a separate integration PR |
| Growth | src/server/services/marketing, customer lifecycle views, approved marketing UI | Growth agent sole writer; customer model/schema edits require lead approval |
| Catalog/pricing | src/server/services/product-studio, pricing, products, supplier cost APIs | Catalog agent; may not change publishing/writeback gates as incidental work |
| Clinic/ops | Approved clinic module, orders/operations/tasks and service views | Clinic agent; shared orders service edits coordinated with data agent |
| Integration/Release | prisma/schema.prisma, migrations, root package/lock, root CLAUDE.md, .github, render.yaml, vercel.json, shared auth/flags, docs/RELEASE_READINESS_STATUS.md | **Lead only** or explicit dedicated integration stage; merge only after isolated review |
| Program records | docs/45_... and docs/90-day-program/* | Lead only |

Always re-check actual path names at kickoff; these are ownership conventions, not claims that proposed modules already exist.

### 3.4 Agent task contract

Every dispatched task must specify: (1) task ID and outcome; (2) existing facts and links; (3) exact read scope; (4) allowed write scope or READ-ONLY; (5) upstream contract and dependencies; (6) exclusions/external-action policy; (7) tests and UI proof; (8) output shape; (9) decision/abort criteria.

Every agent returns:

~~~text
Work package / role:
Mode: READ-ONLY | IMPLEMENTATION | INDEPENDENT REVIEW
Branch / base SHA:
Files reviewed:
Existing capability reused:
Findings and evidence (file paths + source dates):
Proposed/actual changes:
Data-quality and security concerns:
Tests and results:
Actual deployed/activated state (if independently verified):
Open product-owner decisions:
Hand-off to lead:
~~~

### 3.5 Rules for agent coordination

1. Lead creates the stage ticket/brief before parallel dispatch; never delegate contradictory deliverables.
2. Agents research their own lane first and propose smallest shippable slice.
3. Lead freezes interfaces and confirms shared ownership before implementation.
4. Worktrees/branches are isolated. A single agent owns a file in a given integration cycle.
5. Each implementation agent performs its own tests and creates a focused PR; lead merges serially in dependency order.
6. Independent reviewer checks after integration, not only each separate patch.
7. No agent may self-approve stakeholder decisions, flip production flags, infer credentials, execute real checkout or send communications.
8. No agent may change production or public claims based on model output without source evidence.
9. Report evidence and blocker; do not fabricate results or repeatedly regenerate plans after an operational gate has been reached.

---

## 4. Stage structure, critical path and sequencing

**Six rapid waves** from the stakeholder roadmap; use a short Stage 0 baseline inside Wave 1. Windows are indicative and shift with approvals.

| Wave / window | Critical path and parallel tasks | Required proof at exit |
| --- | --- | --- |
| **0: Mobilize** (initial 1–3 sessions, early Wave 1) | Verify latest main and deployments, existing repo boundaries, current data/flags, feature inventory, Catalyst feasibility, owner questions; create stage board | Baseline with observed dates, source links, no production mutations; critical decisions identified |
| **1: Establish** (Weeks 1–2) | Commerce architecture + preview shell; DAT-01 source audit and KPI policy; MKT-01 eligibility feasibility; identify first pilot SKUs | Architecture/hosting/checkout decision record; safe preview or fixture shell; current per-store data-quality scorecard |
| **2: Build core** (Weeks 3–4) | COM-02 catalogue/category/search/PDP/cart; RPT-01 management metrics prototype; CAT-01 listing opportunity queue; MKT-01 audience draft | Real or clearly fixture-backed discovery-to-cart proof; reviewed KPI prototype; bounded product/cohort selection |
| **3: Complete purchase** (Weeks 5–6) | Checkout/accounts/order handoff; financial/refund reconciliation; product content pilot; PRC-01 cost/stock worksheets | Safe representative checkout path test (only approved environment); management report v1; SKU cost/price evidence |
| **4: Validate and integrate** (Weeks 7–8) | Commerce UAT/SEO/performance/consent events; GA4 item-level funnel; clinic reorder prototype; service workflow; Mailchimp drafts | Release-candidate record, tracked funnel events, approved internal campaign draft, clinic/demo proof |
| **5: Controlled pilots** (Weeks 9–10) | Address severe defects; limited content publishing and consumer pilots only with specific approval; review supplier cost and service KPIs | Per-pilot evidence, flags/start/end, owner decisions, rollback demonstration and measured baseline |
| **6: Release/stabilize** (Weeks 11–13) | Commerce release only if all gates signed; otherwise protected preview and blocker remediation; handover; 90-day comparison | Authorized deployment evidence or explicit NO-GO; monitoring/rollback results, management report, next ranked backlog |

A calendar starting December 8 reaches Week 13 in early March; the December–February stakeholder window remains the primary target. Do not invent a February production-launch guarantee.

### 4.1 Dependency graph

~~~text
STA-00 baseline / approvals
   |
   +-- ARCH-01 Catalyst architecture and preview credentials
   |      -> COM-01 protected preview -> COM-02 catalog/cart
   |      -> COM-03 checkout/accounts -> COM-04 release/UAT -> COM-05 optional live cutover
   |
   +-- DAT-01 source, coverage, rule and reconciliation audit
   |      -> RPT-01 first dashboard/report
   |      -> CAT-01 product selection and measurements
   |      -> PRC-01 costed pricing/inventory recommendations
   |      -> MKT-01 repeat-order cohort eligibility
   |
   +-- MKT-01 audience + consent proof -> MKT-02 draft test -> MKT-03 optional authorized send
   |
   +-- ANL-01 event contract -> ANL-02 GA4 item data -> conversion/reorder experiment reporting
   |
   +-- CLN-01 clinic workflow specification -> CLN-02 functional prototype -> optional client pilot
   |
   +-- OPS-01 service baseline -> OPS-02 staff queue/draft updates -> optional controlled operation

All live-facing actions require GOV-01 readiness and owner authorization.
~~~

**Parallelize independent read-only discovery first.** Shared DB migrations, feature flags, public routes, auth and business KPI policy are integration choke points and must not be concurrently edited.

---

## 5. Work packages: requirements, staging and acceptance

### 5.1 COM-01 — Catalyst architecture and protected preview (P0; Wave 1)

**Owner:** commerce specialist. **Dependencies:** store owner access, channel strategy, baseline site inventory. **Reuse:** BigCommerce catalog/Storefront APIs; established brand requirements; existing Stencil as fallback.

Tasks: audit checkout/payment/shipping/tax requirements, customer registration and login, price lists/customer groups, subscription/discount options, product option/variant complexity, URL inventory, SEO/redirects and marketing tags. Decide independent Catalyst project topology/hosting and channel; document secrets/separation and test users. Create an isolated protected preview with a real read-only product route if credentials are available; otherwise a safe fixture preview with clear demo status.

**Pass:** architecture decision, target host and owners, source/store credentials confirmed without leakage, accessible preview, at least three representative products (simple, variants/options, B2B pack), SEO/rollback and current-state maps. **Do not claim** cart, checkout or sign-in complete from a catalog-only preview.

### 5.2 COM-02 — Real catalogue, search, PDP and cart (P0; Waves 2–3)

Build or adapt Catalyst components for home, categories, breadcrumbs, faceted search, products, empty/error/loading states, responsive variants, pack/unit, price/currency, sale price, stock/availability, related/similar products and quantity rules. Support canonical and legacy addresses. Preserve factual manufacturer/spec metadata; never generate unsupported medical claims. Cart adds/updates/removes the correct variant and quantity with explicit error states.

**Pass:** automated unit/integration/browser tests across mobile/desktop; representative SKU/variant mapping, store currency, visibility, empty/unavailable products; cart persists correctly according to documented session behavior; no personal data or server secret in browser bundles.

### 5.3 COM-03 — Checkout, accounts and commerce handoff (P0; Waves 3–4)

Test BigCommerce-native hosted checkout/redirect versus supported GraphQL checkout flows rather than assuming feature parity. Verify taxes, freight, address, discounts, payment methods, guest/existing account sign-in, notifications, and order visibility in the current fulfillment flow. Avoid custom payment-data collection or storage.

**Pass:** controlled test matrix with order IDs in an approved test context; no real payment without explicit authorization; accessible mobile checkout; identity/account continuity confirmed; failures and retries avoid duplicate orders; customer support fallback written down. Do not promise production launch until COM-04/05.

### 5.4 COM-04 and COM-05 — Commerce release candidate and optional live cutover (P0; Waves 4–6)

Baseline existing Stencil routes and SEO before any domain change. Conduct speed, keyboard, screen-reader basics, privacy/GA4, 404/redirect, shipping/tax/checkout/account and responsive UAT. Record monitoring, CDN/cache handling, TLS/DNS ownership, fallback and rollback rehearsal; obtain a named release owner and final sign-off. COM-05 (production replacement) is **an optional gated milestone**, not an automatic outcome of COM-04.

**Pass COM-04:** reproducible preview evidence, 0 unresolved critical/high checkout/security defects, business review, explicit NO-GO/GO. **Pass COM-05:** owner authorizes DNS/primary storefront change, monitor after switch, verify actual purchase/order path and rollback readiness; if not approved, report PREVIEW READY instead.

### 5.5 DAT-01 — Commercial data and KPI verification (P0; Waves 1–3)

**Owner:** data specialist. Read docs/36, docs/42 and current sale-rule/reconciliation services before querying. Determine current per-store order/header/line-item completeness, customer matching (including guest), product/variant attribution, net/gross/refund/partial refund, discount/shipping/tax, valid versus failed orders, cost coverage, GA4 readiness, historical/backfill status and freshness. Investigate D-1/D-2/D-3 from docs/42 without silently changing policy. Classify *measured, estimated, inferred, missing*. QuickBooks remains the reviewed accounting source.

**Pass:** reconciled sample months for each connected store where source access exists, error/exception register with severity, no known material fabricated metrics, explicit remaining gaps and safe remediation plan. Any production re-sync/backfill/data change is a separate owner-approved step; read-only audit alone is safe.

### 5.6 RPT-01 — Commercial reporting and monthly management pack (P0; Waves 2–4)

Reuse Executive Dashboard, Sales Intelligence, customer metrics and report/export infrastructure. Define data contracts before UI: store, period/timezone, valid orders, gross/discount/refund/net sales, AOV, new/returning customers, product performance, gross margin where verified, selected direct costs, fulfillment exceptions, marketing campaign measures and incomplete-source indicators. Add a Commercial Growth action view only if useful for decisions, not another duplicate dashboard.

**Pass:** source/definition/coverage/currency visible; consistent sale and refund recognition across approved views; no implied QuickBooks certification; exportable monthly management report with analyst notes, decisions and owners; independent reconciliation sample and no unexplained material mismatch.

### 5.7 MKT-01 through MKT-03 — Retention and replenishment (P1; Waves 2–5)

**Owner:** growth specialist. Reuse eligible-consent logic, current suppression and Mailchimp draft export. Separate B2C win-back from clinic/B2B reorder, calculate purchase interval using repeated actual SKUs/pack quantities, show weak-confidence cases, consent basis and store scope. Build a bounded cohort preview and one genuine product-relevant draft; no sensitive medical/diagnostic inference and no campaign sends during normal coding.

**Pass MKT-01:** demonstrable eligible audience with excluded counts and reasons, last-sync evidence, stable criteria and a comparison/control proposal. **Pass MKT-02:** approval-gated Mailchimp draft or offline approval preview; suppression rechecked before export; no send. **MKT-03:** actual outreach only following separate approval with audience/content/store/limits/date and recipient/suppression confirmation; record deliveries and observed incremental response, not platform-attributed revenue added to company sales.

### 5.8 CAT-01 — Product Studio listing conversion pilot (P1; Waves 2–5)

**Owner:** catalog specialist. Prepare a ranked quality-and-demand queue; start with approximately 20 high-impact products (not a guaranteed throughput commitment), with a later 100–200-product expansion decision. Preserve exact SKU, pack dimensions, claims, authoritative manufacturer evidence, image licensing and previous content. Prefer controlled approval flow to unattended publication until publication risk and flag posture are certified.

**Pass:** selection criteria and baseline quality, before/after drafts, claims/image rights review, correct variant/URL/pack, approved publish or marked pending without implying live publication, and post-change product behavior measurement when tracking exists.

### 5.9 PRC-01 — Cost, competitor pricing, inventory and reorder pilot (P1; Waves 3–5)

Begin with approximately 6–9 SKUs across two or three categories as in the original proposal. Link supplier source, pack unit, currency, effective date, freight/duty scope, supply lead time, stock and demand history. Determine verified cost, contribution, reasonable reorder point/quantity and cash exposure with confidence and assumptions. Competitor matches require reviewed legal collection status and pack equivalence.

**Pass:** auditable worksheet / UI with seller and source comparisons, missing-cost blocks, reorder exceptions, approval tasks and a documented management decision per SKU. **Not included:** automatic price writes, supplier purchase placement, or DP-7 repricing. The manual one-product Pricing Intelligence pilot from docs/34–35 still requires its own preflight and explicit price/writeback authorization.

### 5.10 CLN-01 and CLN-02 — Clinic reorder prototype (P1; Waves 4–6)

**Owner:** clinic/ops specialist. Interview or document at least one actual clinic buying workflow where available. Design authorized account/buyer/site, verified B2B pricing and product lists, saved favourites, quote/reorder drafts, optional manual cabinet quantity, staff approval, delivery acknowledgment and exceptions. Distinguish buyer, clinic admin and internal staff permissions. The first prototype can use synthetic approved test data, never patient records.

**Pass CLN-01:** signed journey and permission/data contract. **Pass CLN-02:** working demonstration for saved supply list → reorder/quote draft → internal review → status/confirmation mock; 0 real purchases, external shipment changes, smart-cabinet claims or Pookt intellectual-property reuse without authorization.

### 5.11 OPS-01 and OPS-02 — Service exceptions and staff efficiency (P1; Waves 4–6)

**Owner:** clinic/ops specialist. Extend existing order/service context: identify aged/unfulfilled/delayed/supplier-mismatched orders, customer/order timeline, notes, exceptions and accountable next action. Provide draft factual customer messages under human review; show source timestamp and avoid invented delivery promises. Add measurable resolution status, escalation and repeat-contact indicators.

**Pass:** representative operator scenario finds an exception, assigns action, records resolution and generates accurate draft update; permission checks, audit and no automatic customer send. Measure baseline time to resolution and backlog over consistent periods.

### 5.12 ANL-01 and ANL-02 — Product funnel and attribution (P1; Waves 3–5)

**Owner:** data lead with commerce contract owner. Define product/variant/category ID event dictionary across Catalyst and GA4: view_item, search, add_to_cart, begin_checkout, purchase, related funnel events as supported, consent choices, campaign parameters, currency and transaction deduplication. Avoid forwarding customer personal or clinical data to GA4. Build analysis of high-view/low-cart and cart/checkout losses, plus attribution caveats.

**Pass:** debug/QA evidence for representative client journeys, correct SKU/variant/currency mapping, consent behavior, no duplicate purchase events, reconciliation ranges and incomplete-signal labeling. No claims of incremental lift without a comparison.

### 5.13 AI-01 — Source-aware assistant for commercial work (P1; Waves 4–6)

Reuse docs/43 and existing permissions and OpenAI tool wrappers. Add read-only commercial summaries/questions with store scope, citations/record paths, data-freshness warnings and performance budgets. Draft internal tasks/campaign concepts only where the existing approved agent mutation contract allows. Do not use AI to change price, send customer mail, publish listings or order stock automatically.

**Pass:** sample questions answered with correct source scope and unknown-data refusals; prompt injection tests; privacy/access boundaries; observed query/performance behavior and audit. No auto-accepting decisions from model prose.

### 5.14 GOV-01 — Security, CI, observability, recovery and release assurance (P0; throughout)

**Owner:** coordinating lead plus independent release reviewer. Track owners, new integrations, feature-flag state, external write paths, authentication/permissions, data privacy, alerting, backup/restore evidence, migration rehearsals and rollback. Preserve existing Phase 11 controls. No new production release without environment-specific proof and named authorization.

**Pass:** each wave's PR/check evidence, exact deployed SHA where applicable, production exposure analysis, fallback, owner sign-off, open critical/high list and independent QA. No gate silently marked Accepted.

---

## 6. Detailed repository and GitHub workflow

### 6.1 Stage record and branching

- **One main program:** docs/90-day-program/STATUS.md is the only status board; update at every accepted merge and weekly review.
- **One work package per PR:** use branch names such as claude/90d-com-01-catalyst-architecture, claude/90d-dat-01-audit, claude/90d-mkt-01-cohorts.
- **Base every branch on current main** (or a formally merged dependent PR); record base SHA, changed files and dependency.
- **Never put two implementation agents on the same branch or file path simultaneously.** Use worktrees/isolated sessions and give shared files one owner.
- **Do not auto-merge merely because checks are green.** Code-only low-risk merges follow CLAUDE.md and existing owner review conventions. A migration, external API write path, new package/hosting, altered permissions or public checkout requires an explicit integration review.
- **Never assume a PR merge is harmless:** Render declares autoDeploy=true on main and Vercel public deploys may follow merges. Before merging, review automatic deployment, migrations, flags and side effects; if the branch is documentation only, still disclose deploy behavior.
- **Never create a new GitHub repository or secret** without owner direction.

### 6.2 PR body minimum

~~~text
Program task / wave / agent owner:
Business outcome and exact scope:
Existing code reused:
Base SHA / dependency PR:
Source systems & affected stores:
Files changed:
Schema/migration/flag/credential/external-action impact:
Data-quality assumptions and estimates:
Unit/integration/browser tests:
Accessibility and performance:
Visual screenshots/evidence (redacted):
Security/privacy and independent review:
Deployed SHA/host and live smoke (only if independently verified):
Explicit non-scope and owner decisions:
Rollback / abort path:
What is next:
~~~

### 6.3 Mandatory verification

For implementation PRs:
~~~sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
~~~

Also run applicable Playwright and public-web build tests for public route changes, contract and API tests for integrations, permissions/canaries for external actions, and production-scale query profiling **read-only** when appropriate. Run storefront build/test commands inside its isolated application environment once established, never substitute Command Center build for Catalyst verification.

Known historical CRLF format issues should be diagnosed against actual HEAD and CI; do not claim any new formatting failure is automatically the old BLK-07. Keep touched files formatter-clean and do not reformat unrelated work.

### 6.4 Migrations, seeds and large data

- **Prohibited in unapproved production work:** prisma migrate reset, db push, full pnpm db:seed, raw destructive SQL, surprise data backfills, or write tests against live credentials.
- The full seed includes synthetic business records and is not a safe production-bootstrap step.
- Any additive migration needs scope review, backup/restore strategy, replay/rehearsal evidence and production-release authorization; because Render may auto-migrate on deploy, do not merge it casually.
- For large tables (~50k products, ~75k customers, ~96k orders historically), prefer bounded indexed queries, pagination, shared/cache-approved aggregates and instrumented performance. Read docs/44 for existing performance constraints before a new dashboard or customer worklist.
- Sensitive customer records or tokens may never be committed into this public repository, test fixtures, screenshots, logs or external AI prompts.

---

## 7. Release gates and exact stop conditions

### 7.1 Three levels of release

1. **Preview/draft:** may be implemented and shown with fixtures or authorized read-only connections.
2. **Controlled pilot:** bounded test on selected products/customers/clinic/operational users; explicit business approval for any real external effect, logged start/end state and rollback.
3. **Production use:** only after application-specific acceptance evidence, Phase 11 requirements, incident owner and production release authorization.

The absence of other Command Center users does not mean a BigCommerce storefront price, product, order or campaign cannot affect shoppers.

### 7.2 Non-negotiable aborts

- A change succeeds while its feature flags or required permission are OFF.
- A write affects a store, product, price, audience, clinic, or supplier outside the authorized scope.
- Actual payment/checkout would charge a real customer without a named approved test.
- Any production customer data is exposed in preview/client bundle.
- No evidence of rollback or no assigned incident/operator ownership.
- Marketing consent cannot be established or suppression is bypassed.
- Product identity, packaging, image rights, or medical facts are not verifiable.
- Supplier price/stock is missing, stale, mismatched by pack or currency; do not invent a margin.
- Reports show an inferred refund/cost/revenue as if directly measured.
- Schema, worker or pricing changes could auto-deploy from main without review.

### 7.3 Specific business decision checkpoints

| ID | Decision | Needed before |
| --- | --- | --- |
| ARCH-01 | Catalyst codebase/repository isolation, hosting, commerce channel and preview ownership | COM-01 build beyond fixtures |
| COM-GO | Existing storefront rollback, checkout/account/order tests and release owner | Any LifeSupply.ca cutover |
| DAT-POL | Gross/net/refund/valid-order policy and remaining docs/42 D-1–D-3 | New management headline figures |
| MKT-GO | Eligible segment, consent/suppression evidence, approved message and recipient count | Any live Mailchimp send |
| CAT-GO | Correct source/product claims/image rights and publishing authorization | Any live product listing update |
| PRC-GO | Verified product cost, selected SKU, safe price and explicit per-product authorization | Any live price writeback |
| INV-GO | Supplier purchasing terms/quantities/availability and management approval | Any inventory purchase |
| CLN-GO | Real clinic operator, permissions, pilot scope and data processing approval | Any external clinic order |
| GOV-GO | Monitoring, backups, rollback, readiness register, named owners and recorded approval | Any production activation |

If a checkpoint remains unanswered, proceed on other independent safe tasks, mark it BLOCKED and prepare the exact owner question once. Do not substitute assumptions.

---

## 8. KPI dictionary, commercial measurement and data policy

Every metric must identify **source, store/division, period/timezone, currency, recognition rule, freshness, coverage, estimate percentage and last validation**.

| Metric | Meaning and evidence |
| --- | --- |
| Gross product sales | Billed qualifying product value under approved order/payment status rules; distinguish discounts from tax/shipping |
| Refund deductions and net sales | Use recorded actual refund values where available; label inferred and unquantified amounts; avoid counting cancelled or declined as real sales |
| Valid orders and AOV | Count under one documented sale-rule; average order value uses the same net-sales period and denominator |
| Product revenue/units | Attributable order items under source IDs; disclose unmatched and missing-line coverage; separate gross product rankings from net financial headlines |
| Gross margin / contribution | Net product sales less verified landed cost / documented direct costs; missing costs are UNKNOWN, not zero/free |
| Repeat-purchase rate | Eligible identifiable customers with qualifying repeat orders over defined windows; guest identity and matching quality stated |
| Replenishment response | Audience eligible, contacted, reorder timing, attributed and incremental conversion, unsubscribes and control group |
| Product-page conversion | Item views → cart → purchase, item ID mapping and consent coverage; distinguish no traffic from poor conversion |
| Advertising ROAS/ACOS | Source-attributed revenue / spend and inverse, with window/overlap limits; attribution is not company net sales |
| Product Studio uplift | Content completeness, error rate, performance changes versus comparable untreated items |
| Pricing/stock | Costed SKU coverage, replenishment lead-time risk, stockouts, stock days and approved intervention outcomes |
| Order-service performance | Open exception backlog, time to resolution, delayed shipment percentage, repeat contact and escalations |
| Technology rollout | Implemented, deployed, pilot verified, operational and measured counts; failed builds, incidents and rollback drills |

Historical figures from docs/36 and docs/42 reflect past snapshots, not guaranteed current coverage. Any newly identified material accounting anomaly requires owner disposition before a board-facing claim. AI-generated analytics must cite underlying data and disclose incomplete joins.

---

## 9. Quality, security and accessibility test matrix

| Layer | Required test/evidence |
| --- | --- |
| Code/unit | Pure calculation tests, feature-flag refusal, permission enforcement, date/currency edge cases, SKU/variant mapping |
| Integration | Mocked and approved read-only BigCommerce, Mailchimp, GA4, QuickBooks and supplier adapters; timeouts/rate limits/idempotency |
| End-to-end commerce | Responsive search → PDP → cart → approved checkout; guest/existing account, shipping/tax/discount/payment, order/notification, rollback |
| Content | Manufacturer spec, package size, claim accuracy, source evidence and image rights before publication |
| Privacy | Consent, suppression, PII minimization, cross-store access, no clinical inference and no sensitive fields in analytics or AI outputs |
| Observability | Structured sync/action logs, exceptions, alerts, incident response, backup recovery and retriable jobs |
| Performance | Representative catalogue volumes, p50/p95 route timings, indexed queries, page load and mobile constraints |
| Accessibility | Keyboard navigation, focus, semantic headings, form labels/errors, image alt text, contrast, reduced motion |
| Safety | No external action from AI without human approval, kill-switch refusal, before/after logs, actor permissions and rollback |
| Governance | Business sign-off when applicable, exact environment/deployed commit, acceptance rows and evidence links |

---

## 10. Wave exit criteria and expected PR sequence

### Wave 1 exit
- STA-00 stage baseline audited with source dates; ARCH-01 options and chosen architecture recorded; read-only DAT-01 quality summary; preview shell where safe.
- Expected PRs: architecture/plan update; optional fixture-backed Catalyst preview in owner-approved new app location; data audit tooling only if gaps cannot be answered by existing services.
- Do **not** attempt a live storefront checkout, a production re-seed or a bulk data backfill.

### Wave 2 exit
- COM-02 catalogue/category/search/PDP/cart implementation with mock/real boundaries; RPT-01 reporting sample; MKT-01 consent-eligible cohort preview; CAT-01 priority list.
- Agent implementation branches are independent; lead integrates only after contract review.

### Wave 3 exit
- COM-03 controlled checkout/accounts and fulfillment evidence; first management report; costed pricing worksheet; listing QA.
- Critical finance/commerce exceptions recorded and resolved or blocked; no price/supplier/customer external writes assumed.

### Wave 4 exit
- Commerce release candidate with browser/SEO tests, consent-aware item events, clinic prototype and staff-exception scenarios.
- Independent reviewer returns explicit GO/PILOT/NO-GO recommendation; do not auto-deploy.

### Wave 5 exit
- Bounded pilot evidence (if approved); business owner signs pilot envelopes with limits; operational metrics measured against baselines.
- Any unauthorized or failed external action aborts and triggers incident review.

### Wave 6 exit
- Either authorized storefront production cutover with monitored fallback, OR maintained preview with release blockers and next decisions.
- 90-day stakeholder pack shows factual implemented/deployed/pilot/operational/measured states, outstanding risk, adoption and prioritized next phase.

---

## 11. Reporting cadence, handoff and stage ledger

**Weekly:** source SHA, 3–5 major changes, passed/failed tests, demo URLs, KPI/data confidence, customer impact, open decisions, next 1–3 actions.  
**Biweekly:** integration review of API contracts, release gates and environment evidence.  
**Monthly:** management-report reconciliation, customer/product experiment measures and operational next actions.  
**Period close:** outcome report with factual delivered features and business-measurement evidence.

Each work package keeps a record with:

~~~text
Task ID; business outcome; priority; agent owner; branch; base SHA; dependencies;
status; repo paths; deployed/activated scope; tests; data-source confidence;
PR URL; merge SHA; preview/live URL; screenshots/log IDs (sanitized);
security/release gate; owner decision; next task; issue/blocker.
~~~

Only the coordinating lead updates docs/90-day-program/STATUS.md. Do not mark a milestone complete solely from a local green test.

---

## 12. Decisions and working assumptions requiring owner confirmation

These are matters for the owner or relevant business operator; the plan does not silently decide them.

| Decision | Default planning posture until confirmed |
| --- | --- |
| Catalyst repo/subdirectory, hosted preview, BigCommerce channel and login/checkout strategy | Architecture research only; no new repo/channel/hosting created |
| Production storefront hostname, DNS, old Stencil rollback owner | Existing storefront unchanged |
| Priority countries/stores, customer types and B2B pricing/account constraints | LifeSupply.ca as intended commerce target; verify before implementation |
| Financial KPI policies in docs/42 (open D-1/D-2/D-3) and gross/refund treatment | Existing published KPI logic unchanged until reviewed |
| QuickBooks/GA4/advertising and supplier access, rights and scope | Read-only verification; manual input when approved, no guessed integration |
| Cost source, landed-cost rules and 6–9 SKU categories | Record missing cost and proposed pilot categories; no pricing action |
| Eligible customer cohorts and communication approver | Draft only, no send |
| Product Studio rights/review owner and high-priority content targets | Research/draft only, no unapproved publish |
| Real clinic partner, account roles and prototype vs transaction boundary | Synthetic demonstration only |
| Incident/backup owner, migration approval, change-release owner | No production data migration or cutover until resolved |

Do not repeatedly ask for answers if they are already in project records. If safe development is possible, proceed with the blocked decisions recorded and continue other lanes.

---

## 13. Initial commissioning: Stage STA-00 (the next Claude Code task)

The FIRST Claude Code run must **mobilize and verify**, not build the entire Catalyst site or launch campaigns at once.

**Stage STA-00 objective:** establish a trustworthy present-day baseline, product-owner decision log and first three independent work-package briefs. Make the smallest worthwhile documentation/status PR; if architecture is unblocked, a separate tightly scoped read-only preview slice can be proposed, not assumed.

**Actions:**
1. Pull main and record SHA; check open PRs, current deployed Render/Vercel commits and flags if read-only access exists.
2. Read CLAUDE.md, this plan, docs/90-day-program/STATUS.md, Phase 11 register, docs/42, docs/44, docs/27, docs/28, docs/34–37 and public website scoped instructions.
3. Spawn **three read-only subagents in parallel**: lifesupply-commerce (Catalyst architecture), lifesupply-data (data/KPI verification), lifesupply-growth (customer/product commercial quick wins). Each returns a concise evidence-backed report, no changes.
4. Have the lifesupply-release-review agent independently check security, automation, repo-surface and merge/deployment hazards.
5. Consolidate workstreams into 3–5 concrete first PRs, each with file ownership and acceptance tests. Distinguish Catalyst external application location decision from internal app enhancements.
6. Record decisions/unknowns in STATUS.md and create work-package tickets from WORK_PACKAGE_TEMPLATE.md. No duplicate full roadmap.
7. Perform only safe repo edits required to keep the plan executable. Open a planning/commissioning PR; do not merge if the branch includes unreviewed code or migrations.
8. Report actual verified capabilities and the precise next implementation prompt for COM-01 and DAT-01 (in parallel if separated).

**Stage STA-00 done when:** evidence and deployment snapshot recorded, agent findings synthesized, minimum four decision gates surfaced, initial file-ownership matrix and first implementation work packages accepted for review. Do not say the storefront is ready because the stage plan is finished.

---

## 14. PR/release decision rubric

| Change class | Examples | Merge/release treatment |
| --- | --- | --- |
| Class A: pure docs, non-live UI, read-only calculations | Plans, tests, bounded reports with no new risky paths | Review and CI; safe to propose merge subject to current main auto-deploy policy |
| Class B: code with potential data/permission/behavior impact | Schema migrations, sync behavior, account controls, external integration read | Independent tests, data/privacy review, rollback strategy, explicit lead approval before merge |
| Class C: external/customer-facing mutation | Customer mail, price/content publish, supplier order, live checkout, DNS cutover | Explicit product-owner authorization of exact target and time; operational gate and before/after evidence; never automatic from a prompt |

A stage failing its gate is not a reason to declare all parallel work stopped. Preserve safe tasks in other lanes and maintain the blocker clearly.

---

## 15. Explicit exclusions and future roadmap

The 90-day target does not constitute a promise of full launch for all nine workstreams. Absent a separate decision, exclude: automatic DP-7 pricing, mass repricing, auto supplier purchases, autonomous campaign sends, external AI-triggered actions, self-service medical/patient records, deployed smart-cabinet fleet, unrestricted clinic purchasing and wholesale replacement of the accounting system. Continue development of these only as separately governed future phases.

---

## 16. Reference index and handoff locations

- Stakeholder source: *LifeSupply 90-Day Technology Development and Deployment Roadmap* (DOCX, December 2026; held outside this GitHub repo).
- Current repository requirements: CLAUDE.md; docs/20; docs/RELEASE_READINESS_STATUS.md.
- Commerce and corporate public-site separation: docs/website-development/CLAUDE.md and STATUS.md; docs/36_PUBLIC_SITE_CONSOLIDATION.md; docs/37_LIFESUPPLY_PUBLIC_CUTOVER_RUNBOOK.md; docs/38_RENDER_VERCEL_CLAUDE_HANDOFF.md.
- Analytics and orders: docs/36_SALES_INTELLIGENCE_FOUNDATION.md; docs/37_PRODUCT_PERFORMANCE_SEGMENTS.md; docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md; docs/44_PAGE_LOAD_PERFORMANCE.md.
- Catalog/pricing: docs/27_PRODUCT_STUDIO.md; docs/28_PRICING_INTELLIGENCE_DYNAMIC_PRICING_PRD.md; docs/29–35 pilot/runbooks.
- Assistant: docs/43_AI_ASSISTANT_DRAWER.md.
- Official Catalyst: https://docs.bigcommerce.com/developer/docs/storefront/catalyst/overview and https://docs.bigcommerce.com/developer/docs/storefront/catalyst/getting-started/overview.
- Claude agents: https://code.claude.com/docs/en/sub-agents.
- Companion status and launch instructions: **docs/90-day-program/STATUS.md** and **docs/90-day-program/KICKOFF_PROMPT.md**.

**This is a working control document.** Change it through a reviewed PR with rationale when real findings alter the sequence. Keep code, deployment, human sign-off and measured business effect visibly separate.
