# COM-01 — Protected Catalyst preview (LifeSupply.ca)

## Identification and business case

- **Task ID / wave / priority:** COM-01 / waves 1–2 / P0
- **Business problem and customer/management value:** The two Canadian storefronts run on BigCommerce Stencil (channel 1). The program's commerce goal is a modern, faster storefront on Catalyst that can later host clinic and replenishment journeys, without disturbing the live store. COM-01 produces a protected preview so the owner can see and judge the direction before any channel, DNS or checkout decision.
- **Success metric and baseline (source/date/confidence):** A preview reachable only through Vercel Authentication, serving home, one category and three representative product pages; baseline none (no Catalyst assets exist in any repository, project or channel; verified December 9, 2026). Lighthouse and Core Web Vitals comparisons against the Stencil pages are recorded as lab figures only.
- **Task status:** IN DEVELOPMENT. ARCH-01 decided December 11, 2026: Option A with the recommended defaults (CATALYST_ARCHITECTURE_DECISION.md §8). The fixture shell is merged in the private repository `vidwad/lifesupply-catalyst` (PR #1, `c1a0557`, and review follow-ups PR #2, `7291921`, December 12) and deployed to its own Vercel project behind Vercel Authentication. The live-data preview (WP-05) waits on the store owner creating the prelaunch channel (decision 3).
- **Owner / implementation agent / reviewer:** Lead / lifesupply-commerce / lifesupply-release-review.
- **Base SHA / branch / upstream PRs:** This repository: main `f799812`, docs only. Catalyst code lives in the dedicated repository `vidwad/lifesupply-catalyst` (Option A, decided December 11, 2026).

## Scope and dependencies

- **Already-built modules/objects to reuse:** Nothing in this repository is reused in the storefront. The Command Center's BigCommerce admin-API client, vault and sync remain the Command Center's; the storefront uses the Storefront GraphQL API only. The baseline URL inventory and representative products in the decision paper §1 are the cutover's "before" record.
- **Exact allowed paths to edit:** In this repository: `docs/90-day-program/work-packages/COM-01.md` and `docs/90-day-program/CATALYST_ARCHITECTURE_DECISION.md` only. In the Catalyst repository: everything, created by the official CLI.
- **Explicitly excluded files and systems:** The Stencil theme and channel 1; `src/**` of this repository; the corporate-site Vercel project; the Render vault; DNS and Cloudflare; payment gateway settings; any customer account.
- **Interfaces, source-of-truth and DTO contract:** BigCommerce remains the source of truth for catalogue, pricing, customers and orders. The storefront reads through a private storefront token held only in the Catalyst Vercel project's environment (server-only), plus an unauthenticated token for the browser proxy. Checkout is BigCommerce's redirected hosted checkout; no GraphQL checkout or payment code. The fixture shell reads from a local mock covering only the five preview routes and shows a "Demonstration: fixture data" banner.
- **Dependencies and owner decisions:** ARCH-01 decisions 1 (repository), 2 (Vercel project and protection), 3 (who creates the prelaunch channel; Multi-Storefront on the plan), 4 (token custody), 5 (hosted checkout and future checkout subdomain owner), 6 (test customers and order convention), 7 (core vs Makeswift), 8 (LifeSupply.ca first). Prerequisites for the live-data preview: Node 24, a control-panel user with channel and store-level API-account permissions (the store owner), CORS origins on the storefront token.
- **Store(s) / country(ies) / data classes affected:** LifeSupply.ca (Canada). Public catalogue data only in the fixture shell; live catalogue reads once the channel exists. No customer data.
- **Expected release type:** Preview, protected. No public exposure, no primary-domain change (COM-05 is a separate authorisation).
- **Feature flags, RBAC, audit and rollback posture:** Vercel Authentication on the project; `X-Robots-Tag: noindex` and a disallowing robots file on every route; a bundle scan in CI that fails on any JWT-shaped string or token variable name; the channel stays `prelaunch`. Rollback is deleting the preview deployment; nothing on channel 1 changes.

## Test-first acceptance examples

| ID | Given / action / expected result | Test or evidence | Status |
| --- | --- | --- | --- |
| WP-01 | Given the preview URL, when fetched without Vercel authentication, then the response is the Vercel login interstitial, not storefront HTML | curl evidence, sanitised | PASS (December 12): 36 of 36 unauthenticated requests (deployment URLs, branch alias and both production aliases, six paths each) answered 302 to the Vercel sign-in with no storefront content; re-checked after the merge to main; independent review repeated it |
| WP-02 | Given any preview route, then the response carries `X-Robots-Tag: noindex` and `/robots.txt` disallows all | Playwright header assertion | PASS in CI and locally on the production build (Playwright): `X-Robots-Tag: noindex, nofollow`, CSP, HSTS, `X-Frame-Options DENY`, nosniff on every route; robots.txt disallows all. Not yet checked on the deployed host (needs a signed-in reviewer) |
| WP-03 | Given the production bundle, when scanned, then no storefront token, access token or `BIGCOMMERCE_*` secret value appears; only the CDN hostname is public | CI scan log | PASS for the fixture build (December 12): the scan is part of `pnpm build` since PR #2, so GitHub CI and Vercel's own build both run it (Vercel build log for the PR #2 preview: 0 findings); the review proved it fails on planted JWTs, token names, private keys and, since PR #2, the values of credential variables in raw, JSON-escaped and URL-encoded form, printing the variable name and file only. Open before any token exists: commit the build command in `vercel.json` so a dashboard override cannot skip the scan, and explain why Vercel's build scans 60 browser files where CI scans 73 |
| WP-04 | Given the three representative products (simple syringe, stocking with one option set, glove case with pack size in the SKU), then each PDP renders name, price in CAD, options and "Shipping: Calculated at Checkout" as on Stencil; at 390 px no horizontal scroll | Playwright | PASS in CI and locally (Playwright): name, CAD price, "Shipping: Calculated at Checkout" and SKU on all three pages; no horizontal scroll at 390 px. Deviation: the public stocking page shows no option set, so the fixture carries none; the owner may confirm or correct the example |
| WP-05 | Given the live channel (after ARCH-01), then each preview product is assigned to the channel and the PDP returns 200; an unassigned product returns the storefront's 404 page | manual + Playwright | NOT RUN |
| WP-06 | Given the prelaunch channel, then no order can be placed from the preview without a named test customer and an authorised test order convention (COM-03); the Add to Cart to checkout redirect is verified only to the hosted checkout URL and stopped before payment | reviewer evidence | NOT RUN |

## Execution and review

- Branch/file owner: commerce lane in the Catalyst repository; lead for the two docs here.
- Unit/integration/Playwright tests: Catalyst repository CI (typecheck, lint, test, build, bundle scan, Playwright for WP-02 and WP-04).
- pnpm typecheck / lint / format:check / test / build: this repository unaffected (docs only).
- Screenshot/log evidence (sanitize): preview screenshots at 390 and 1440 px; no tokens in any capture.
- Independent reviewer findings: lifesupply-release-review before the preview URL is shared.
- Production/release change classification: preview only (class A).
- PR link / head SHA / merge SHA: vidwad/lifesupply-catalyst PR #1, head `12c7eb1`, squash-merged `c1a0557` (December 12, 2026); CI run 48905478617 green (typecheck, lint, 315 unit tests, build, bundle scan, 25 Playwright tests). PR #2 (review follow-ups: scan in the build, value scan, fixture redirects for account and checkout paths, README counts), head `d859338`, squash-merged `7291921`; CI run 48909390661 green (340 unit tests, 30 Playwright tests); independent review GO. Vercel project `lifesupply-catalyst`, Vercel Authentication on all deployments, no environment variables, no domain.
- Deployed host/SHA and exact authorization if applicable: protected Vercel preview; authorisation recorded in STATUS.md decision ARCH-01.
- KPI impact (observed / not yet measurable): not yet measurable; lab performance figures only.
- Open defects and blockers: the prelaunch channel (store owner, ARCH-01 decision 3) for WP-05; COM-03 for any order. Before any token (third small PR): `vercel.json` build command, the 60-versus-73 scanned-file difference, a narrower allowance for Vercel's own public variables, and Node pinned to 24.x. One production deployment was built from the feature branch before PR #1 merged; production now builds from `main`, still behind Vercel Authentication. Owner decision: `main` of the Catalyst repository cannot be branch-protected on the current GitHub plan (GitHub Pro, or accept PR plus independent review as the procedural control). The GraphQL schema is a vendored public snapshot until `pnpm generate` runs against the channel (COM-02). Upgrade to Catalyst 1.17.x before COM-03 enables sign-in.
- Next task: COM-02 catalogue, search, PDP and cart on live channel data.

## Stage closure

Recorded in STATUS.md by the lead when evidence exists. A protected preview is never a cutover and never changes the primary domain.
