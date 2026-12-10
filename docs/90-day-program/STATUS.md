# LifeSupply 90-Day Program — Working Status and Decision Register

**Status:** PRE-COMMISSIONING; docs and agent instructions prepared, no development work initiated by this planning PR.  
**Program:** December 2026–February 2027 (13-wave-week planning window; closeout can extend to early March).  
**Authoritative execution plan:** docs/45_90_DAY_MULTI_AGENT_EXECUTION_PLAN.md  
**Source roadmap:** LifeSupply 90-Day Technology Development and Deployment Roadmap, December 2026, provided to the program owner as a DOCX outside this repository.  
**Baseline read on:** 2026-12-08. Last confirmed main f799812e986fa4121c4fa790a7159ef1b6b2d47a. **Re-check at Stage STA-00.**

## 1. Status definitions

PLANNED / IN DEVELOPMENT / IMPLEMENTED / DEPLOYED / PILOT VERIFIED / OPERATIONAL / MEASURED / BLOCKED / DEFERRED / ACCEPTED. Definitions are in docs/45 §0.4. A merged PR is not proof of live activation.

## 2. Current program state

| Work package | Priority | Target wave | Status | Owner/agent | Dependency | PR/evidence | Decision |
| --- | --- | --- | --- | --- | --- | --- | --- |
| STA-00 baseline and commissioning | P0 | 0–1 | PLANNED | Lead + independent agents | Plan PR accepted | TBD | No external effects |
| ARCH-01 Catalyst topology/hosting/channel | P0 | 1 | BLOCKED | Commerce + Product Owner | Channel/access decision | TBD | Owner confirms architecture |
| COM-01 protected Catalyst preview | P0 | 1–2 | PLANNED | Commerce | ARCH-01 | TBD | No primary domain change |
| COM-02 catalog/search/PDP/cart | P0 | 2–3 | PLANNED | Commerce | COM-01 | TBD | Read/preview first |
| COM-03 checkout/accounts | P0 | 3–4 | PLANNED | Commerce | COM-02 | TBD | Authorized test transaction only |
| COM-04 release candidate/UAT | P0 | 4–5 | PLANNED | Commerce + QA | COM-03 | TBD | Named go/no-go |
| COM-05 optional live commerce cutover | P0 | 6 | BLOCKED | Product Owner + Commerce | COM-04 + COM-GO | TBD | Explicit cutover authorization |
| DAT-01 data/KPI reconciliation | P0 | 1–3 | PLANNED | Data | Read-only connection status | TBD | DAT-POL decisions |
| RPT-01 management reporting v1 | P0 | 2–4 | PLANNED | Data | DAT-01 | TBD | KPI review |
| MKT-01 eligible lifecycle cohorts | P1 | 2–3 | PLANNED | Growth | DAT-01 + consent | TBD | No send |
| MKT-02 campaign/replenishment drafts | P1 | 3–4 | PLANNED | Growth | MKT-01 | TBD | Human approval |
| MKT-03 optional actual campaign | P2 | 5–6 | BLOCKED | Business Owner | MKT-GO | TBD | Explicit recipient/content/send authorization |
| CAT-01 product-listing uplift pilot | P1 | 2–5 | PLANNED | Catalog | DAT-01 | TBD | 20-SKU indicative cohort |
| PRC-01 cost/price/inventory worksheet | P1 | 3–5 | PLANNED | Catalog | Cost availability | TBD | 6–9 SKU pilot, no purchasing/writeback |
| ANL-01/02 item-level funnel | P1 | 3–5 | PLANNED | Data + Commerce | Commerce event contract | TBD | Privacy/consent |
| CLN-01/02 clinic reorder prototype | P1 | 4–6 | PLANNED | Clinic/ops | Real workflow/roles | TBD | No external order |
| OPS-01/02 staff service exceptions | P1 | 4–6 | PLANNED | Clinic/ops | Order quality | TBD | Draft customer updates |
| AI-01 source-aware commercial assistant | P1 | 4–6 | PLANNED | Lead + data | Existing permissions | TBD | No autonomous external actions |
| GOV-01 release/security/monitoring | P0 | Every wave | PLANNED | Lead + release reviewer | Phase 11 gates | TBD | Sign-off never inferred |

## 3. Product-owner decisions (unresolved until evidenced)

| ID | Question | Status | Owner | Evidence / date |
| --- | --- | --- | --- | --- |
| ARCH-01 | Catalyst independent repo/app, storefront channel, preview hosting, account and checkout strategy? | OPEN | Product Owner / Commerce lead | TBD |
| COM-GO | Who authorizes live cutover, DNS, rollback and monitoring? | OPEN | Product Owner | TBD |
| DAT-POL | Order/refund D-1–D-3 in docs/42 and net-sales recognition? | OPEN | Product Owner / Finance | TBD |
| MKT-GO | Eligible audience, message/content and any actual send? | NOT AUTHORIZED | Marketing owner | TBD |
| CAT-GO | Product identity, claims and image rights for a live publish? | NOT AUTHORIZED | Product Owner / Product manager | TBD |
| PRC-GO | Per-product controlled price writeback? | NOT AUTHORIZED | Product Owner | TBD |
| INV-GO | Any inventory purchase order? | NOT AUTHORIZED | Product Owner | TBD |
| CLN-GO | Actual clinic buyer and external transaction/data-processing pilot? | NOT AUTHORIZED | Clinic business owner | TBD |
| GOV-GO | Named incident/backup/release operator and applicable gates? | OPEN | Product Owner | TBD |

## 4. Wave exit log (no fabricated evidence)

| Wave | Target | Outcome | Demo/PR | Data/QA | Business review |
| --- | --- | --- | --- | --- | --- |
| 0–1 | Baseline, Catalyst topology, read-only commercial audit | NOT STARTED | TBD | TBD | TBD |
| 2 | Product discovery/cart, report preview, cohort/quality queue | NOT STARTED | TBD | TBD | TBD |
| 3 | Checkout and financial report v1; pilot SKU analysis | NOT STARTED | TBD | TBD | TBD |
| 4 | Commerce UAT, funnel events, clinic/service demos | NOT STARTED | TBD | TBD | TBD |
| 5 | Approved controlled pilots and defect remediation | NOT STARTED | TBD | TBD | TBD |
| 6 | Optional cutover/stabilization or preview/no-go | NOT STARTED | TBD | TBD | TBD |

## 5. Operating instructions for Claude Code

- Lead owns updates to this file; use WORK_PACKAGE_TEMPLATE.md for every new task.
- Verify base SHA and latest deployed status rather than reusing this planning snapshot.
- Keep changed customer/financial metrics out of this public repo if they reveal confidential detail; use aggregate/redacted evidence only.
- Do not label a task ACCEPTED without the authorized human acceptance decision.
- Read docs/45 and KICKOFF_PROMPT.md before Stage STA-00; inspect the existing CLAUDE.md/Phase 11 release register.
- Leave this file PLANNED until code and operational evidence is actually returned.
