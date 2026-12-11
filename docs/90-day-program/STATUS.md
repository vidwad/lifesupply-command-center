# LifeSupply 90-Day Program — Working Status and Decision Register

**Status:** STA-00 COMMISSIONING IN PROGRESS (December 9–10, 2026). Baseline verified, three read-only specialist reviews returned, independent release reviews returned for every increment, three DAT-01 increments built (one merged). Nothing is operational, measured or accepted under this program.  
**Program:** December 2026–February 2027 (13-wave-week planning window; closeout can extend to early March).  
**Authoritative execution plan:** docs/45_90_DAY_MULTI_AGENT_EXECUTION_PLAN.md  
**Source roadmap:** LifeSupply 90-Day Technology Development and Deployment Roadmap, December 2026, provided to the program owner as a DOCX outside this repository.  
**Baseline re-checked at STA-00 on 2026-12-09:** main `f799812e986fa4121c4fa790a7159ef1b6b2d47a`, deployed on Render web and worker and on the Vercel corporate site (STA-00_CURRENT_STATE.md). Planning PR #290 had not merged at commissioning; its files were read from `claude/90-day-multi-agent-roadmap`. #290 merged as `a812892` on December 10, 2026; these records were rebased onto main and moved to PR #298.

## 1. Status definitions

PLANNED / IN DEVELOPMENT / IMPLEMENTED / DEPLOYED / PILOT VERIFIED / OPERATIONAL / MEASURED / BLOCKED / DEFERRED / ACCEPTED. Definitions are in docs/45 §0.4. A merged PR is not proof of live activation.

## 2. Commissioning documents (STA-00)

| Document | Content |
| --- | --- |
| STA-00_CURRENT_STATE.md | Verified code, CI, deploy, flag, integration, data-coverage and surface facts with dates |
| OWNERSHIP_MATRIX.md | Lane file ownership, shared contracts, what can run in parallel |
| CATALYST_ARCHITECTURE_DECISION.md | ARCH-01 options A/B/C, recommendation A, eight owner decisions |
| DATA_KPI_GAP_REGISTER.md | KPI classification, seven defects, DAT-POL-1 to DAT-POL-9 |
| work-packages/COM-01.md, DAT-01.md, MKT-01.md | First three briefs on the template |

## 3. Current program state

| Work package | Priority | Target wave | Status | Owner/agent | Dependency | PR/evidence | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| STA-00 baseline and commissioning | P0 | 0–1 | IN DEVELOPMENT | Lead + commerce, data, growth, release-review agents (read-only) | Plan PR #290 merged `a812892` | Commissioning PR #298 (replaces #292); release review returned Dec 9 | No external effects |
| ARCH-01 Catalyst topology/hosting/channel | P0 | 1 | BLOCKED | Commerce + Product Owner | Owner decisions 1–8 in CATALYST_ARCHITECTURE_DECISION.md §7 | Decision paper | Owner confirms architecture |
| COM-01 protected Catalyst preview | P0 | 1–2 | BLOCKED beyond fixture shell | Commerce | ARCH-01 decisions 1–3 | work-packages/COM-01.md | No primary domain change |
| COM-02 catalog/search/PDP/cart | P0 | 2–3 | PLANNED | Commerce | COM-01 | TBD | Read/preview first |
| COM-03 checkout/accounts | P0 | 3–4 | PLANNED | Commerce | COM-02 | TBD | Authorized test transaction only |
| COM-04 release candidate/UAT | P0 | 4–5 | PLANNED | Commerce + QA | COM-03 | TBD | Named go/no-go |
| COM-05 optional live commerce cutover | P0 | 6 | BLOCKED | Product Owner + Commerce | COM-04 + COM-GO | TBD | Explicit cutover authorization |
| DAT-01 data/KPI reconciliation | P0 | 1–3 | IN DEVELOPMENT: DAT-01a DEPLOYED (PR #291 merged `efb9836`, live 02:13 UTC December 10); DAT-01a2 DEPLOYED (PR #293 merged `1739214`, live December 10 00:10 UTC; the production run is the owner's); DAT-01b DEPLOYED (PR #294 merged `f699200`, live 00:20 UTC, scorecard warm-up logged, health ok; not yet read against production data); DAT-01e DEPLOYED (PR #295 merged `d433def`, live 01:00 UTC) and DAT-01f DEPLOYED (PR #296 merged `e3a453e`, live 01:15 UTC), both reviewed GO before merge; DAT-01g DEPLOYED (PR #297 merged `6855bd3`, live 02:19 UTC, column and index confirmed on production; backfill not yet run); DAT-01h DEPLOYED (PR #305 merged `37d850f`, `(storeId, orderDate)` index live 04:39 UTC; cohort query 3.6 s → 3.2 s cold, heap reads now the limit); DAT-01i to DAT-01o and DAT-01c DEPLOYED December 10 to 11; DAT-01j repair complete December 11 with zero failed records, September and October 2026 reconciled per store (material discrepancies 30 to 8, docs/42 §8); DAT-01p DEPLOYED (PR #325 merged `f82dfde`); DAT-01t DEPLOYED (PR #331 merged `25a7767`; read-only survey run December 11, all 705 gone); DAT-01r DEPLOYED (PR #328 merged `026616c`); DAT-01s DEPLOYED (PR #329 merged `18165cf`, migration 02:30 UTC); first nightly runs December 11 all six succeeded with zero failed records; LifeSupply.ca October refunds gap closed after the nightly orders run, every October month-level figure matches for both stores; DAT-01q BLOCKED (DAT-POL-9); Mailchimp member sync not run (connection not configured in production) | Lead, then Data | DAT-POL-1 to -7 for later increments | work-packages/DAT-01.md; each PR carries its own check table and review outcome | DAT-POL decisions |
| RPT-01 management reporting v1 | P0 | 2–4 | IN DEVELOPMENT: RPT-01a contract done; RPT-01b DEPLOYED (PR #299 merged `6cb7c7c`, December 10; UTC months provisionally, lead decision RPT-LEAD-1); RPT-01c DEPLOYED (PR #302 merged `86464d8`, live 03:57 UTC, health ok; filing, PDF and XLSX; RPT-DEC-2 applied provisionally by the lead); RPT-01d DEPLOYED (PR #327 merged `4177521`, live 02:06 UTC December 11; every store pack checks itself against the latest reconciliation) | Lead (contract, RPT-01b), then Data | DAT-POL-5 to switch the timezone; DAT-POL-2/3/6/8 and RPT-DEC-1/2/3 for the rows they govern | work-packages/RPT-01.md; docs/44 §5 plans (orders pass 81 ms, category walk 615 ms) | KPI review; DAT-POL-5; RPT-DEC-1 |
| MKT-01 eligible lifecycle cohorts | P1 | 2–3 | DEPLOYED (PR #300 merged `8edaf44`, live 03:30 UTC December 10, health ok; growth specialist in its own worktree, reviewed GO, lead-verified at 390 px; not read against production data) | Growth | consent source for any non-zero eligible count | work-packages/MKT-01.md; docs/44 §5 plans | No send; MKT-CONSENT and GATE-08 below |
| MKT-02 campaign/replenishment drafts | P1 | 3–4 | IN DEVELOPMENT: MKT-02a offline draft preview DEPLOYED (PR #309 merged `0e270cc`, live 05:30 UTC December 10, health ok; reviewed GO; lead-verified at 390 px with a due fixture); nothing stored, approved, sent or exported | Growth | MKT-CONSENT, GATE-08 for MKT-02b; MKT-GO for any send | work-packages/MKT-02.md | Human approval; 0 eligible until MKT-CONSENT |
| MKT-03 optional actual campaign | P2 | 5–6 | BLOCKED | Business Owner | MKT-GO | TBD | Explicit recipient/content/send authorization |
| CAT-01 product-listing uplift pilot | P1 | 2–5 | IN DEVELOPMENT: CAT-01a read-only candidate queue DEPLOYED (PR #303 merged `bec72a9`, live 04:33 UTC, health ok; catalog specialist in its own worktree; reviewed GO; lead's production EXPLAIN 3.7 s cold, 390 px check passed; not read against production data). Nothing generated or published | Catalog | CAT-GO for any pilot or publish mode | work-packages/CAT-01.md; docs/44 §5 | 20-SKU indicative cohort only; GOV-FLAGS risk: `product_studio.publish` is on while CAT-GO is not authorised, and the queue links to project pages where publishing is possible |
| PRC-01 cost/price/inventory worksheet | P1 | 3–5 | BLOCKED | Catalog | DAT-POL-6 cost source (0 costed lines) | Gap register §1 | 6–9 SKU pilot, no purchasing/writeback |
| ANL-01/02 item-level funnel | P1 | 3–5 | IN DEVELOPMENT: ANL-01a event dictionary and analysis contract written (PR #314 merged `7f4cf46`, December 10, 2026); ANL-01b reconciliation query and labels built December 11 (read-only, no caller until ANL-02; `order_source` rule corrected: mobile storefront orders are not offline) | Data + Commerce | GA4 credentials and a GA4 test property (DAT-POL-7); ARCH-01/COM-01 for the storefront; ANL-DEC-1 to -4 | work-packages/ANL-01.md | Privacy/consent; nothing tagged until the decisions |
| CLN-01/02 clinic reorder prototype | P1 | 4–6 | PLANNED: CLN-01 journey, permission and data contract written (PR #313 merged `56b6177`, December 10, 2026); a proposal until walked with one real clinic buyer | Clinic/ops | CLN-GO and CLN-D-1 to -7; then a lead schema stage (permission keys, approval type, clinic tables) before CLN-02 | work-packages/CLN-01.md | No external order; synthetic data only |
| OPS-01/02 staff service exceptions | P1 | 4–6 | IN DEVELOPMENT: OPS-01a worklist, next action, draft update and audited task assignment DEPLOYED (PR #310 merged `9ec792d`, live on Render web at about 06:05 UTC December 10, health ok); clinic/ops specialist in its own worktree; reviewed GO with fixes applied; lead's production EXPLAIN 218 ms; 390 px check passed; no operator has used it yet | Clinic/ops | Owner items: Incomplete listing, payment-review threshold, apology ban in drafts | work-packages/OPS-01.md | Draft customer updates |
| AI-01 source-aware commercial assistant | P1 | 4–6 | IN DEVELOPMENT: AI-01a four read-only tools (commercial pack, data-quality scorecard, lifecycle cohorts, candidate queue) DEPLOYED (PR #306 merged `2aa7237`, live 05:05 UTC); AI-01b source citations and freshness warnings DEPLOYED (PR #308 merged `9a152f6`, live 05:20 UTC); both reviewed GO with findings applied; the live question and injection tests of docs/45 §5.13 remain the owner's acceptance | Lead + data | Existing permissions | PR #306; docs/43 §4.3b | No autonomous external actions; the live question and prompt-injection tests (docs/45 §5.13) are the owner's acceptance |
| GOV-01 release/security/monitoring | P0 | Every wave | IN DEVELOPMENT (December 10: the unused `vercel-build` script no longer runs migrations, PR #312 merged `5812010`) | Lead + release reviewer | Phase 11 gates | Release review of STA-00 returned 2026-12-09: package corrections applied; D1–D5 deployment-risk items recorded below | Sign-off never inferred |

## 4. Product-owner decisions (unresolved until evidenced)

| ID | Question | Status | Owner | Evidence / date |
| --- | --- | --- | --- | --- |
| ARCH-01 | Catalyst independent repo/app, storefront channel, preview hosting, account and checkout strategy? Eight sub-decisions in CATALYST_ARCHITECTURE_DECISION.md §7; lead recommends Option A | OPEN | Product Owner / Commerce lead | Decision paper 2026-12-09 |
| COM-GO | Who authorizes live cutover, DNS, rollback and monitoring? | OPEN | Product Owner | TBD |
| GOV-FLAGS | `external.writebacks` and `product_studio.publish` are **true** in production (live, lead-read), so Product Studio can publish to the store while CAT-GO is not authorised. Continue, or switch `product_studio.publish` off via Admin → Feature Flags until CAT-GO? Pull the audit trail of who enabled it and when. No agent changes a flag | OPEN | Product Owner | Release review 2026-12-09 |
| DEC-12 | Release branch versus auto-deploy from main (docs/RELEASE_READINESS_STATUS.md). Until decided, every merge deploys Render web, worker and the Vercel site; the program merges serially and checks health after each | OPEN (pre-existing) | Product Owner | Release review 2026-12-09 |
| DAT-POL-1 | Dashboard leaderboards to the sale rule; "cost unknown" instead of 0% margin | OPEN | Product Owner / Finance | Gap register §3 |
| DAT-POL-2 | Incomplete/pending, Awaiting Payment and Disputed/paid orders: exclude or report as separate rows | OPEN | Product Owner / Finance | Gap register §3 |
| DAT-POL-3 | Seed customers, seed financial summaries and seed website metrics live in production: filter now, delete later by one-off job | OPEN | Product Owner | Gap register §3 |
| DAT-POL-4 | Authorise the watermark fix to ship, one customers re-sync from the Admin UI, then nightly incremental syncs | AUTHORISED December 10, 2026 (owner's words in DAT-01.md, DAT-01c row) | Product Owner | Gap register §3 |
| DAT-POL-5 | Reporting timezone and currency statement for the pack (recommend America/Toronto, CAD) | OPEN | Product Owner / Finance | Gap register §3 |
| DAT-POL-6 | Cost source for margin | OPEN | Product Owner | Gap register §3 |
| DAT-POL-7 | GA4 read-only credentials and property ids, plus a separate GA4 test property for the storefront preview (ANL-01); Balkowitsch Store row | OPEN | Product Owner | Gap register §3 |
| RPT-DEC-1 | Close PR #58 ("Net Sales: include refunds in gross", August 24, 2026) as superseded by the sale rule: it infers refund value from status. The pack defines net sales as gross sales minus partial refunds on sale orders, with fully refunded orders shown as their own excluded row | OPEN | Product Owner / Finance | work-packages/RPT-01.md §1.2 |
| RPT-DEC-2 | The pack's period is a plain calendar month on the `Report` row, not a `FinancialPeriod`; `createGeneratedReport` is widened accordingly and never creates a period | OPEN | Product Owner | work-packages/RPT-01.md |
| RPT-DEC-3 | Whether the seed-fed Monthly Management Report is labelled or disabled when the pack lands (DAT-POL-3 covers the dashboard, not that report) | OPEN | Product Owner | work-packages/RPT-01.md |
| DAT-POL-8 | Treatment of orders from channels other than the storefront (Catalyst prelaunch test orders): recommend a per-store live-channel allow-list, other channels excluded from every figure and shown on the scorecard. Column built in PR #297 (DAT-01g); decide before the first COM-03 test order | OPEN | Product Owner | docs/42 §7 D-4; gap register §3 |
| DAT-POL-9 | Orders the store no longer returns (705 rows across both stores keep lifetime order counts over the store): recommend retiring them like products, after a single-order read confirms each is gone; month-level figures are unaffected. Evidence (DAT-01t survey, December 11): all 705 answer 404 from their own store, the same evidence the product retirement rule acts on (a 404 from the store's own single-item read); 154 count as sales today: 150 on WellmartMedical.com (116 of its 125 copies of LifeSupply.ca orders from 2014 to 2015 left by the shared-row defect, and 34 of its 37 stored unfinished checkouts) and 4 on LifeSupply.ca (stored unfinished checkouts). That overstates WellmartMedical.com's lifetime sale orders and the lifetime figures of the customers linked to those 150 rows (159 of the 162 rows are customer-linked; distinct customers were not counted). Retiring orders needs a schema change (orders have no `deletedAt`) and every order read to honour it | OPEN | Product Owner | docs/42 §8; gap register §3 |
| MKT-GO | Eligible audience, message/content and any actual send? Consent is unknown for all 74,597 customers; a consent source is needed first | NOT AUTHORIZED | Marketing owner | Gap register §1 |
| MKT-CONSENT | Which consent source makes an eligible count non-zero: Mailchimp audience status (read sync exists) or a store consent field. Until decided every cohort shows 0 eligible | OPEN | Marketing owner | MKT-01 page banner; work-packages/MKT-01.md |
| GATE-08 (addendum) | The cohorts' outer gate refuses `unknown` consent only. casl-v1 case 6 grants implied consent from purchase history, so a Mailchimp *transactional* contact would count as eligible once Mailchimp is the source. Decide whether GATE-08 names `transactional` as never eligible for marketing, in `marketing-eligibility.ts` (lead-reviewed) | OPEN | Marketing owner / Product Owner | Release review of PR #300 |
| RPT-LEAD-1 | Lead decision, December 10, 2026: RPT-01b renders UTC calendar months provisionally, labelled on every page, with the timezone a parameter of the service; DAT-POL-5 then changes a constant. Taken so the pack could ship while DAT-POL-5 is open | RECORDED | Lead | work-packages/RPT-01.md |
| CAT-GO | Product identity, claims and image rights for a live publish? | NOT AUTHORIZED | Product Owner / Product manager | TBD |
| PRC-GO | Per-product controlled price writeback? | NOT AUTHORIZED | Product Owner | TBD |
| INV-GO | Any inventory purchase order? | NOT AUTHORIZED | Product Owner | TBD |
| ANL-DEC-1 | GA4 `value` and `price` basis: ex tax (recommended; reconciles to line subtotals) or inc tax | OPEN | Product Owner / Finance | work-packages/ANL-01.md §6 |
| ANL-DEC-2 | Where `purchase` fires with BigCommerce's hosted checkout: client-side on the confirmation page with cross-domain linking (recommended) or server-side Measurement Protocol | OPEN | Product Owner / Commerce | work-packages/ANL-01.md §6 |
| ANL-DEC-3 | Consent Mode basic (recommended: nothing fires before a choice) or advanced | OPEN | Product Owner | work-packages/ANL-01.md §6 |
| ANL-DEC-4 | Google Signals and advertising features off, 14-month retention (recommended) | OPEN | Product Owner | work-packages/ANL-01.md §6 |
| CLN-D-1 to -7 | Clinic prototype: CLN-GO scope, which clinic (if any) is interviewed, B2B price-list source, quotes vs orders, the data-processing boundary for clinic buyers, who may submit, where synthetic data lives | OPEN | Clinic business owner | work-packages/CLN-01.md §6 |
| CLN-GO | Actual clinic buyer and external transaction/data-processing pilot? | NOT AUTHORIZED | Clinic business owner | TBD |
| GOV-GO | Named incident/backup/release operator and applicable gates? | OPEN | Product Owner | TBD |

## 5. Wave exit log (no fabricated evidence)

| Wave | Target | Outcome | Demo/PR | Data/QA | Business review |
| --- | --- | --- | --- | --- | --- |
| 0–1 | Baseline, Catalyst topology, read-only commercial audit | IN PROGRESS: baseline verified; topology paper written (decision open); audit returned; DAT-01a, DAT-01a2, DAT-01b, DAT-01e, DAT-01f merged and live; DAT-01g merged | Commissioning PR #298; DAT-01a PR #291 (`efb9836`); DAT-01g PR #297 (`6855bd3`); DAT-01a2 PR #293 (`1739214`); DAT-01b PR #294 (`f699200`); DAT-01e PR #295 (`d433def`); DAT-01f PR #296 (`e3a453e`); health ok after each | Production read-only SQL 2026-12-09, aggregates only; five independent reviews returned (GO); served-build phone check for the scorecard | Pending owner |
| 2 | Product discovery/cart, report preview, cohort/quality queue | IN PROGRESS (December 10): report preview and filing DEPLOYED (RPT-01b/c, PRs #299, #302); cohort view DEPLOYED (MKT-01, PR #300 merged `8edaf44`); data-quality scorecard DEPLOYED (DAT-01b); candidate queue DEPLOYED (CAT-01a, PR #303 `bec72a9`); commerce discovery/cart BLOCKED on ARCH-01 | PRs #294, #299, #300, #302, #303 | Production read-only EXPLAIN for every new query; served-build 390 px checks; five independent reviews (GO) | Pending owner |
| 3 | Checkout and financial report v1; pilot SKU analysis | NOT STARTED | TBD | TBD | TBD |
| 4 | Commerce UAT, funnel events, clinic/service demos | NOT STARTED | TBD | TBD | TBD |
| 5 | Approved controlled pilots and defect remediation | NOT STARTED | TBD | TBD | TBD |
| 6 | Optional cutover/stabilization or preview/no-go | NOT STARTED | TBD | TBD | TBD |

## 6. Operating instructions for Claude Code

- Lead owns updates to this file; use WORK_PACKAGE_TEMPLATE.md for every new task.
- Verify base SHA and latest deployed status rather than reusing this planning snapshot.
- Keep changed customer/financial metrics out of this public repo if they reveal confidential detail; use aggregate/redacted evidence only.
- Do not label a task ACCEPTED without the authorized human acceptance decision.
- Read docs/45 and KICKOFF_PROMPT.md before any stage; inspect the existing CLAUDE.md/Phase 11 release register.
- Leave a package PLANNED until code and operational evidence is actually returned.
