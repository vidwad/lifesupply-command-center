# CLAUDE.md — LifeSupply Command Center


## Public website development — scoped entry point (September 8, 2026)

For LifeSupplyHealth.com, public-site expansion, Clinic Solutions, operating-brand integration, or the website stage sequence requested by Vid, **read `docs/website-development/CLAUDE.md` in full before planning or editing**. That is the comprehensive website development CLAUDE.md. Also read:

- `docs/website-development/STATUS.md` — stage status, decisions, evidence.
- `docs/website-development/KICKOFF_PROMPT.md` — initial Stage 1 prompt and later-stage template.

### Website improvement program (opened September 9, 2026)

A separate, staged program improves the existing public site rather than rebuilding it: proposition and information architecture, the growth business case, public-facing language, inquiry routes, clinic pathways, store pathways, static financial presentation, and visuals. Claude coordinates and integrates; Codex is used for content rewriting, design proposals, and independent review, with every contribution inspected before it ships. Each stage runs the repository's checks, then commits, pushes, opens a pull request, waits for the required checks, and squash-merges. Its documents are:

- `docs/website-improvement-plan.md` — scope, decisions, stages, risks.
- `docs/website-content-evidence.md` — evidence register for material public claims, with status and release authority.
- `docs/website-change-log.md` — what changed per stage, with the merge commit.
- `docs/website-qa-report.md` — standing checks and the final verification checklist.
- `docs/website-asset-manifest.md` — diagrams and images: placement, alt text, provenance, rules for new assets.

These supplement the website workstream brief above; they do not replace it, and the source register and status table remain authoritative for their own scope.

A second round opened on September 10, 2026, auditing the first round's result and continuing it. Read these before touching public pages, and do not redo merged work:

- `docs/website-round-two-plan.md` — the audit of ten items with each one's verified status, and the stage plan.
- `docs/website-round-two-evidence.md` — this round's evidence register, including a correction: the reported figures' currency is not evidenced by any source and is not published.
- `docs/website-round-two-qa.md` — checks and deployment verification.
- `docs/website-round-two-handoff.md` — the final handoff.

A third round opened on September 10, 2026. **It changes how public copy is written**, so read its plan before editing any page:

- `docs/website-round-three-plan.md` — the direction change, the located source documents, the ten outcomes and the stage plan.
- `docs/website-round-three-evidence.md` — this round's claim register, including two corrections that supersede round two: the reporting currency is Canadian dollars, and the group has three wholly-owned subsidiaries.
- `docs/website-round-three-acceptance.md` — the route-level acceptance matrix.
- `docs/website-round-three-qa.md` and `docs/website-round-three-handoff.md` — checks, deployment verification and the final handoff.

### Public website consolidation (opened September 10, 2026) — READ BEFORE EDITING PUBLIC PAGES

The owner's consolidated instruction reduces the public site from 41 content pages to 21, retiring 20 with permanent redirects, and sets the final navigation as **About | Medical Supplies | Solutions | Investors | Contact**. It supersedes every earlier recommendation about the public page count and preserves the work rounds two to four delivered.

- `docs/website-consolidation/MASTER-PLAN.md` — the approved direction, the baseline, the stages and the standing constraints.
- `docs/website-consolidation/INVENTORY.md` — every public route, its treatment, and the reconciliation to 41 and 21.
- `docs/website-consolidation/REDIRECTS.md` — the 20 redirects, the legacy rules preserved, and the `/partners` hazard.
- `docs/website-consolidation/CONTENT-OWNERSHIP.md` — where each retired page's content moved.
- `docs/website-consolidation/STATUS.md` and `QA.md` — delivery record and verification.

**Two rules that are easy to break.** `/partners/suppliers` and `/partners/acquisitions` stay live while `/partners` redirects, so the `/partners` rule must be exact-path and never a wildcard. And transfer a page's content before retiring it, recording the destination in `CONTENT-OWNERSHIP.md`.

A fourth round, a targeted refinement, opened on September 10, 2026:

- `docs/website-round-four-plan.md` — the baseline record, the findings retired against the deployed site, the nine changes and their acceptance conditions.
- `docs/website-round-four-evidence.md`, `-acceptance.md`, `-qa.md`, `-handoff.md` — the same companion set, maintained rather than duplicated.

**Two method rules from that round.** Expand accordions, tabs and menus before judging their content: the GLP-1 compatibility answer was wrongly reported missing because it was read collapsed, and it is correct as written. And test the hero with JavaScript disabled before calling an entrance animation a rendering failure.

Two standing rules from that round: write public copy as forward-facing business language rather than as a compliance file, keeping source notes and publication reasoning in these documents; and never publish anything from the confidential annual report or the August 25, 2026 expansion materials beyond what the claim register records, which a canary enforces. This repository is public, so those documents are never quoted here either.

This scoped website workstream supplements the Command Center instructions below. The earlier "sole active workstream" wording refers to the historical Command Center release plan; website work now follows the separate sequence below when explicitly requested. All existing Phase 11 security, data, approval, migration, and release gates remain in force. Website development does not accept a Command Center launch gate.

The website brief updates the earlier public sitemap and page-family order for the approved planning direction. Preserve the red/black/white brand system and original assets. Preserve the existing public website codebase, staff dashboard, authenticated modules, separate public/internal deployment surfaces, and source-system controls.

| Website stage | Deliverable |
|---|---|
| 1 | Baseline audit, source reconciliation, route/action map, and implementation backlog. |
| 2 | Shared public shell, navigation, Home, and About. |
| 3 | Four operating brands, Clinic Solutions, technology/fulfilment, and Shop & Services. |
| 4 | Metabolic Health, eight configurable care-supply pathways, and refills information. |
| 5 | Partners, investors, leadership, news/resources, and supporting policy pages. |
| 6 | Governed content publishing and document delivery. |
| 7 | Validated inquiry capture and Command Center handoffs. |
| 8 | Operating-site integration and commercial measurement. |
| 9 | SEO, accessibility, legacy migration, and release verification. |
| 10 | Authorized public cutover and stabilization. |

**Execute exactly one requested stage per run.** Read its prerequisites and acceptance criteria; finish its work, verification, evidence, commit, push, and review PR; then stop. Do not automatically start the next stage, merge, or deploy. Do not repeat completed Command Center phases.

The four operating destinations are:

- LifeSupply: https://lifesupply.ca/
- Wellmart Medical: https://wellmartmedical.com/
- LifeSupply Clinics: https://www.lifesupplyclinics.com/
- Balkowitsch Worldwide: https://balkowitsch.com/

LifeSupply Clinics is presented as clinic development, construction/fit-outs, and equipment services within verified delivery arrangements; do not imply it is an owned patient-care clinic network. The Canadian storefront roles overlap; clinic-procurement versus home-care emphasis is a recommended marketing direction, not an exclusive customer restriction. Preserve their existing accounts, checkout, currencies, and customer-support boundaries.

Metabolic kits are configurable supply entry points. Distinguish starter equipment, usage-driven consumables, clinic procurement, and proposed contracted services. Pharmacy, compounding, peptide synthesis, research, manufacturing, financing and public-market transactions need individually accurate status. Do not invent availability, clinical claims, financial metrics, completed partnerships, or approvals.

Keep the Vercel public surface database-free, using the current public build contract. Render retains the protected Command Center, database, migrations, workers, operational secrets and internal APIs. Preserve the external login helper. Publish only eligible content through the existing governed model. No operational records or confidential investor documents in public assets or API output.

**First action:** Use `docs/website-development/KICKOFF_PROMPT.md` for Stage 1. The instruction package itself does not implement any website stage. If it has not yet merged, the kickoff explains how to read it from `origin/docs/lifesupply-website-staged-development` while creating the documentation-only Stage 1 branch from current main.

---


**Project:** LifeSupply Command Center  
**Document status:** Current Claude Code project memory and development control file  
**Originally prepared:** May 9, 2026  
**Last updated:** August 4, 2026  
**Primary audience:** Claude Code, Codex, developers, technical leads, product owner

---

## 1. Project Identity

LifeSupply Command Center is a secure, desktop-first web application for management information, operations control, financial reporting, AI-assisted analysis, workflow management, supplier automation, marketing intelligence, investor reporting, and strategic growth execution across the LifeSupply operating platform.

The application is not intended to be a generic dashboard. It is intended to become the internal management control layer for LifeSupply, Wellmart Medical, U.S. operations, supplier relationships, customer reactivation, financial reporting, capital raising, lender reporting, investor communications, and future M&A initiatives.

The system should help management aggregate fragmented business information, understand performance, identify exceptions, assign tasks, produce reports, automate repetitive workflows safely, and use AI to increase management capacity without adding unnecessary operating overhead.

---

## 2. Current Development Control Plan — READ FIRST

Phases 1–10 in the original post-MVP roadmap have been implemented and merged through PR #17. The repository is now a release candidate, but it has **not** yet been declared production-ready.

Before doing any additional development, read:

```text
docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md
```

That document is the active development and launch-control plan as of August 4, 2026. The earlier roadmap remains available at `docs/19_CURRENT_DEVELOPMENT_ROADMAP.md` as historical implementation evidence.

Phase 11 status, evidence, blockers, and sign-off are tracked in:

```text
docs/RELEASE_READINESS_STATUS.md
```

The immediate next phase is:

```text
Phase 11 — Deployment Readiness, Integration Validation, and Controlled Production Launch
```

Run **one Phase 11 work package at a time**. Do not repeat Phases 1–10 unless the product owner explicitly reopens a completed phase.

**Feature freeze: lifted (2026-08-20, `DEC-16`).** Feature development is reopened; new modules and enhancements no longer require a gate justification. This changes *development* scope only. The Phase 11 launch gates in `docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md` §5 remain fully in force: the application is still **not production-ready**, no gate has been accepted, and external write-backs, campaign sends, supplier ordering, investor distribution, and autonomous AI actions stay disabled until their gates are signed. New features widen the surface area that Phase 11C/11D/11E evidence must cover — see `BLK-09`.

**Baseline:** `main` at `6db79b24d88a2a267fae839d9e7f962bfbb68c63` (merge of PR #17), CI run `30952484455` green on both jobs. The repository is a release candidate and is **not** production-ready. Only the product owner records acceptance of a launch gate; Claude Code may propose "Ready for Review" but must never mark a gate accepted, nor describe the application as production-ready.

---

## 3. Operating Context

The LifeSupply platform includes, or may include, the following business areas:

- **LifeSupply.ca** — B2B / institutional / clinic-facing medical supply platform.
- **WellmartMedical.com** — retail / consumer / dropship-focused BigCommerce storefront.
- **LifeSupply U.S. operations** — including Balkowitsch-related U.S. operations and Amazon/e-commerce sales channels where applicable.
- **Supplier network** — including Best Buy Medical and potentially many additional suppliers/distributors.
- **Customer database** — including historical, current, lapsed, B2B, clinic, retail, high-value, and guest checkout customers.
- **Financial reporting layer** — QuickBooks Online and/or controlled QuickBooks exports by entity.
- **Marketing layer** — Mailchimp, customer reactivation, campaign tracking, Google Analytics 4, Search Console, social media planning, and possible future CRM/campaign channels.
- **AI layer** — OpenAI API for summaries, reports, analysis, campaign drafting, product optimization, and management recommendations. (Anthropic was retired on October 27, 2026, `DEC-17`; OpenAI is the only provider.)
- **Automation layer** — browser automation / RPA / Playwright for suppliers that do not provide APIs.

Known working assumptions to validate during implementation:

- WellmartMedical.com is the retail/dropship storefront.
- LifeSupply.ca is the B2B/institutional portal.
- U.S. / Balkowitsch-related operations may be represented as a third BigCommerce store.
- BBM01 / Best Buy Medical may be a primary supplier in the initial retail/dropship workflow.
- BigCommerce is the major e-commerce source system.
- QuickBooks is the accounting source of truth.
- Mailchimp is the current email subscription and campaign system unless replaced or supplemented.
- The Command Center is the normalized management data hub, reporting layer, workflow layer, and AI analysis layer.

---

## 4. Primary Goal

Build a secure, role-based management platform that allows LifeSupply management to:

1. See granular daily operating data.
2. Review financial performance across divisions, stores, entities, geographies, and channels.
3. Track customers, guest buyers, orders, order items, products, suppliers, margins, fulfillments, refunds, and exceptions.
4. Improve product/catalog quality and marketing execution.
5. Reactivate customers and manage B2B/institutional accounts in a compliant, segmented, approval-based manner.
6. Automate repetitive order, supplier, and reporting workflows where appropriate.
7. Generate management, board, investor, and lender-ready reports.
8. Use the OpenAI API to analyze data, summarize performance, draft reports, and recommend actions.
9. Support future capital raising, acquisitions, investor relations, and M&A opportunity tracking.

---

## 5. Required Stack — Default Technical Direction

Use this stack unless the product owner explicitly changes direction:

- **Framework:** Next.js / React / TypeScript
- **Styling:** Tailwind CSS
- **UI components:** shadcn/ui / internal component library
- **Database:** PostgreSQL
- **ORM:** Prisma
- **Authentication:** Auth.js / NextAuth as currently implemented
- **Background jobs:** Inngest and worker process as currently implemented
- **Browser automation:** Playwright
- **AI APIs:** OpenAI API through secure server-side wrappers (the only provider since October 27, 2026)
- **Reporting:** Server-side PDF generation plus CSV/XLSX exports
- **File storage:** Add cloud storage such as S3, Cloudflare R2, Supabase Storage, or equivalent when durable evidence/report storage is needed
- **Hosting:** Render is currently preferred for web + database + cron + worker because Playwright and long-running jobs fit better there; Vercel remains an alternate for web-only deployment
- **Observability:** Structured logs, sync logs, audit logs, exceptions, and future error tracking

---

## 6. Required Documents to Read First

Before making architecture or implementation decisions, read the documents relevant to the requested phase.

Always read:

1. `CLAUDE.md`
2. `docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md`
3. `docs/RELEASE_READINESS_STATUS.md`
4. `docs/19_CURRENT_DEVELOPMENT_ROADMAP.md` when historical implementation context is relevant

For foundational context, read as needed:

1. `docs/01_PROJECT_OVERVIEW.md`
2. `docs/02_PRODUCT_REQUIREMENTS_DOCUMENT.md`
3. `docs/03_TECHNICAL_ARCHITECTURE.md`
4. `docs/04_DATABASE_SCHEMA.md`
5. `docs/05_INTEGRATION_MAP.md`
6. `docs/06_SECURITY_AND_PERMISSIONS.md`
7. `docs/07_MVP_IMPLEMENTATION_PLAN.md`
8. `docs/08_UI_UX_SPECIFICATION.md`

For post-MVP work, read the relevant Batch 2 document before coding:

1. `docs/09_AI_FEATURES_AND_GUARDRAILS.md`
2. `docs/10_BROWSER_AUTOMATION_AND_SUPPLIER_WORKFLOWS.md`
3. `docs/11_REPORTING_REQUIREMENTS.md`
4. `docs/12_FINANCIAL_MANAGEMENT_REQUIREMENTS.md`
5. `docs/13_DATA_GOVERNANCE_AND_AUDIT_LOGGING.md`
6. `docs/14_DEVELOPMENT_STANDARDS.md`
7. `docs/15_TESTING_AND_QA_PLAN.md`
8. `docs/16_DEPLOYMENT_AND_ENVIRONMENT.md`
9. `docs/17_PHASE_2_AUTOMATION_PLAN.md`
10. `docs/18_PHASE_3_STRATEGIC_GROWTH_PLAN.md`

Do not proceed with major code generation until the relevant documents have been reviewed and summarized.

---

## 7. Current Codebase Status Summary

As of August 4, 2026, the app is best described as a **release candidate entering controlled deployment-readiness validation**.

Already built in meaningful form:

- Authentication and role-based access.
- Permission-gated application shell and navigation.
- Executive Dashboard.
- Operations Control Center.
- Customers module.
- Orders module.
- Products & Catalog module.
- Suppliers module.
- Financial dashboards, budgets, adjustments, and monthly close workflows.
- Marketing dashboard and reactivation scoring.
- AI Analyst and AI briefing/drafting services.
- Reports module.
- Tasks and Approvals modules.
- Investor Relations, Capital Raises, Investor Updates.
- M&A / Opportunities and diligence tracking.
- Automation Center.
- BigCommerce full/incremental customer sync foundation.
- BigCommerce full/incremental order header sync foundation.
- Inngest worker code.
- BigCommerce enriched customer CSV export.
- Supplier automation prototype/read-only foundation.
- Audit logs, feature flags, and kill switches.
- CI, Docker, Render, and Vercel configuration.

The active gaps are deployment-readiness gaps rather than missing strategic modules:

- Production-like staging infrastructure and repeatable release pipeline.
- Security, privacy, authentication, and role-boundary verification.
- Live read-only integration certification for BigCommerce, Mailchimp, QuickBooks, GA4, and approved supplier portals.
- Source-system reconciliation using representative operating data.
- Migration rehearsal, performance testing, monitoring, backup restoration, rollback, and disaster-recovery evidence.
- Business-user acceptance testing, operating ownership, training, and controlled production cutover.
- A two-week stabilization period before enabling any broader production scope.

Use `docs/20_PHASE_11_DEPLOYMENT_READINESS_PLAN.md` for the complete active breakdown.

---

## 8. Development Rules

### General

- Build incrementally.
- Prefer working, tested, narrow slices over broad unfinished scaffolding.
- Run only the requested phase unless the product owner explicitly changes scope.
- Keep architecture modular so later integrations and automation can be added without rewriting the application.
- Use clear naming that reflects the business domain: divisions, stores, customers, products, suppliers, orders, financial periods, campaigns, opportunities, tasks, reports.
- Do not add new modules merely because they were mentioned in the original vision; first complete the current data foundation and phase sequence.

### Branch and git workflow

For each phase:

1. Start from current `main`.
2. Create a dedicated branch.
3. Use a clear branch name, for example `claude/phase-01-worker-production`.
4. Commit only phase-related changes.
5. Push the branch to GitHub.
6. Open a pull request if possible, or report branch and commit SHA for manual review.

Do not edit multiple unrelated areas in the same phase. Do not let two agents edit the same branch or same files concurrently.

### Verification

For code phases, run:

```sh
pnpm typecheck
pnpm lint
pnpm format:check
pnpm test
pnpm build
```

If a command fails, fix the failure within the phase scope. If the fix is out of scope, stop and report the blocker clearly.

### Security

- Never hardcode API keys.
- Never commit `.env` files containing real credentials.
- Store API credentials using environment variables or encrypted vault support.
- Protect all API routes server-side.
- Enforce role-based permissions on both UI and API layers.
- Log sensitive actions.
- Use approval workflows for destructive or external actions.

### Financial data

- Treat QuickBooks as the accounting source of truth.
- Treat the Command Center as the management reporting, analytics, normalization, and workflow layer.
- Do not create accounting entries or alter QuickBooks records without explicit approval workflows.
- Support imports from QuickBooks exports where direct API access is not yet configured.
- Preserve source references, import timestamps, and versioning for financial data.

### E-commerce data

- Treat BigCommerce as the source of truth for store orders, products, categories, pricing, customer records, and fulfillment states.
- Normalize BigCommerce data into the Command Center database for reporting, workflows, analysis, and AI use.
- Do not push product, price, customer, or fulfillment updates back to BigCommerce without approval controls, FeatureFlag gating, and audit logs.
- An incremental sync's window starts at that entity's own last successful run (2026-12-09, DAT-01a): `src/server/integrations/bigcommerce/sync/sync-watermark.ts` reads the latest successful `IntegrationSyncLog` of the same entity and uses its `startedAt`; the connection's `lastSuccessfulSyncAt` is display and fallback only. Before this, all three entities shared that one field, so daily product incrementals shrank the customers and orders windows to hours and most new accounts were never read.
- A product the store no longer lists is retired, never deleted (2026-11-11): `src/server/services/products/store-removal.ts` is the only module that sets a product's `deletedAt`, on the store's own word (a 404 on the publish read, or absence from a complete full catalogue walk under the guards in `catalog-retirement.ts`). The row keeps its orders, logs and projects; it leaves the lists and every publish target, and its Product Studio projects leave every status view for a "Removed from store" pill of their own. The incremental sync cannot see deletions; a full walk from the Products page does, and `pnpm catalog:retire-removed` clears a backlog by re-reading each refused product from the store. `docs/27_PRODUCT_STUDIO.md` §5.5.1.
- An order the store no longer has is retired, never deleted (2026-12-11, DAT-01q, owner decision DAT-POL-9): `src/server/services/orders/order-retirement.ts` is the only module that sets an order's `deletedAt`, and only when the order is absent from its store's latest successful full walk and its own store answers 404 to a single-order read now. The row keeps its items, shipments and customer link and leaves every list, count and figure: Prisma reads spread `LIVE_ORDER_WHERE` (the sale rule's `SALE_ORDER_WHERE` carries it), raw SQL filters `o."deletedAt" IS NULL`, and `live-order-reads.test.ts` fails a file that reads orders without it. On orders an ORDER BY must NOT name `deletedAt` first, the opposite of the products and customers rule: no order index leads with `deletedAt`, and the `orderDate` indexes serve sorts with a residual `IS NULL` filter. A detail page still opens, with a "Removed from store" notice; the order sync clears the mark if the store returns the order again. `pnpm orders:retire-unreturned`, dry run by default; `docs/OPS_RUNBOOK.md` has the run.
- Every order-derived figure (customer lifetime value and order count, sales revenue, reconciliation "sales" rows) counts an order through `src/server/services/orders/sale-rule.ts` and nothing else: cancelled, refunded, declined and fully refunded orders are not sales. Customer lifetime figures are recomputed from the Order table at the end of every order sync, never from a separate walk. `docs/42_ORDER_KPI_AUDIT_AGAINST_BIGCOMMERCE.md` records the audit, the figures and the open decisions (dashboard leaderboard rule, "Incomplete" orders, seed customers in production).
- `Order.channelId` is the BigCommerce channel the order was placed on (2026-12-10, DAT-01g): written by the order sync and by `pnpm orders:backfill-channel` from the stored payload, never guessed. The sale rule does not read it until the owner decides DAT-POL-8 (docs/42 §7 D-4); until then an order from any channel counts as the rule says, so no Catalyst test order may be placed on a live store.
- Every BigCommerce record is keyed by its store (2026-12-10, DAT-01j): BigCommerce ids repeat across stores, so customers, categories, products and orders are unique on `(storeId, sourceSystem, sourceId)` and variants, items and shipments on their parent row. Never look up or upsert a BigCommerce record by `(sourceSystem, sourceId)` alone; `store-scoped-keys.test.ts` pins it. Before the fix the two stores overwrote each other's rows and six LifeSupply.ca listings received another product's content, so a Product Studio publish now refuses a listing whose live name does not match the name the project recorded (`listing-identity.ts`).
- Store prices from a supplier's cost sheet go through Supplier price updates (2026-12-17): Products → Pricing → Supplier price updates takes the sheet and a multiplier per store, matches lines to live listings by SKU within the store, and stores a draft of proposed regular prices for review and approval. Stage 1 changes no price anywhere: `src/server/services/pricing/supplier-price-update/` imports no BigCommerce client and writes only its own two tables, and a test fails if that changes. Sending approved prices to a store is stage 2 (owner go-ahead 2026-12-17, `docs/46_SUPPLIER_PRICE_UPDATE.md` §5.1): `src/server/services/pricing/supplier-price-send/send.ts` is the only module that sets a listing's regular price, through `integrations/bigcommerce/regular-price-write.ts`, which can send `price` and nothing else. It runs in batches a person starts, reads each listing first, skips a listing on sale (owner decision), refuses a SKU that differs from the one reviewed, logs the old price before each request, re-reads the flags and the update's status before every write so the kill switch stops a running batch, and can put a sent price back while the store still shows it (also after the update is cancelled). It needs `pricing.supplier_price_writes` (off by default, in the kill-switch set, the owner's switch), `pricing.intelligence`, `external.writebacks` and the `pricing.writeback_bigcommerce` permission. A send also needs an approved `Approval` row of type `supplier_price_send` for that update (`supplier-price-send/approval.ts`; owner decision 2026-12-18: required, and the update's approver may give it); a rollback needs none. **The flag stays off: the owner decided on 2026-12-18 that no live trial runs yet** (docs/46 §5.1): three reviews judged the code fit for a supervised trial of a ten-line update under the operator rules in §5.2, once those rules were corrected, and for nothing larger. Retries are taken in rotation (least recently tried first), which is what allows the page's batches of 50 and 200; those sizes are for after the trial. Owner decision 2026-12-27: the send may also run in the background when a person starts it (docs/46 §5.3): `supplier-price-send/run.ts` works an update through by calling the same batch functions, and `inngest/functions/pricing/supplier-price-send-run.ts` is the only background function that may reach a price write, with one event trigger, no schedule and no retries; tests name it. Never merge to `main` while a run is going (a deploy restarts the worker); check `supplier_price_send_runs` for a live run before a merge, as for a long sync. Hiding listings the supplier no longer lists is stage 2's second part (docs/46 §5.4): `supplier-listing-archive/archive.ts` is the only module that changes a listing's visibility or purchasability, through `integrations/bigcommerce/listing-visibility-write.ts`, which can send `is_visible` and `availability` and nothing else and deletes nothing. It takes only lines a person marked to archive in an approved update, whole products without options only, in batches a person presses (no background function), writes how the store showed the listing before each request, and can put each back. It needs its own flag `pricing.supplier_listing_archive` (off by default, in the kill-switch set, the owner's switch; the price switch does not cover it), its own approved `Approval` row of type `supplier_listing_archive`, and the same permission. **That flag stays off until the owner turns it on.** Creating the supplier's new products is stage 2's third part (docs/46 §5.5): `supplier-product-create/create.ts` is the only module that creates a listing, through `integrations/bigcommerce/product-create-write.ts`, which can make one request, a POST to the product collection, for a product that is always hidden and not purchasable and carries its name, SKU, regular price, supplier marker, cost, barcode, the supplier's own description as escaped paragraphs and one category by the store's own id (owner decisions 2026-12-28: the store category that best matches the supplier's, else the store's "Unassigned"; `chooseCategory` in `rules.ts`) and nothing else; it names no existing product and deletes nothing. A sheet SKU is also recognised under the forms a store may write it in (2026-12-28, docs/46 §5.5.2: `src/lib/sku-match.ts`, letters and digits alone, and the store's "A3M" for the sheet's "3M"): the first live update created 304 duplicates of listings the stores had. Such a line is a price change held for a person, never a new product; the listing is never raised as off the list or hidden; and nothing is created or filed beside it. The duplicates that update created are removed by `pnpm pricing:remove-duplicate-drafts` (docs/46 §5.5.3; `supplier-duplicate-drafts/remove.ts`, the only module that deletes a listing, through `integrations/bigcommerce/product-draft-delete.ts`): a repair run from a script by a named person, dry run by default, which deletes only a hidden draft this feature created beside a twin listing the store still has; nothing else may delete a listing, and no page, worker or schedule may name it. A hidden listing a Product Studio project has published to can be made visible and purchasable from the project's publish panel (owner instruction 2026-12-29, docs/27 §5.5.2): `product-studio/make-visible.ts` uses the visibility writer to ask for "visible and available" and nothing else, can never hide, reads the listing first and refuses another SKU, and needs the publish flags and permission; weight is not checked, by the owner's instruction. Since 2026-12-31 an unattended run whose creator ticked "Make new products visible" calls it too, through `autopilot-visibility.ts` only, and only for a fully approved product with one of its own images on the listing, never a listing the supplier archive hid or one shown before (docs/27 §5.5.2). The publish permission (`products.approve_bigcommerce_update`) is held by Super Admin and the Admin role (owner decision 2026-12-31, docs/06 §4.6.1), created in production by `pnpm auth:create-admin-role`. A Product Studio project can also send its approved content to the same product on another store (owner instruction 2026-12-29, docs/27 §2.5.3): `publishToTwinListing` in `product-studio/publish.ts` adds the compositions published to the main listing, the store photos kept for the product and the description to a listing linked in `product_studio_listings`, only after an Admin or Super Admin approves the same content there, under the publish switches and permission; it never changes a price, name, SKU, stock, visibility or thumbnail. The backlog of such copies is sent in batches of up to ten an Admin or Super Admin presses at `/products/studio/copy-to-store` (`copyTwinBacklog`, 2026-12-30); a batch runs in the web process, so never merge to `main` while one is running: a `product_studio.twin_backlog_batch_started` audit row in the last fifteen minutes with no `product_studio.twin_backlog_batch` row for the same store after it means one is. Products created before a category was sent are given one by `supplier-product-filing/file.ts` (docs/46 §5.5.1), the only module that sets a listing's categories, through `integrations/bigcommerce/product-category-write.ts`, which can send one category id and nothing else: it reads each product first and leaves alone any that has a category or is no longer the hidden draft that was created, in batches a person presses, under the create switch and the create approval. Each created product is listed in Product Studio under "New from supplier" until a project is opened for it (`product-studio/supplier-new-products.ts`, reads only). It takes only lines a person marked to add in an approved update, asks the store itself what it holds under the SKU before each one (`new-listing-read.ts`, reads only) and creates nothing under a SKU the store has, writes what it asks for before each request, and has no undo: a draft created by mistake is removed by a person in BigCommerce. Batches a person presses, no background function. It needs its own flag `pricing.supplier_product_create` (off by default, in the kill-switch set, the owner's switch; the price and archive switches do not cover it), its own approved `Approval` row of type `supplier_product_create`, and the same permission. **That flag stays off until the owner turns it on.** What an update has done in a store is shown on its progress page (`/products/pricing/supplier-progress/{id}`, docs/46 §5.6), which only reads; its verification check (`supplier-update-verify/`) samples up to 100 lines, reads each listing from the store with GET requests only, and writes only `supplier_update_verifications`. It needs `pricing.run_checks` and `pricing.intelligence` and no write switch, and must never gain a writer: tests name its imports. Never commit a supplier's sheet or its costs: the repository is public. A sheet ticked as the supplier's full catalogue also raises new products and the supplier's listings that are off the list (§7): a listing is taken for a supplier's only by its marker, `Product.supplierTag`, which the product sync fills from the store's Bin Picking Number (`BBM01`, `BBM01-No Image`, other suppliers' names); a listing marked for another supplier or unmarked is never raised as missing. BBM, BB, BBM01 and the like all mean Best Buy Medical (owner, 2026-12-17), and are the markers used when that supplier is chosen and none is typed (`KNOWN_SUPPLIER_MARKERS`). The supplier's heavy-item fee is added to cost before the multiplier (owner decision, 2026-12-17). A new product's line keeps the headed columns of the supplier's sheet as ordered pairs (`sheetDetails`, bounded: §7.6.1 lists the cuts), and a listing the store already has carries a proposed price and nothing else to change (owner rule, 2026-12-17, §7.6.1): any later store write must hold to both.
- An order whose registered customer was not yet synced is stored with `customerId = null` and is not revisited by an incremental (2026-12-09, DAT-01a2). After a customers full sync, `pnpm orders:relink-customers` links those orders by store and BigCommerce customer id from the stored payload, dry run by default, through `src/server/services/data-quality/relink-order-customers.ts` only; it never relinks guest orders and never reads the store. `docs/OPS_RUNBOOK.md` has the run order.

### Clinic supply accounts

- Clinic supply lists and reorder drafts (2026-12-28, CLN-02a, `docs/90-day-program/work-packages/CLN-02.md`) are requests kept inside the Command Center. `src/server/services/clinic/` and `src/app/(dashboard)/clinic/` import no integration, model client, mail service, background function or feature flag, and read or write no order, shipment or customer row; an approved draft is a reviewed request and a person places any order on the storefront. Clinic accounts are tenants: `clinic.access` is only the door, and every read and write is scoped by membership rows in `access.ts` (a record of another account answers as "not found"), so never read a clinic table from a page or an action directly. The submitter of a draft can never decide it; that check lives in the approvals service. The module holds nothing about the people a clinic looks after: no such field, label or free text, and a test reads the module, the models and the migration for it. It is closed in production: no role there holds a `clinic.*` permission and no account exists; granting one, creating a real clinic account, or running `pnpm clinic:seed-synthetic` anywhere but a local database is the owner's decision (CLN-GO). Tests in `clinic.test.ts` hold each of these.

### Supplier automation

- Begin with human-in-the-loop automation.
- Do not place supplier orders fully autonomously until the workflow has passed staged testing and management approval.
- For supplier portals, implement secure credential handling, robust logging, screenshots/evidence capture, and exception handling.
- Pause workflows when price, stock, SKU, address, tax, shipping, or product data does not match expectations.

### AI usage

- AI may summarize, classify, draft, recommend, analyze, and explain.
- AI must not execute sensitive actions without approval.
- AI must not send customer communications, alter product prices, place supplier orders, update financial records, or export/distribute sensitive data unless an approved workflow permits it.
- Log AI prompts, outputs, model used, user, timestamp, source data references, and approval status where relevant.
- Clearly distinguish facts, assumptions, limitations, and recommendations in AI-generated management content.
- Use server-side model wrappers. Do not expose the OpenAI API key in client-side code.
- Every OpenAI client comes from `getOpenAiClient()` with a feature attribution (2026-11-03). It checks the daily budgets set in Admin → AI Settings before returning and meters every billable call into the `AiUsageEvent` ledger. Only the model listing opts out with `{ metered: false }`. Never construct an OpenAI client directly. The assistant drawer (page-aware text, live voice on OpenAI GPT-Live, page registrations and `draft_task`) is built; `docs/43_AI_ASSISTANT_DRAWER.md` records its stages (0 to 4 delivered November 6, 2026) and §11 the owner's two switches. The live voice flag `ai.live_voice` and the daily caps ($50 everyone, $10 a person) were turned on at the owner's instruction on November 8, 2026 (§11.5); the flag is in the kill-switch set. The switches belong to the owner: change them only on the owner's instruction, through Admin → Feature Flags and Admin → AI Settings, or `pnpm ai:live-voice` run as a one-off Render job when the owner is not at the keyboard, never by writing to the database directly.

### Page load performance

- The production database is half a CPU with 1 GB of memory (raised by the owner on 2026-12-28 from a tenth of a CPU and 256 MB, `docs/44_PAGE_LOAD_PERFORMANCE.md` §2.1) and holds 2.5 GB, so a whole-table scan still costs a fifth of a second or more and seconds cold, and concurrent heavy queries still slow each other. Figures that are the same for every reader (the dashboard, totals, pill counts, the sales index) are shared through `src/server/cache/ttl-cache.ts`, warmed in sequence at process start in `src/instrumentation.ts`, and refreshed in the background with heavy queries one after another; list rows themselves are always read live. Every ORDER BY on a soft-deleted table names `deletedAt` first, or its index cannot serve the sort. Measure with Render's request logs and `EXPLAIN (ANALYZE, BUFFERS)` on production before changing a query; `docs/44_PAGE_LOAD_PERFORMANCE.md` records the measurements, the rules and the open items (2026-11-05).

---

## 9. Active Phase Sequence

Phases 1–10 in `docs/19_CURRENT_DEVELOPMENT_ROADMAP.md` are code-complete and merged. They are retained as historical implementation evidence and must not be rerun by default.

The sole active workstream is **Phase 11 — Deployment Readiness, Integration Validation, and Controlled Production Launch**:

1. **Phase 11A — Baseline freeze and development-control update**
2. **Phase 11B — Staging infrastructure and release pipeline**
3. **Phase 11C — Security, privacy, and permissions verification**
4. **Phase 11D — Integration certification and data reconciliation**
5. **Phase 11E — Reliability, performance, backup, and disaster recovery**
6. **Phase 11F — User acceptance, training, and operating model**
7. **Phase 11G — Controlled production cutover and stabilization**

Non-negotiable execution reminders:

- Run one work package at a time.
- Keep external write-backs, distributions, campaign sends, supplier ordering, and autonomous AI actions disabled.
- Require evidence for every launch gate.
- Do not declare production readiness until security, reconciliation, recovery, UAT, and cutover gates are signed.
- New strategic modules are permitted again since `DEC-16` (2026-08-20). Adding one does **not** relax any launch gate, and widens the evidence scope for 11C/11D/11E (`BLK-09`).

### Release branch and tag convention

Defined in `docs/RELEASE_READINESS_STATUS.md` §4 and not yet exercised — no release branch has been cut and no tag exists.

- Work packages branch as `agent/*` or `claude/*`, one package per branch.
- Staging releases cut `release/phase-11-staging` and tag `v0.9.N-staging`.
- `release/phase-11-production` and `v1.0.0` are reserved for after the launch gates are accepted.
- A `-staging` tag never implies production readiness.

---

## 10. Original MVP Definition

The MVP was successful when the application could:

- Authenticate users.
- Enforce role-based access.
- Present a professional desktop dashboard.
- Store normalized records for divisions, stores, customers, products, orders, suppliers, financial summaries, campaigns, tasks, reports, and integration logs.
- Display executive-level operating and financial KPIs.
- Connect to BigCommerce or ingest representative BigCommerce exports.
- Connect to QuickBooks or ingest controlled QuickBooks exports.
- Display Mailchimp/customer reactivation and GA4 analytics placeholders or initial data.
- Generate a daily AI management briefing from available internal data.
- Create and assign tasks linked to operating exceptions.
- Export a basic management report.

The repository has moved beyond this MVP definition. Current work must follow the active Phase 11 plan.

---

## 11. Non-Negotiable Principles

- Security first.
- Financial data integrity first.
- Customer privacy and consent first.
- Human approval before external action.
- Audit logs for material actions.
- Modular architecture.
- Source-of-truth clarity.
- Practical management usefulness over unnecessary technical complexity.
- Desktop-first UI.
- AI-assisted, not AI-controlled.
- Data reconciliation before automation.
- Build for future capital raising, M&A, and shareholder value reporting, but do not overbuild strategic features before operating data is trusted.

---

## 12. Source-of-Truth Map

| Domain | Source of Truth | Command Center role |
|---|---|---|
| Accounting / financial records | **QuickBooks Online** | Import/sync, normalize, summarize, comment, version |
| E-commerce customers / orders / products | **BigCommerce** | Import/sync, monitor, exception-tag, route to workflows |
| Email subscription + campaign metrics | **Mailchimp** | Import/sync, segment, suppress, draft, approval-gate sends |
| Website analytics | **GA4** | Import/sync, dashboard, attribute |
| Supplier prices + stock + portal data | **Supplier portals** | Capture snapshots via human-in-the-loop automation |
| Tasks, approvals, exceptions, AI outputs, reports | **Command Center** | Primary source |
| Investors, opportunities, M&A targets | **Command Center** | Primary source unless replaced by external CRM |

Never write back to a source-of-truth system without an Approval row, relevant FeatureFlag enabled, server-side permission check, and audit log entry.

---

## 13. Phase Completion Report Format

At the end of every phase, report:

```text
Phase completed: <phase name>
Branch: <branch name>
Commit(s): <commit SHA(s)>
Pushed: yes/no
Pull request: <URL or n/a>

Summary:
- <what changed>
- <what changed>
- <what changed>

Files changed:
- <path> — <why>
- <path> — <why>

Verification:
- pnpm typecheck: pass/fail/not run
- pnpm lint: pass/fail/not run
- pnpm format:check: pass/fail/not run
- pnpm test: pass/fail/not run
- pnpm build: pass/fail/not run

Manual steps required:
- <step>
- <step>

Risks / follow-ups:
- <item>
- <item>

Recommended next phase:
- <phase number and name>
```

If a phase cannot be completed, stop and report the blocker rather than expanding scope.
