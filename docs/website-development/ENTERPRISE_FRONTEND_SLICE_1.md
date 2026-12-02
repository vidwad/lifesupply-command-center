# Enterprise frontend — slice 1

**Date:** December 2, 2026 UTC. **Starting main:** `74744ab4240e2edb6196f15679fb833476be69bc`. **Branch:** `agent/lifesupply-enterprise-frontend`. **Status:** Ready for Review; not merge or launch approval.

The product owner approved the enterprise frontend recommendation and authorized this first slice: shared public design system, Home, and consolidated Medical Supplies. This is the latest direction for these pages; it supersedes historical homepage ordering, count-up, perpetual supplier-band motion, and full-screen mobile-hero decisions. Existing route, confidential-content, availability, and Render/Vercel boundaries remain unchanged.

## Completed plan

- [x] Refine shared public typography, actions, hero sizing, navigation disclosures and supplier-logo treatment; preserve the public design namespace and dashboard separation.
- [x] Consolidate Home to a business-first hero, static scoped proof, four brands, audience routes, concise direction/development and contact. Keep detailed history on existing corporate pages. Do not invent projects, news, customers or operational photographs.
- [x] Prioritize Medical Supplies categories, store choice and professional inquiry; reduce its local navigation; combine proposed-tool explanations; preserve every existing fragment outside closed disclosures.
- [x] Reuse registered approved assets and destinations. Preserve independent store accounts, currencies, checkout and support; proposed portals remain illustrative only.
- [x] Add meaningful keyboard, motion, static-proof, commercial-ordering, no-JavaScript and reflow regression coverage; update superseded presentation assertions without weakening business boundaries.
- [x] Validate formatting, TypeScript, lint, unit tests, database-free public build, normal build and browser journeys. Inspect desktop/mobile screenshots and representative shared-system pages.
- [x] Record actual results, limits and follow-ups and prepare the review-only Git handoff. The exact final commit, PR, remote CI and Vercel preview results are recorded in the PR and task handoff, rather than as a self-referential commit hash in this file.

## What changed

### Shared public system

Sentence-case Roboto headings and actions replace the dominant condensed-uppercase treatment; Roboto Condensed remains for restrained eyebrows. Primary navigation and common actions use 14px text and at least 44px control heights. At the owner's subsequent direction, Home and Medical retain their original dark, full-width image-backed heroes, with white text, dark contrast overlays, compact mobile spacing and no full-screen mobile minimum height. This supersedes the initial light editorial hero proposal. The shared hero no longer uses perpetual image breathing or red radial background glow. Existing page-specific motion is not indiscriminately removed.

Desktop disclosures are controlled by actual React state, not hover/focus CSS that could reveal a panel after Escape. Inactive panels are hidden and inert; visibility and `aria-expanded` agree. Tab, Enter, Space, pointer hover, blur and Escape are covered, including focus return without immediate reopening. Mobile Escape returns to its toggle and focus leaving the header closes the panel. The established primary IA remains About | Medical Supplies | Solutions | Investors | Contact.

Six registered supplier marks replace the duplicated moving footer belt. The label continues to say brands carried by the stores, not new partners or endorsements. Footer text and links are more readable. Staff access remains the existing footer-only, external Render login helper.

### Home

The page now moves through the dark photograph-backed hero, qualified static operating-scale proof, an early four-brand grid, three audience routes, concise strategic direction/developing programs and a compact contact close. The active captioned legacy introduction, repeated history/warehouse sections, full business-architecture directory and repeated growth explanation are removed from Home. Archived media and dormant content remain available; owning corporate pages are not rebuilt in this slice.

The hero describes the group's Canadian/U.S. supply businesses and British Columbia clinic-development/equipment services. It does not attribute the group's entire product/customer range to one retailer. The three proof figures retain scope: operating history across the group's businesses, reported product range across the group, and cumulative customers served since inception. They are not current-year, active-customer or deduplicated catalogue claims.

The compact brand grid uses registered landscape illustrations. Balkowitsch uses its approved product still life rather than a conceptual packing-person image that could read as operational photography. New audience/direction text paraphrases already published business scope. The two supply programs retain their existing details and In development status; regulated opportunities remain under evaluation.

### Medical Supplies

The page now prioritizes category discovery, operating stores and professional purchasing before proposed technology. Its five local-navigation jobs are Supply categories, Our stores, Business purchasing, In development and Suppliers. Existing customer, category, market, store, support, professional, technology, portal, foundation, supplier and individual-store fragments remain rendered outside closed disclosures.

The eight category cards, registered store/category links and three rich store profiles are retained. Store choice explicitly states separate accounts, checkout, CAD/USD pricing, terms, returns and support. Professional and supplier email actions explain that they open the visitor's email application and do not submit an enquiry on the website. No live purchasing arrangement, shared account/cart, new order form or live portal is introduced.

Proposed tools and the fictional portal sit behind native disclosures. The portal progressively enhances: all three views render in server HTML; controls are hidden until hydration; after hydration it becomes keyboard-operable tabs. The reporting layout reflows on narrow screens. The same safe fallback improves the existing Pharmacy demo. Demonstration data remains clearly fictional.

The repeated market chart is removed from Medical only. Its `#market` context points to the existing Investors `#market-demand` chart through the typed action registry. The shared market data and owning Investors chart remain intact.

## Code map

The main changes are in `src/components/public-site/lifesupply-layout.tsx`, `lifesupply-primitives.tsx`, `action-link.tsx`, `brand-grid.tsx`, `supplier-marquee.tsx`, `portal-concept.tsx`, `pages/home.tsx`, `pages/operations.tsx`, and `src/styles/globals.css`. Typed copy lives in `src/lib/public-site/content/home.ts` and `businesses.ts`. Two action destinations and the Home business fragment were added to the existing registries; no route, redirect or host rule changed.

`public-boundary.test.ts` updates superseded presentation canaries and adds new checks while preserving confidentiality, financial-withdrawal, authorization, route and provenance controls. New `enterprise-frontend.spec.ts` and `enterprise-navigation.spec.ts` cover the first slice. Existing public/storefront/supplier suites are updated for the new presentation. The consolidation reflow sweep retains all 14 routes at all five widths, with a bounded 90-second budget for its 70 real page navigations.

No package, lockfile, environment, backend, authentication, worker, database, migration, public-host boundary or external-store configuration changed. Private PDFs and private advisory/reconciliation reports are not included in the repository.

## Initial slice verification — historical, before the dark-hero revision

The repository-pinned Node 24 and pnpm 10.0.0 toolchain was used.

- `pnpm typecheck`: passed after final test corrections.
- `pnpm lint`: passed after final test corrections.
- `pnpm format:check`: passed; final documentation formatting is checked before the review commit.
- `pnpm test`: 1,839 tests passed across 160 files. The 151 public-boundary tests are a subset of this total, not an additional count.
- `pnpm test:public-e2e --workers=3`: 180 passed, 12 intentional device-specific skips, zero failures across desktop Chromium and Pixel 7 mobile Chromium. The skips cover tests applicable only to the other device or desktop-only sticky navigation/viewport manipulation.
- `pnpm build`: passed with public mode unset and non-production CI/schema-only placeholders; no migration script ran.
- `pnpm public-web:build`: passed with `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET` and `NEXTAUTH_SECRET` explicitly unset and public mode true; no migrations or live database credentials were used.
- `node scripts/security/scan-bundle-secrets.mjs`: 103 client assets checked, zero findings.
- `git diff --check`: passed before review handoff.

The initial development transport did not reliably hydrate controls and is not treated as passing evidence. Production-build browser testing confirmed enhancement and actual portal interactions. Two earlier production-suite runs exposed an old supplier label, a geometry locator including hidden desktop controls, an incorrect visible-mobile control count and a workload timeout. Only those harness issues were corrected; the final full suite is the passing run retained below.

The existing Prisma package.json configuration deprecation warning remains. The existing standalone Node instrumentation also attempts internal cache warm-ups and logs caught missing-database errors in a database-free local preview; public pages still served correctly through the complete browser suite. That startup behavior predates this branch and is not modified in a frontend slice. A separate backend/instrumentation follow-up should gate internal warm-ups on the correct deployment surface. Passing frontend checks do not accept a Command Center production gate.

## Initial visual evidence and deployment state — historical

The four selected captures are actual local public-production-build screens, not design mockups: [Home desktop](evidence/enterprise-slice-1/home-desktop.png), [Home mobile](evidence/enterprise-slice-1/home-mobile.png), [Medical desktop](evidence/enterprise-slice-1/medical-desktop.png), and [Medical mobile](evidence/enterprise-slice-1/medical-mobile.png). Desktop captures are 1440 × 1000 and mobile captures 390 × 844. Images were decoded before capture and header transitions allowed to settle. Additional browser inspection covered About, Investors, Clinic Solutions and Pharmacy at 1440/390; each retained one h1 and no horizontal overflow. Automated reflow coverage also includes 320 and 768 widths, reduced motion, no-JavaScript views and expanded reporting.

Logs are retained under `evidence/enterprise-slice-1/`: `unit-tests.log`, `public-e2e.log`, `normal-build.log`, `public-build.log`, and `client-secret-scan.log`. Remote checks and the exact reviewed preview are verified after branch publication and recorded in the PR/task handoff. The pre-existing Vercel project's password/SSO/IP protection is disabled and its public-mode/login-origin configuration targets preview and production; no setting was changed for this slice.

No merge, production promotion, domain/DNS or indexing change, migration, external store edit, live form submission, email send or order was performed. The local server was intentionally stopped before sequential builds. No field-performance measurement, full accessibility certification, legal-content approval, authenticated dashboard validation or production cutover is claimed.

## Owner's dark-hero revision — current verification

The owner subsequently instructed: “Keep the dark hero images but proceed with the rest of your changes as you see”. This bounded revision starts from the previous review head `0e0de1a1eddc0ac6a9555a27b632425ec2e8d1da` on the same branch and PR #288. Home restores its original registered `LEGACY_BANDS.data` photograph at `72% 50%`, full density beneath the left-heavy dark scrim. Medical restores its original registered `suppliesFlatlay` graphic at `80% 50%` beneath the standard dark scrim. Both use the existing dark hero primitive, white HTML text and dark-surface secondary actions. No new assets, business claims or body-content changes are introduced. Other pages' dark heroes and every other first-slice improvement are retained.

Active-page source/SSR coverage now explicitly requires dark registered image backdrops beneath one readable h1, with decorative image semantics and no active editorial treatment. Browser coverage verifies decoded images, sentence-case white headings, mobile natural height rather than a full-screen minimum, reflow at 320/390/768/1440, reduced-motion stillness and no-JavaScript hero content. Existing route, confidentiality, financial-withdrawal, availability and authorization assertions remain intact.

Actual new local results, using Node 24.23.0 and pnpm 10.0.0:

- Formatting, TypeScript and lint: passed. Final documentation formatting is rechecked before committing.
- Full Vitest: **1,840 tests in 160 files passed**, including the **152** public-boundary tests (not an additional count).
- Full public Playwright against the built public server: **180 passed, 12 intentional device-specific skips, zero failures**, desktop Chromium and Pixel 7 mobile Chromium.
- Normal build: passed with public mode unset and CI-only schema/auth placeholders. No live database credentials or migration command used.
- Database-free public build: passed with `DATABASE_URL`, `DIRECT_URL`, `AUTH_SECRET` and `NEXTAUTH_SECRET` explicitly unset, public mode true and the existing Render login origin.
- Client-secret scan: **103 assets, zero findings**.

The new actual local-production-build captures are [dark Home desktop](evidence/enterprise-dark-heroes/home-desktop.png), [dark Home mobile](evidence/enterprise-dark-heroes/home-mobile.png), [dark Medical desktop](evidence/enterprise-dark-heroes/medical-desktop.png) and [dark Medical mobile](evidence/enterprise-dark-heroes/medical-mobile.png), at 1440 × 1000 and 390 × 844. Hero images and fonts were decoded/ready before capture; transitions were settled. Both routes returned 200 with one h1 and no horizontal overflow. Imagery, text contrast, crops and controls were visually inspected. New run logs are retained in `evidence/enterprise-dark-heroes/`; original light-hero captures and earlier logs remain historical.

The exact final revision SHA, remote CI, guest Vercel preview verification and unchanged production deployment are recorded in the updated PR/task handoff after the branch push. This revision does not merge the PR, promote production, change a domain or alter hosting configuration. The pre-existing standalone internal-cache startup warnings described above remain outside this visual scope.

## Next slice and Claude Code prompt

About and Investors should follow only after the owner reviews this system. Authentic operational photography, approved case material and current corporate communications remain the main evidence assets to obtain. The separate factual reconciliation of legal-entity/contact hierarchy and stale investor-document metadata remains outstanding; do not silently fold confidential material into the redesign.

For local review of this slice, fetch the branch and inspect it before editing:

```text
Work only in vidwad/lifesupply-command-center. Fetch origin and check out
agent/lifesupply-enterprise-frontend without overwriting unrelated local work.

Read root CLAUDE.md, docs/website-development/CLAUDE.md,
docs/website-development/ENTERPRISE_FRONTEND_SLICE_1.md, and the newest owner
entries in docs/website-consolidation/STATUS.md. The December 2 first-slice
record supersedes older Home ordering, count-up, uppercase and marquee rules;
route/auth/confidentiality/availability boundaries are still mandatory.

Keep the original dark image-backed heroes on Home, Medical and other pages;
the owner's later visual direction supersedes the light editorial proposal.

Review the shared design system and Home/Medical pages at mobile and desktop
using the production public build. Open menus, disclosures and all portal tabs;
also verify no-JavaScript and reduced-motion behavior. Use the existing typed
content, action/route registries and registered assets. Fix only an observed
first-slice defect, keeping meaningful test assertions. Do not rebuild About or
Investors until the owner authorizes that next slice.

Preserve Render for protected dashboard, database, workers and auth; Vercel for
the database-free public frontend; footer login must point to protected Render.
Keep separate storefront accounts/checkout/currencies/support and truthful
in-development status. Do not publish private PDFs or financial figures.

Run format, types, lint, unit tests, normal and public builds sequentially, and
the full public Playwright suite. Do not run the migration-bearing vercel-build
script. Record actual checks and screenshots. Stop with a review handoff;
never merge, promote production, change domains/indexing, send messages or
perform external transactions without the applicable owner instruction.
```
