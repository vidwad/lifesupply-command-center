# 90-Day Program — File ownership and dependency matrix

**Prepared:** December 9, 2026 (STA-00). Paths are the actual directories in main `f799812`; docs/45 §3.3 gives the conventions this matrix applies. One writer per lane per integration cycle; the lead merges serially.

## 1. Lanes and actual paths

| Lane | Agent | Writes allowed (sole writer) | Reads only / forbidden |
| --- | --- | --- | --- |
| Commerce (Catalyst) | lifesupply-commerce | A separate application location decided by ARCH-01 (outside `src/`, outside the Next root; see `CATALYST_ARCHITECTURE_DECISION.md`), its own tests and deploy config | Must not touch `src/`, `package.json`, `pnpm-lock.yaml`, `vercel.json`, `render.yaml`, `Dockerfile`; must not read the credential vault |
| Data / BI | lifesupply-data | `src/server/services/sales-intelligence/`, `src/server/services/analytics/`, `src/server/services/dashboard/`, `src/server/services/reports/`, `src/server/services/exports/`, `src/server/integrations/bigcommerce/sync/run-reconciliation.ts`, `src/app/(dashboard)/analytics/`, `src/app/(dashboard)/reports/`, `src/app/api/reports/`, `src/app/api/exports/`, `src/server/integrations/ga4/` | `src/server/services/orders/sale-rule.ts` is a shared contract: changes go through a dedicated lead-reviewed PR. `src/server/services/customers/lifetime-metrics.ts` is shared with Growth. |
| Growth | lifesupply-growth | `src/server/services/marketing/`, `src/server/integrations/mailchimp/`, `src/app/(dashboard)/marketing/`, customer lifecycle views under `src/app/(dashboard)/customers/` (new files or clearly bounded additions) | `prisma/schema.prisma` Customer model edits need lead approval; no changes to consent or suppression rules without GATE-08 |
| Catalog / pricing | lifesupply-catalog | `src/server/services/product-studio/`, `src/server/services/pricing/`, `src/server/services/products/`, `src/server/services/suppliers/`, `src/app/(dashboard)/products/`, `src/app/api/product-studio/`, `src/server/integrations/bigcommerce/catalog-publish.ts` and `price-writeback.ts` only with lead review | Publishing and writeback gates (`publish-eligibility.ts`, `writeback-eligibility.ts`, kill-switch set) are not incidental edits |
| Clinic / ops | lifesupply-clinic-ops | `src/server/services/operations/`, `src/server/services/tasks/`, `src/server/services/exceptions/`, `src/app/(dashboard)/operations/`, `src/app/(dashboard)/tasks/`, a new clinic module location agreed with the lead | `src/server/services/orders/` edits coordinated with Data |
| Integration / release | **Lead only** | `prisma/schema.prisma`, `prisma/migrations/`, `package.json`, `pnpm-lock.yaml`, root `CLAUDE.md`, `.github/`, `render.yaml`, `render.staging.yaml`, `vercel.json`, `Dockerfile`, `src/server/auth/`, `src/server/permissions/`, `src/server/services/feature-flags/`, `src/lib/feature-flags.ts`, `src/lib/permissions.ts`, `src/instrumentation.ts`, `src/worker.ts`, `src/server/inngest/`, `docs/RELEASE_READINESS_STATUS.md`, `docs/20_*` | Any schema or scheduled-job change is a Class B integration stage |
| Program records | **Lead only** | `docs/45_90_DAY_MULTI_AGENT_EXECUTION_PLAN.md`, `docs/90-day-program/**` | |
| Corporate public site | website workstream (separate instructions) | `src/components/public-site/`, `src/lib/public-site/`, `src/app/(public)` routes, `public/lsh/`, `docs/website-development/`, `docs/website-consolidation/` | Not part of this program; do not mix storefront work into it |
| Independent review | lifesupply-release-review | nothing | Read-only |

## 2. Shared contracts (one owner, frozen before parallel implementation)

| Contract | Owner | Consumers | State |
| --- | --- | --- | --- |
| Sale rule (`src/server/services/orders/sale-rule.ts`) | Lead (policy: DAT-POL) | Data, Growth, Catalog, dashboard | In force; D-1/D-2/D-3 open |
| Customer lifetime metrics (`src/server/services/customers/lifetime-metrics.ts`) | Data | Growth, customers pages | Recomputed at the end of every order sync |
| Product department mapping (top-level store category; brand buckets excluded) | Data | Reports, Catalog | Only in the Nov 12 analysis; not yet a service |
| Commerce event dictionary (ANL-01) | Data, with Commerce | Catalyst, GA4 | Not started; blocked on GA4 (DAT-POL-7) and ARCH-01 |
| Replenishment interval model (MKT-01) | Growth | Reports, customers page | Not started; read-only |
| Catalyst ↔ Command Center boundary | Lead | Commerce | No shared code; Catalyst reads BigCommerce directly; Command Center stays analytical |

## 3. What may proceed in parallel now

| Work | Lane | Blocked by | Touches shared files? |
| --- | --- | --- | --- |
| DAT-01 read-only data-readiness scorecard | Data | nothing | no |
| MKT-01 replenishment signal and cohort preview (read-only, no send) | Growth | nothing for the computation; MKT-GO and GATE-08 for any send | no |
| COM-01 fixture-backed Catalyst shell in its own location | Commerce | ARCH-01 for location/hosting; nothing for a fixture shell once location is agreed | no |
| Scheduled incremental syncs | Lead | owner approval (Class B: automatic external reads; worker load) | yes (`src/server/inngest/`, `src/worker.ts`) |
| D-2 mapping change, D-3 seed removal | Lead | DAT-POL | yes (sync mapper, production data) |
| CAT-01 candidate queue (read-only ranking) | Catalog | DAT-01 department mapping | no |
| PRC-01 | Catalog | supplier cost source (none exists) | no |

Two agents never share a branch. Each implementation branch is named `claude/90d-<package>-<slug>` and based on current main (or a merged dependency).
