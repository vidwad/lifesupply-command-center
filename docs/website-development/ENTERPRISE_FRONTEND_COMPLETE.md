# Complete enterprise frontend refresh

**Date:** December 2, 2026 UTC. **Starting main:** `0135a3234e11c57925b2912e825cb5482a3ca76e` (squash merge of PR #288). **Branch:** `agent/lifesupply-complete-enterprise-refresh`. **Status:** Complete and locally verified; ready for review. Production remains on the separately approved PR #288 merge until this new review PR is approved.

The owner's latest request — “Please add some animation to keep the pages looking alive and continue with the other pages in the same manner until the website is completely updated” — authorizes this coordinated complete-public-frontend update, not a restoration of retired pages or an authenticated Command Center rebuild. It supersedes the older one-stage/first-slice stopping points while preserving the dark-hero direction and the content, store, authentication and deployment boundaries.

**Historical candidate record:** The matrix, motion choices and checks below describe `9955a0c`. The owner subsequently approved a more expressive focused polish. [VISUAL_MOTION_POLISH.md](VISUAL_MOTION_POLISH.md) supersedes the static Home/About proof, small hidden technology illustrations, flattened execution layout and uniform timing selections, and records the newer revision's own checks. Do not present this document's passing counts as validation of the newer head.

## Completion matrix

Every retained static route uses the shared enterprise system. All 14 static pages are covered by the all-route responsive, no-JavaScript and reduced-motion sweeps. Dynamic templates are verified with explicitly test-only governed DTO fixtures; no fictitious record is published to fill the newsroom.

| Page / template | Completed treatment | Preserved contract |
| --- | --- | --- |
| Home `/` | Approved composition retained; short section entrances and audience-list stagger. | Original dark `data` hero, immediate static group/cumulative proof, four brands before routing, exact footer login. |
| About `/about-us` | Business-first corporate narrative, purpose/video, static original desk-photo foundation, footprint and milestones, open business columns, development sections and leadership. | Original dark `aboutMedtech` hero; scoped proof/source; biographies, portraits and profile hashes; YouTube remains click-to-load. |
| Medical Supplies `/medical-supply-solutions` | Approved consolidated layout retained; category/store reveals and short image/action feedback. | Original dark flatlay hero; all store/category/portal fragments, independent accounts/currency/support, accessible fictional portal and static supplier selection. |
| Clinic `/clinic-solutions` | Three clear planning/equipment/ongoing-supply journeys, concise service detail and six project examples. | Original Burnaby hero; verified British Columbia service/project attribution; open-clinic procurement can bypass construction. |
| Metabolic `/metabolic-health` | Image-rich editorial grouping, clearer supply model, eight pathways and native optional compatibility/FAQ detail. | Original dark hero; all eight pathway hashes, non-drug scope, starter/consumable/occasional distinctions, development status and no purchase/subscription promise; removed first graphic stays removed. |
| Pharmacy `/pharmacy-solutions` | Readable product/program/tool/specialty hierarchy, ordered program steps and native optional detail. | Original dark hero; all five fragments, separate purchasing/program/strategic inquiry subjects, in-development and under-evaluation boundaries, fictional portal retained. |
| Connected Care `/connected-care` | Early existing/proposed-status overview, clear hypothetical journey and concise editorial sections. | Original dark hero, all seven fragments, interactive model, status on each proposed part; no operating integrated-care claim. |
| Investors `/investor-relations` | Business-first introduction, five-choice wrapping native navigation, compact priorities and smaller retained illustrations. | Original dark boardroom hero; all ten section targets, sourced historical population chart and qualifications, document-specific requests, annual-report request only, no published financial figures/files. |
| Acquisitions `/partners/acquisitions` | Shorter editorial lead, fit, process and confidential inquiry path. | Original dark boardroom hero; retained route, approved transaction boundaries and actual inquiry channel. |
| News `/news` | Readable current/archive/resource lists, meaningful dates/sources and unavailable recovery. | Original dark news-desk hero; historical dates/links; successful-empty sections omitted, unavailable data fails closed, no static invented current news. |
| Contact `/contact` | Clear business inquiry versus order support, nine intentions, verified directory and optional company detail. | Original dark Clinics hero; no fake form; originating-store support; existing `business-inquiries` plus newly registered local `store-support` fragment. |
| Privacy `/privacy` | Shared readable date/sidebar, 44px native local links, 68ch prose and open offset section targets. | Original dark facade hero, all legal words and September 9, 2026 effective date unchanged. |
| Terms `/terms` | Same common policy template, independently audited. | Original dark facade hero, all legal words/date unchanged; pre-existing wording reconciliation is a separate follow-up. |
| Accessibility `/accessibility` | Same common policy template, independently audited. | Original dark facade hero, all assistance text and effective date unchanged. |
| News article `/news/[slug]` | Readable article measure, publication date/source, return and related actions. | Original dark news-desk hero; original DTO body/date/source and every passed governed related destination; no UI filter silently drops slash-ended links. |
| Resource article `/resources/[slug]` | Readable article measure, author/reviewer/date information and contextual action. | Original dark news-desk hero; original DTO body/metadata and known-action/fallback behaviour. |
| Unavailable / 404 | Readable recovery actions and matching shared motion. | Fail-closed publication behaviour; real 404 status; internal-host 404 branch unchanged. |

## Design and motion

The retained brand system is LifeSupply red `#DE0000`, charcoal, white/off-white, bundled Roboto and Roboto Condensed, original marks and registered photography/conceptual graphics. Dark image-backed heroes remain intact with readable HTML copy. Mobile heroes retain natural content height rather than full-screen minimum heights. Section hierarchy uses editorial columns, rules, concise steps and useful photographs instead of repetitive rounded-card grids. Shared local links are 14px with 44px hit areas; policies use a restrained reading measure.

Sections rise **16px once in view over 420ms**. Grouped items use **60ms stagger** and **360ms** rise; decorative delay is capped at **180ms**. Hero copy stays opaque and enters over 420ms. The red baseline receives a single accent and actions have short pointer feedback. Previous perpetual atmospheric CSS loops now run once and settle. Static proof is not converted into live-looking counters. Existing chart/model interactions retain their original underlying data and functions.

Reduced motion disables all public CSS animation and removes server-written entrance transforms **before hydration**. No-JavaScript text remains opaque and readable. Animation never gates the content. A fresh Firefox MCP guest observed Home's business reveal change from 16px through intermediate values to `none`, with opacity 1 throughout, and remain `none` on the second visit to the section.

Leadership profile dialogs retain the native CSS `:target` no-JavaScript fallback. Hydration adds Escape, contained Tab/Shift+Tab focus, return to the originating card, `aria-modal` and scroll-lock cleanup. All four profiles are covered by the new keyboard regression. Optional detail uses native `details`; consolidated/legacy fragment targets remain outside closed disclosures. Policy section IDs now sit on their open sections with an offset instead of an independently offset heading.

## Content and architecture safeguards

No confidential report, private PDF, new financial number, invented availability, clinical outcome, unapproved partnership, team member, release or resource was introduced. Group proof remains explicitly scoped: group operating history, group-reported products and cumulative customers since inception, not current active or deduplicated customers. Clinical projects are not an owned patient-care network. Pharmacy, metabolic and connected-care proposals retain their availability status.

All policy content remains byte-for-byte unchanged. The Investors annual-report card no longer repeats an obsolete display note claiming public figures appear; its typed document metadata and request behaviour remain intact. The news article integration restores all passed related destinations rather than adding a new visual-layer registry filter. Registered asset files, public data readers, DTO contracts, database/schema, auth, proxy, workers and internal server code are unchanged.

Vercel remains database-free. Protected staff login remains exactly `https://lifesupply-cc-web.onrender.com/login?redirectTo=%2Fdashboard`. Independent storefront accounts, checkout, currencies and support remain independent. There were no migrations, real form submissions, messages, purchases, external-store changes, DNS/domain changes or environment-setting changes.

## Verification and evidence

| Gate | Result / environment |
| --- | --- |
| Formatting | Passed repository `format:check`; only changed files formatted. |
| TypeScript | Passed `pnpm typecheck` after both builds. |
| Lint | Passed `pnpm lint`. |
| Full Vitest suite | **1,844 passed in 161 files.** Includes public/internal boundaries, financial withdrawal, source/asset guards and four new SSR motion/template tests. |
| Normal build | Passed `pnpm build` with CI-only local database/auth placeholders; no migrations and no production credentials. |
| Public build | Passed `pnpm public-web:build` with database/auth variables unset, public mode and external Render destination. |
| Client-secret scan | **104 client assets checked, zero findings.** |
| Full public Playwright | **192 passed, 12 intentional device-specific skips, zero failures** against the local production-mode public build. All previously failing presentation assertions passed after adapting native disclosures, ordered steps, readable role headings and static bands; business/confidentiality safeguards remain intact. |
| Selected visual captures | Ten captures at 1440px desktop / 390px mobile, all HTTP 200, zero horizontal overflow and no captured page/hydration errors. |
| Firefox MCP guest review | Original dark About hero observed, no page errors; real once-only opaque Home motion observed frame by frame. |
| Production / PR | Production unchanged. Exact candidate SHA, PR CI and public Vercel preview are recorded in the review PR and delivered portable handoff after publishing. |

The browser suite includes all 14 routes at 360/390/768/1280/1440px, additional principal-page 320/375px and 200% zoom checks, current and retired routes, exact redirects, no-JavaScript fragments, header clearance, back/forward/reload, all image alternatives, canonical/noindex metadata, outbound-host restrictions, keyboard/mobile navigation, fictional portal interactions, fail-closed publishing and exact Render login. New checks exercise reduced motion with JavaScript both on and off across all 14 pages, once-only visible entrances, 404 actions, all four profile keyboard flows and every policy contents target without JavaScript. Dynamic article templates use test-only SSR records and are not represented as newly published content.

Only presentation pins superseded by the approved refresh were adapted: icon-free editorial compositions, the renamed supply-model section, static registered About bands, the ordered Pharmacy program list, opened optional About/portal details and readable pathway role headings. The critical source, confidentiality, auth, availability, publication, redirect and financial-withdrawal tests remain in place.

### Selected screenshots

All files below are under `evidence/enterprise-complete/`, not public asset URLs. They are evidence, not additional website content. The JSON capture manifest records routes, widths, status and page errors.

- [About desktop](evidence/enterprise-complete/about-desktop.png) and [static foundation](evidence/enterprise-complete/about-foundation-desktop.png).
- [Clinic project gallery](evidence/enterprise-complete/clinic-projects-desktop.png).
- [Metabolic desktop](evidence/enterprise-complete/metabolic-desktop.png) and [mobile](evidence/enterprise-complete/metabolic-mobile.png).
- [Connected Care desktop](evidence/enterprise-complete/connected-desktop.png).
- [Investors desktop](evidence/enterprise-complete/investors-desktop.png) and [annual-report request section](evidence/enterprise-complete/investors-financial-desktop.png).
- [Contact mobile](evidence/enterprise-complete/contact-mobile.png).
- [Policy reading layout](evidence/enterprise-complete/privacy-reading-desktop.png).

## Limits and separate follow-ups

This completes the requested **public frontend refresh**, not a clinical platform, new commerce/backend integration, legal review, content publication campaign, authenticated dashboard release or custom-domain launch. Dynamic pages remain governed by the actual eligible records and fail closed when unavailable.

1. **Legal/content owner:** The unchanged Terms content still says investor pages “present reported figures with their scope,” although the September 14 withdrawal superseded that practice. Reconcile the legal wording separately with an owner-reviewed revision and genuine effective date; do not restore withdrawn figures to make the sentence true.
2. **Content/brand owner:** Continue ordinary verification of corporate metadata, team records and permissions for authentic operational photography. The refresh does not certify new facts or replace conceptual imagery with fabricated operations.
3. **Backend owner:** The existing secret-free local server instrumentation attempts internal database warmups and catches failures. This is a pre-existing backend isolation follow-up, not a frontend regression; no backend code or credentials were added here.
4. **Product owner:** Review this PR and its public preview. The earlier authorization to merge PR #288 was fulfilled and is not treated as authorization to merge this new unreviewed update. Preserve current production until the new merge is authorized. No custom domain is attached.

## Claude Code continuation

Use this document and the latest `STATUS.md` rather than restarting an older round, rebuilding retired pages or restoring light heroes. Fetch the review branch from the one repository, inspect any local modifications, and check the PR's actual merge state before switching branches. After a separately authorized squash merge, continue from current `origin/main` instead.

Suggested opening prompt:

> Read root CLAUDE.md, docs/website-consolidation/STATUS.md, docs/website-development/CLAUDE.md, docs/website-development/STATUS.md and docs/website-development/ENTERPRISE_FRONTEND_COMPLETE.md. Inspect current git status, origin/main and the complete-enterprise-refresh PR before changing anything. The entire retained public frontend is already implemented; do not restart prior slices or retired routes. Review the current public preview and make only a bounded polish change I explicitly request, preserving original dark heroes, the red/charcoal/white Roboto system, once-only opaque motion, reduced-motion/no-JS behaviour, consolidated fragments, fictional portal labels, status disclosures, financial withdrawal, independent stores and exact protected Render login. Preserve the Command Center and all backend/infrastructure code. Run required checks and update evidence for any change, then open a review PR; do not merge or attach a domain without my instruction. Report any legal/content reconciliation separately from design work.
