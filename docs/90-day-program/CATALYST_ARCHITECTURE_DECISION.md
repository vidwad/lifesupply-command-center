# ARCH-01 — Catalyst commerce frontend: architecture decision paper

**Prepared:** December 9, 2026 (STA-00), from the lifesupply-commerce specialist's read-only research and the lead's integration review. **Status:** DECIDED December 11, 2026: Option A with the recommended defaults (§8). Until then: RECOMMENDATION. As of December 9 no repository, Vercel project, BigCommerce channel, storefront token or preview host existed; STATUS.md (COM-01) records what has since been created. No repository, Vercel project, BigCommerce channel, storefront token or preview host exists. This paper exists so the owner can decide ARCH-01 once; COM-01 builds beyond fixtures only after that decision.

## 1. What is live today (verified December 9, 2026 from public pages, no sign-in)

- **lifesupply.ca and wellmartmedical.com are BigCommerce Stencil storefronts on channel 1**, priced in CAD, fronted by Cloudflare, with the BigCommerce page-builder layer (Makeswift headers) present. The store hash appears in every public CDN URL and is not a secret; API tokens are.
- **URL inventory, lifesupply.ca:** flat `/{slug}/` addresses for categories, brands and products alike; platform routes `login.php`, `cart.php`, `/checkout`, `account.php`, `xmlsitemap.php`; sitemap of about 919 categories, 465 brands, 19 pages and roughly 33,800 product URLs; a category page carries 14 search facets; robots disallows the platform routes and facet parameters. GA4 and Bing tags are installed on both stores.
- **Representative products for the first preview:** a simple insulin syringe (`AM 22-6005`, CAD 22.99), a compression stocking with one option set (`KND 3634LF`, option label not readable without sign-in), and a glove case whose pack size is encoded in the SKU string rather than as a variant (`Medline MDS192074 Case`). Product pages show price without tax, "Shipping: Calculated at Checkout", an empty bulk-pricing container, and a publicly displayed supplier product id (`BBMProdID`), which is a content decision to carry or drop.
- **Accounts and B2B:** standard account creation and login with reCAPTCHA; no B2B Edition, buyer portal, "login for pricing" or quote markers. Customer groups and price lists are admin-only and **unknown**.
- **Payment, shipping, tax:** footer-level only (PayPal, Visa, Mastercard, Amex; UPS; free shipping over $99 in Canada). Gateway, tax provider and shipping zones are **unknown** until a store admin confirms them.
- **Command Center today** talks to BigCommerce only through the admin REST API with vault-held store hash and token; it has no Storefront GraphQL, channel or storefront-token code. Its two write paths are narrow and gated (one product image and description; the sale price).

## 2. What the official documentation says (read December 9, 2026)

- Catalyst is a Next.js App Router storefront on the Storefront GraphQL API. The CLI `pnpm create @bigcommerce/catalyst@latest` produces a **standalone application** (a copy of `core/`, not the monorepo), logs into the store in the browser, and **creates a new storefront channel or links an existing one**. Creating a channel does not change channel 1. Prerequisites: Node 24, corepack pnpm, and a control-panel user with Manage/Create/Edit Channels, Install Applications and **Create store-level API Accounts** (a high-risk permission the store owner holds).
- Catalyst 1.16 pins Next 16.4, React 19.1 and next-auth 5 beta 30; the Command Center pins Next 16.2, React 19.2 and next-auth beta 31. A shared `package.json` is not possible.
- Required environment: `BIGCOMMERCE_STORE_HASH`, `BIGCOMMERCE_CHANNEL_ID`, `BIGCOMMERCE_STOREFRONT_TOKEN` (private, carries the Customer scope, server-only), `AUTH_SECRET`; an unauthenticated token for the browser proxy; a REST `BIGCOMMERCE_ACCESS_TOKEN` only for customer-group, B2B and testing features; the only public variable is the CDN hostname. Storefront tokens need allowed CORS origins from June 30, 2026 (enforced March 31, 2027).
- **Checkout is BigCommerce's hosted, redirected one-page checkout.** The GraphQL API does not handle payments; GraphQL checkout mutations create an incomplete order until the Payments API runs. Unsupported today: file-upload options, buy online pick up in store, buy-now from the product page.
- Customer login returns a customer access token; **a customer can sign in on only one device**, so a test login on a real account logs that customer out elsewhere.
- Launch sequence: create channel in `prelaunch` → set the site's main URL and a **checkout URL that is a subdomain of the storefront domain** → set channel 1 Inactive and the Catalyst channel Active → CNAME to `store-{hash}-{channel}.mybigcommerce.com`. Rollback is the reverse. **Orders can be placed on a prelaunch channel**, so test orders would reach the live store and the Command Center's order sync.
- Hosting: BigCommerce Storefront Hosting (closed beta) or Vercel (Next.js preset, runtime cache, no extra setup). Vercel deployment protection: Standard Protection and Vercel Authentication are free on all plans; password protection is a paid add-on. Automatic `noindex` on previews is not confirmed in the documentation read, so the app must set `X-Robots-Tag: noindex` and a disallowing robots file itself.

## 3. Options

| Option | Description | Isolation | Effort to first preview | Risks | Owner decisions needed |
| --- | --- | --- | --- | --- | --- |
| **A (favoured): dedicated repository + own Vercel project + prelaunch channel** | Scaffold with the official CLI into a new repository; its own CI (typecheck, lint, test, build, bundle-secret scan); Vercel project with Vercel Authentication and `noindex`; Catalyst channel created in `prelaunch` by the store owner | Structural: no shared files with this repository, no vault access, no version conflict | Low once the repo and channel exist; a fixture shell can start the same day | New repository and project need authorization (docs/45 §6.1); credential custody rules must be written before the first token exists | Repository name and admins; Vercel project and protection method; who creates the channel; token custody |
| B: in-repo top-level `catalyst/` directory | Second app inside this repository | Weak: `tsconfig`, ESLint, Prettier, vitest and the Dockerfile (`COPY . .`, no `.dockerignore`) all see the directory; needs a lead integration PR and a second lockfile and CI job; every merge deploys Render and Vercel while DEC-12 is open | Medium | Collision with lead-only files; Render image grows; confusion between the three surfaces | Only if a separate repository is refused |
| C: One-Click Catalyst on BigCommerce Storefront Hosting | Admin-driven, beta | Isolated from this repo but outside our CI and review | Fastest to a clickable preview | Beta availability; Makeswift-centric; no review control | Acceptable only as a throwaway demonstration |

**Checkout and accounts, all options:** use the redirected hosted checkout; do not build GraphQL checkout or any payment handling. Existing customers keep their logins because the customer database is the same; test only with dedicated test customers. Defer customer-group and price-list features until an admin confirms whether they exist. LifeSupply.ca first; Wellmart and Balkowitsch out of scope for COM-01.

## 4. Recommendation

Option A. It is the only option that satisfies docs/45 §2.2 (no second app in the Command Center root) and the ownership matrix without lead-only edits, and it gives the cutover a clean rollback (channel status and DNS only). The Stencil storefront stays live throughout; nothing in this program touches it until COM-05 is explicitly authorized.

## 5. What can start before any credential exists (COM-01 first slice)

A **fixture-backed Catalyst shell** in the dedicated repository (or, if the owner chooses B, under `catalyst/`): home, one category and the three representative product pages above, sourced from public pages only; a visible "Demonstration: fixture data" banner; the GraphQL client pointed at a local mock covering only those routes (labelled low fidelity, since Catalyst's generated fragments are extensive); `X-Robots-Tag: noindex` on every route; Vercel Authentication on the project; the bundle-secret scan in CI. The complementary, fully credential-free deliverable is the baseline inventory in §1, written into the COM-01 brief as the cutover's "before" record.

## 6. Security and operating rules for the commerce surface

1. The private storefront token is server-only and lives in the Catalyst Vercel project's environment, never in this repository's vault, the corporate-site project, a client bundle or a prompt. Extend the bundle scan with a JWT pattern.
2. Three surfaces, three credential homes: storefront (Catalyst project), Command Center (Render vault), corporate site (none).
3. A prelaunch channel can take real orders; before any order test, agree a test-customer naming convention and how the Command Center's sale rule treats those orders (DAT-POL).
4. Payment-gateway test mode is store-wide; any payment test needs named authorization (COM-03, COM-GO).
5. Verify product channel assignment on the new channel before reporting a product page as working; unassigned products return 404.
6. DNS and Cloudflare ownership for a future `checkout.` subdomain is unknown; record the owner before COM-04.
7. Orders carry no channel id in the Command Center today (DATA_KPI_GAP_REGISTER.md §2.8); capture it and rule on test-channel orders before any order is placed on the new channel.
8. The storefront token's CORS origin allowlist names only the preview and, later, the production hosts.
9. Vercel environment scoping (preview versus production), least-privilege project access, and a token rotation and revocation runbook with named holders are written before the first token is issued.
10. No production GA4 or Bing tags on the preview; synthetic test customers only, with cleanup; no customer personal data in Vercel logs.
11. The CLI scaffold's lockfile is pinned and reviewed for supply-chain risk; the bundle scan also checks `NEXT_PUBLIC_*` names and environment variable names, not only token shapes.
12. Security headers (CSP, HSTS) on the preview from the first deployment.

Items 7 to 12 were added from the independent release review of December 9, 2026.

## 7. Decisions for the owner (ARCH-01)

1. Dedicated GitHub repository (name, organization, admins) or in-repo `catalyst/`.
2. Separate Vercel project and its protection method (Vercel Authentication, free; or password, paid).
3. Who creates the Catalyst channel (store owner, via the CLI) and whether the plan includes Multi-Storefront.
4. Custody of the private storefront token; whether to issue a REST access token for customer-group features (recommend defer).
5. Confirm redirected hosted checkout and the future checkout subdomain and its DNS owner.
6. Accept the single-device login behaviour and designate test customers and an order convention.
7. Core Catalyst versus the Makeswift variant.
8. LifeSupply.ca first; Wellmart and Balkowitsch later.

Until decisions 1 to 3 are recorded, COM-01 is BLOCKED beyond the fixture shell and the baseline inventory.

## 8. Decision record (December 11, 2026)

The owner accepted the recommendation ("please proceed") on December 11, 2026. The lead applied the paper's recommendation where it states one (decisions 2, 3, 4, 5 and 8). Where it states none (the admins in decision 1, and decisions 6 and 7), the lead's proposal is marked as such and the owner may override it:

1. **Repository:** a dedicated private repository, `vidwad/lifesupply-catalyst`; vidwad is its only admin (lead's proposal). Nothing is added to this repository.
2. **Hosting:** its own Vercel project in the same team as the corporate site, protected by Vercel Authentication on every deployment; no custom domain.
3. **Channel:** the store owner creates the Catalyst channel in `prelaunch` through the CLI when the live-data preview starts. Whether the plan includes Multi-Storefront is for the store owner to confirm at that point. Until then COM-01 builds on fixtures only.
4. **Tokens:** the private storefront token lives only in the Catalyst Vercel project's environment, server-only. No REST access token for now (deferred).
5. **Checkout:** BigCommerce's redirected hosted checkout. The checkout subdomain and its DNS owner are recorded before COM-04.
6. **Accounts (lead's proposal):** the single-device login behaviour is accepted for the preview, with dedicated test customers only; acceptance for real customers is revisited at COM-04 and COM-GO. Test customers and the test-order convention are set at COM-03, with DAT-POL-8 (channel orders in the sale rule), before any order is placed.
7. **Variant (lead's proposal):** core Catalyst, not the Makeswift variant.
8. **Scope:** LifeSupply.ca first; WellmartMedical.com and Balkowitsch later.

The §6 rules apply from the first commit. The Stencil storefront and channel 1 are untouched; COM-05 remains a separate authorisation.
