# STA-00 — Current-state assessment (verified facts versus assumptions)

**Prepared:** December 9, 2026 by the coordinating lead. **Base:** main `f799812e986fa4121c4fa790a7159ef1b6b2d47a` (PR #289, December 2, 2026); planning package PR #290 (`claude/90-day-multi-agent-roadmap`, CLEAN, unmerged at the time of writing). This stage's branch `claude/90d-sta-00-commissioning` is stacked on that planning branch and is rebased onto main once #290 merges.

Every row below says how it was verified. "Repo" means read from the checked-out source; "Live" means read from the production systems by a read-only path on December 9, 2026; "Assumption" means not yet verified and must not be relied on. Live figures reported by a specialist agent are marked "(specialist)"; the independent release reviewer had no production access and verified repository evidence only. Dollar values are withheld from this public repository; counts and ratios are published.

## 1. Code, CI and deployment

| Item | State | How verified |
| --- | --- | --- |
| Latest main | `f799812` (Dec 2, 2026) | Repo, `git log origin/main` |
| Open PRs | #290 (this program's plan, docs and agent definitions only); #58 "Net Sales: include refunds in gross, deduct them as their own line" (opened Aug 24, 2026, stale, overlaps DAT-POL and must be reconciled or closed, not merged blind) | Live, `gh pr list` |
| Render web `lifesupply-cc-web` | live on `f799812`, deploy `dep-dc84kkrbc2fs738o8ce0`, Dec 2 16:44 UTC | Live, Render API |
| Render worker `lifesupply-cc-worker` | live on `f799812`, deploy `dep-dc84kkrbc2fs738o8c80` | Live, Render API |
| Render cron `lifesupply-cc-audit-retention` | present; daily 03:15 UTC | Repo (`render.yaml`), Live (service list) |
| Vercel public site (project `lifesupply-command-center`) | production READY on `f799812`, `dpl_9QKerqW7pJ4YUvyzBYXB88VgVxpg`; builds with `pnpm public-web:build`, database-free | Live, Vercel API; Repo (`vercel.json`) |
| Auto-deploy | `render.yaml` declares `autoDeploy: true` on `main` for web, worker and cron; the web Dockerfile runs migrations on deploy; Vercel builds every merge. DEC-12 (release branch) is still open. Every merge to main is a production deploy. | Repo (`render.yaml`, `docs/RELEASE_READINESS_STATUS.md` §9) |
| CI | `ci.yml`: job "Typecheck + lint + format + tests" (Node 24, typecheck, lint, format:check, vitest) and job "Production build" (`pnpm build`); both required on main since Nov 10, 2026 (administrators included). `staging-smoke.yml` is manual (`workflow_dispatch`). | Repo (`.github/workflows`), branch protection recorded in `docs/RELEASE_READINESS_STATUS.md` §4.1 |
| Toolchain | Node ≥ 24, pnpm 10.0.0, Next 16.2, React 19.2, Prisma 6, next-auth 5 beta, Inngest 4, OpenAI SDK 6, Playwright 1.63; 37 Prisma migrations | Repo (`package.json`, `prisma/migrations`) |
| Staging | None exists; `render.staging.yaml` prepared, not applied (BLK-02) | Repo |
| Phase 11 | No launch gate accepted; GATE-01..10 "Not Started"; DEC-04..15 open; DEC-16 (feature development reopened) and DEC-17 (OpenAI only) recorded | Repo (`docs/RELEASE_READINESS_STATUS.md` §6, §9) |

## 2. Production feature flags (live, December 9, 2026)

| Flag | Value | Meaning for this program |
| --- | --- | --- |
| external.writebacks | **true** | Platform gate for BigCommerce writes is open; the per-feature gates below still decide |
| product_studio.enabled / image_generation / autopilot / publish | **true** | Product Studio can research, draft, auto-review and publish images/descriptions to BigCommerce under its approval controls; CAT-GO still governs any pilot publish |
| pricing.intelligence | true; pricing.writebacks **false** | Recommendations only; no price writes (PRC-GO) |
| mailchimp.send | **false** | No campaign sends (MKT-GO) |
| ai.actions | false; ai.live_voice true | Assistant reads and drafts; no autonomous actions |
| supplier.automation / supplier.order_submit | false | No supplier portal automation or ordering (INV-GO) |
| quickbooks.writebacks, forecasting.enabled, investor.distribution | false | Unchanged by this program |

## 3. Integrations and data freshness (live)

| Source | Connection | Last successful sync | Note |
| --- | --- | --- | --- |
| BigCommerce LifeSupply.ca | configured | orders full Nov 18 04:41 UTC; orders incremental Nov 17; products incremental Nov 24; products full Aug 24; customers incremental Nov 17; customers full May 14 | **No sync has run in the last 7 days.** Nothing in the code schedules a sync; the Products, Customers and Orders pages have manual Full/Incremental buttons. Data is three weeks stale on Dec 9. |
| BigCommerce WellmartMedical.com | configured | same dates as above | 1 to 8 sale orders a month; history only partly synced |
| BigCommerce Balkowitsch Worldwide | configured, **never synced** | none | Third store in the connection table; no orders, products or customers in the Command Center |
| GA4 (LifeSupply.ca, WellmartMedical.com) | **not configured** | none | Conversion, traffic, bounce, device, location cannot be reported (DEC-07) |
| Mailchimp | **not configured** | none | Audience sync and draft export cannot run; `marketing_contacts` holds 7 rows |
| QuickBooks Online | **not configured** | none | Financial summaries come from imports when present; no live accounting read (DEC-06) |
| OpenAI | configured | n/a | Live voice on since Nov 8; daily caps $50 / $10 |
| Supplier portal BBM01 | configured | n/a | Read-only prototype; flags off |

## 4. Data coverage snapshot (live, bounded read-only queries)

| Measure | Value | Classification |
| --- | --- | --- |
| LifeSupply.ca sale orders by month (sale rule, UTC) | Aug 2026 472; Sep 486; Oct 534; Nov 1–17 307 | measured (stale after Nov 17); values withheld |
| WellmartMedical.com sale orders by month | 1 (Aug), 3 (Sep), 6 (Oct), 8 (Nov 1–16) | measured; history partial |
| Sale order lines since May 1, 2026 | 4,670 lines | measured |
| Lines with no product link | 259 of 4,670 since May 1 (5.5%); 1.7–2.3% of lines in Sep–Nov (specialist) | measured; product deleted from store or never synced |
| Lines carrying a unit cost | **14 of 4,670 since May 1 (0.3%)**; 1 of 1,895 in Sep–Nov (specialist); 4 lines carry a supplier. `unitCost` is 0, not null, when the store sends no cost | measured: **cost coverage is effectively zero** |
| Supplier products with a preferred cost | 14 rows total in `supplier_products` | measured: no landed-cost base exists for PRC-01 |
| Customers with a known consent status | **0 of 74,597** registered customers (`consentStatus = unknown` for all) | measured: MKT-01 eligibility cannot be evidenced from the customer table today |
| Customers with a classified type | **0 of 74,597** (`customerType = unknown`) | measured: individual vs institution is inferred from company name only |
| BigCommerce accounts with orders but no customer record | 2,048 accounts (Nov 2026 analysis); 713 distinct accounts behind 56% of Sep–Nov LifeSupply.ca sale orders (specialist) | measured; customers full sync last ran May 14. Root cause: the three sync jobs shared one watermark (DATA_KPI_GAP_REGISTER.md §2.1), fixed in PR #291 |
| Seed data in production | 10 customers (`sourceSystem = seed`; docs/42 D-3 counted 8 in November, the Dec 9 read found 10); 16 financial summaries and 60 website metrics (specialist, DATA_KPI_GAP_REGISTER.md §2.4); 5 campaigns dated May 11, 2026 ("Spring Reactivation", "May Clinic Promo", …) with 3 marked sent; 7 marketing contacts | measured: demonstration rows live in production (GATE-09) |
| Products retired because the store deleted them | 17 on Nov 12, 2026 | measured |
| Database | Render Postgres `basic-256mb`, 0.1 CPU, 1.5 GB of data; whole-table scans take about a second; concurrent heavy queries starve each other (docs/44) | measured |

## 5. Surfaces that must stay separate

| Surface | Where | Status |
| --- | --- | --- |
| LifeSupply.ca and WellmartMedical.com storefronts | BigCommerce Stencil themes on channel 1, CAD, behind Cloudflare; **verified December 9, 2026** from public markup and headers by the commerce specialist (no sign-in) | Live, serving customers; untouched by this repository |
| Catalyst commerce frontend | does not exist: no repo, app, channel, Storefront token or preview host | ARCH-01 decision open |
| Command Center | this repository on Render (web, worker, Postgres) | live on `f799812` |
| LifeSupply Health corporate site | this repository's public-mode build on Vercel, `noindex`, no custom domain; `lifesupplyhealth.com` still on WordPress | live on `f799812`; cutover blocked (website Stage 10) |

## 6. Assumptions still to verify

- The storefront's checkout configuration (payment gateway, tax provider, shipping zones, customer groups, price lists) can only be inferred from public pages until a store admin provides read access; the theme itself is verified Stencil.
- Product Studio unattended runs published descriptions and images for 137 of the top 200 products by revenue between October 23 and November 17, 2026 (live, growth specialist); these publishes predate the program and CAT-GO.
- Whether BigCommerce "Incomplete" orders (docs/42 D-2) should count as sales is an owner decision; present behaviour counts the non-declined ones.
- The `campaigns` and `marketing_contacts` rows are seed data (names and dates match `prisma/seed.ts`); confirm before deleting anything.
- Refund amounts come from `refundedTotal` on the order header; whether goods were returned is not recorded.

## 7. Immediate consequences for the program

1. **Data is stale, syncs are manual, and until PR #291 the incremental windows were wrong.** The three sync jobs shared one watermark, so customers and orders incrementals looked back only hours; PR #291 (DAT-01a) derives each entity's window from its own last successful run. Recovery of the accounts already missed needs a customers **full** sync, an owner action (DAT-POL-4). A scheduled nightly incremental sync is the next highest-leverage data change, but it is a Class B behaviour change and is proposed for owner approval, not applied in STA-00.
2. **Cost coverage is ~0%.** PRC-01 (cost, price, inventory worksheet) cannot start on real data; it needs a supplier cost source first (owner decision on cost supply: supplier price lists, QuickBooks item costs or manual entry for the 6–9 pilot SKUs).
3. **Consent is unknown for every customer.** MKT-01 can compute replenishment signals and cohort sizes read-only, but cannot label anyone "eligible" until Mailchimp is connected or a consent basis is recorded. Transactional B2B reorder reminders need the CASL review GATE-08 / DEC-08 before any send.
4. **Seed rows in production** (customers, campaigns, contacts) must be isolated or removed before any marketing or reporting view is trusted (GATE-09, D-3).
5. **Every merge deploys.** Until DEC-12 is decided, the program treats main as production and merges serially after review; documentation PRs still trigger builds.
