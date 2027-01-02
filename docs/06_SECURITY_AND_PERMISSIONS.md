# 06 — Security and Permissions

**Project:** LifeSupply Command Center  
**Document status:** Initial security and permissions specification  
**Prepared:** May 9, 2026

---

## 1. Security Summary

LifeSupply Command Center will contain sensitive customer, financial, supplier, investor, marketing, AI, automation, and strategic business information. Security and permissions must be built into the application from the beginning.

The system must enforce role-based access at both the user interface and server/API layers. No sensitive data should be protected only by front-end hiding. All protected actions must be verified server-side.

---

## 2. Security Principles

The application must follow these principles:

1. Least-privilege access.
2. Role-based permissions.
3. Server-side authorization.
4. Secure credential storage.
5. Audit logging.
6. Human approval for sensitive external actions.
7. Source-of-truth protection.
8. No hardcoded secrets.
9. No client-side API keys.
10. Data export controls.
11. Clear separation between draft, reviewed, approved, and published data.
12. Financial and investor data protection.
13. Customer privacy protection.
14. AI usage logging and guardrails.
15. Supplier automation safety controls.

---

## 3. Authentication Requirements

The application must require login for all management areas.

Requirements:

- Secure session handling.
- Passwordless, OAuth, or password-based login depending on chosen auth provider.
- MFA support preferred for future.
- User status controls: active, invited, suspended, archived.
- Session expiration.
- Protected routes.
- Admin-only user management.

---

## 4. Recommended Roles

## 4.1 Super Admin

Full access to all modules, data, settings, integrations, users, roles, and audit logs.

## 4.2 Executive / Owner

Access to executive dashboard, financial summaries, AI analyst, reports, operations, marketing summaries, investor reporting, and opportunities.

## 4.3 Finance Manager

Access to financial imports, financial summaries, reports, variance analysis, monthly close, and finance-related tasks. Limited access to customer/order data where needed for financial reporting.

## 4.4 Operations Manager

Access to orders, fulfillment, supplier workflows, operational tasks, product/supplier information, and operations dashboards. Limited financial access unless granted.

## 4.5 Marketing Manager

Access to customers, segments, Mailchimp, campaigns, GA4 analytics, product promotion data, AI campaign drafting, and marketing tasks. Restricted access to full financial statements unless granted.

## 4.6 Product Manager

Access to products, catalog, supplier product mapping, pricing, images, categories, margin indicators, and product cleanup tasks.

## 4.6.1 Admin (owner decision, 2026-12-31)

The Product Manager's rights plus `products.approve_bigcommerce_update`, the Product Studio store
permission: publishing approved images and descriptions to the store listings, copying them to the
same product on another store (singly or in the copy-to-store batches), restoring a listing to how
it was before Studio published, making a new supplier product visible and purchasable, and starting
or stopping unattended Product Studio runs. It does not reach store prices
(`pricing.writeback_bigcommerce`), users, roles, feature flags, integrations or system settings,
which stay with the Super Admin. The role is created in production by
`pnpm auth:create-admin-role` (dry run by default), from the seed's `ROLE_PERMISSIONS.Admin`;
the owner assigns it to people from Admin → Users.

Since January 1, 2027 (owner instruction) the Admin role, like the Super Admin, also holds
`marketing.manage_targets`: setting and retiring the Marketing Intelligence targets the campaign
classifications judge against (docs/49 §12). It opens the targets page only, not the rest of
Marketing (`marketing.view`), and a target a Super Admin set is replaced or retired only by a Super
Admin. It is added in production by `pnpm auth:grant-marketing-targets` (dry run by default).

**A Super Admin's work stays theirs (owner decisions, 2026-12-31: "Admin should not be able to
delete or change any Super Admin settings", applied to every role but Super Admin, Product Managers
included).** In Product Studio, no one but a Super Admin may:
- stop or delete a run a Super Admin started;
- clear an upload mark a Super Admin set, on an image or the description, or change their
  main-image choice;
- reject, or revise, a draft a Super Admin marked for upload or chose as the main image;
- edit, reformat or research again a description while a Super Admin's upload mark stands
  (research now also clears any mark on the text it rewrites);
- start a project again over a Super Admin's marks or main-image choice;
- restore a listing a Super Admin published to, or whose pending marks a Super Admin set;
- unlink a listing a Super Admin linked or approved;
- delete a project a Super Admin created.

**What an unattended run did is the run's work.** A mark or main-image choice the run's creator set
while that run was working on this product (from when the run took the product up to when it
finished with it) may be cleared by an Admin, whoever started the run (owner decision, 2026-12-31).
What a Super Admin set by hand, before or after, stays protected; so does anything set while a run
item is unfinished or stalled. When a run's record is deleted its spans are lost, and its marks are
then treated as set by hand.

A Super Admin is whoever holds `admin.manage_roles`, read from their roles now
(`product-studio/super-admin-work.ts`); a person who loses the role loses this protection for their
work. The main-image choice records who chose it and when (`mainImageChosenById`,
`mainImageChosenAt`). The settings pages themselves (users, roles, feature flags, AI settings,
integrations, system settings) need permissions the Admin role does not hold.

The same holds outside Product Studio (owner decisions, 2026-12-31;
`src/server/services/super-admin.ts`). No one but a Super Admin may:
- change, switch off or delete a competitor or a pricing rule a Super Admin created; one created
  before creators were recorded (such as the bootstrapped global rule) counts as a Super Admin's;
- cancel, approve or decide lines on a supplier price update a Super Admin created or approved, or
  start, send, put back or stop a price send on such an update (or one a Super Admin started);
- replace a Super Admin's pricing rule: within a scope their rule governs ahead of newer ones;
- cancel a draft pricing run a Super Admin created.

Owner decisions, January 1, 2027 ("Yes but super admin should not need further approvals if not
needed. Or they can approve their own"):
- **Store rules:** only a Super Admin can set a store rule that overrides a Super Admin's global
  pricing rule. Creating, editing or switching on such a store rule is refused to anyone else, and
  when the governing rule is chosen a store rule someone else set up gives way to a Super Admin's
  global rule (`pricing/rule-resolution.ts`, `pickStoreOrGlobal`).
- **Approvals:** recommendations in a pricing run a Super Admin created are approved or rejected
  only by a Super Admin (`pricing/approvals.ts`); and the store-write approvals on a supplier price
  update (sending its prices, hiding listings, creating products) are decided only by a Super Admin
  when a Super Admin created or approved the update or asked for the approval
  (`approvals/index.ts`, `SUPPLIER_UPDATE_APPROVAL_TYPES`).
- **Self-approval:** a Super Admin may approve their own update, run, recommendation or request, so
  they never wait on a second person. The decision is still recorded and audited with who and
  when. The feature flags stay separate switches.

## 4.7 Customer Service

Access to customer profiles, orders, order status, support tasks, and customer notes. Restricted from full financials, investor data, admin settings, and sensitive integrations.

## 4.8 Investor Relations

Access to approved financial summaries, investor records, investor reports, financing updates, and approved strategic materials. Restricted from raw accounting records unless granted.

## 4.9 External Advisor

Limited read-only access to selected reports, dashboards, or project materials. No exports unless granted. No integration or admin access.

## 4.10 Developer / Technical Admin

Access to technical logs, integration health, API configuration screens, and diagnostics. Should not automatically receive access to sensitive financial/investor content unless required and approved.

---

## 5. Permission Categories

Permissions should be granular and module-based.

### Dashboard

- dashboard.view
- dashboard.executive_view
- dashboard.financial_view
- dashboard.operations_view

### Orders

- orders.view
- orders.update
- orders.export
- orders.manage_exceptions
- orders.approve_external_update

### Customers

- customers.view
- customers.update
- customers.export
- customers.view_consent
- customers.manage_segments

### Products

- products.view
- products.update
- products.export
- products.manage_supplier_mapping
- products.approve_bigcommerce_update

### Suppliers

- suppliers.view
- suppliers.update
- suppliers.manage_portal_settings
- suppliers.view_credentials_reference
- suppliers.run_automation
- suppliers.approve_order_automation

### Financials

- financials.view_summary
- financials.view_detail
- financials.import
- financials.review
- financials.approve
- financials.export
- financials.manage_adjustments

### Marketing

- marketing.view
- marketing.manage_segments
- marketing.draft_campaign
- marketing.approve_campaign
- marketing.export_contacts
- marketing.sync_mailchimp

### Analytics

- analytics.view
- analytics.export
- analytics.manage_ga4_settings

### AI

- ai.use
- ai.use_financial_context
- ai.use_customer_context
- ai.use_investor_context
- ai.view_logs
- ai.approve_output

### Reports

- reports.view
- reports.generate
- reports.edit
- reports.approve
- reports.export
- reports.delete

### Tasks

- tasks.view
- tasks.create
- tasks.assign
- tasks.update
- tasks.complete
- tasks.delete

### Investor Relations

- investors.view
- investors.update
- investors.export
- investors.generate_update
- investors.approve_materials

### M&A / Opportunities

- opportunities.view
- opportunities.update
- opportunities.export
- opportunities.ai_analyze
- opportunities.mark_confidential

### Admin

- admin.manage_users
- admin.manage_roles
- admin.manage_permissions
- admin.manage_integrations
- admin.view_audit_logs
- admin.manage_system_settings

---

## 6. Sensitive Actions Requiring Approval

The following should require explicit approval workflows:

- Sending or approving customer marketing campaigns.
- Exporting customer lists.
- Pushing product changes to BigCommerce.
- Updating product prices externally.
- Updating fulfillment status externally.
- Running supplier order placement automation.
- Approving supplier order submissions.
- Creating financial report packages.
- Approving financial data for management reporting.
- Exporting financial reports.
- Generating investor-facing materials.
- Approving investor-facing materials.
- Deleting records.
- Changing integration settings.
- Rotating or modifying API credential references.
- Giving a user financial/admin/investor access.

---

## 7. Data Protection by Data Type

## 7.1 Customer Data

Protect:

- Email addresses.
- Phone numbers.
- Addresses.
- Order history.
- Consent status.
- Marketing engagement.
- Notes.

Controls:

- Limit export permissions.
- Log customer exports.
- Show consent status.
- Restrict bulk access to authorized roles.
- Protect customer reactivation workflows.

## 7.2 Financial Data

Protect:

- Revenue.
- Gross profit.
- Margins.
- EBITDA.
- Cash.
- AR/AP.
- Adjustments.
- QuickBooks imports.
- Management reports.

Controls:

- Finance/executive roles only by default.
- Approval status before investor/report use.
- Version financial imports.
- Keep management adjustments separate.
- Log report exports.

## 7.3 Supplier Data

Protect:

- Supplier portal details.
- Pricing.
- Cost data.
- Supplier SKU mapping.
- Portal credential references.
- Automation logs.

Controls:

- Secure credential storage.
- No raw passwords in database.
- Limit automation permissions.
- Log supplier automation runs.

## 7.4 Investor and M&A Data

Protect:

- Investor contacts.
- Financing pipeline.
- Acquisition targets.
- Strategic opportunity analysis.
- Valuation notes.
- Board/investor reports.

Controls:

- Role-based access.
- Confidential flags.
- Export logs.
- Approval status on investor materials.

## 7.5 AI Data

Protect:

- Prompts containing internal data.
- Outputs containing financial/customer/investor data.
- Model usage logs.
- Source references.

Controls:

- Role-based context building.
- Prompt/output logging.
- Approval before external use.
- Avoid sending unnecessary sensitive data to models.

---

## 8. API Credential Security

Updated 2026-05-10: Original spec required env-vars-only. Owner explicitly
authorized DB-stored encrypted credentials so admins can manage integration
keys from the UI without filesystem access. The encrypted-vault approach is
now permitted under the rules below.

Requirements:

- Store API keys in environment variables, a secure secret manager, OR the
  encrypted credential vault (see vault rules below).
- Never store raw credentials in plain database fields. Vault entries must be
  encrypted at rest.
- Do not expose secrets to client-side code under any circumstance.
- Rotate keys when needed.
- Log every credential set / update / clear / rotation as an audit event.
- Limit admin access to integration settings via `admin.manage_integrations`.

### Encrypted credential vault rules

- Encryption: AES-256-GCM with a 12-byte random IV per record. The
  authentication tag is stored alongside the ciphertext.
- Master key: a 32-byte value supplied via `MASTER_ENCRYPTION_KEY` env var
  (base64-encoded). The master key is never stored in the database.
- DB stores: `encryptedSecret` (packed iv.tag.ciphertext base64),
  `secretLastFour` (for display), `secretSetAt`, `secretSetById`. The full
  plaintext is never returned by any API or rendered in any view.
- Resolution order at integration call time: env var first (if set), DB vault
  second. This lets dev/CI use env, and production use the vault.
- If `MASTER_ENCRYPTION_KEY` is not set, the vault is disabled — the settings
  UI shows a configuration prompt and integrations fall back to env-only.
- Master key rotation requires re-encrypting every vault row; this is an
  ops-team task, not exposed in the UI.

---

## 9. Audit Logging Requirements

Log:

- Login events.
- Failed login attempts where available.
- User creation/update/deactivation.
- Role and permission changes.
- Data imports.
- Financial data approval.
- Report generation.
- Report export.
- Customer export.
- Supplier automation runs.
- AI prompt/output creation.
- External system updates.
- Integration setting changes.
- Deletions.

Each audit log should include:

- User.
- Action.
- Entity type.
- Entity ID.
- Timestamp.
- Before/after data where appropriate.
- IP/user agent where available.

---

## 10. AI Guardrails

AI must not be allowed to:

- Send emails.
- Push external system updates.
- Place supplier orders.
- Approve financial reports.
- Export customer data.
- Make accounting entries.
- Create investor-facing materials marked as approved.

AI may:

- Draft.
- Summarize.
- Recommend.
- Analyze.
- Classify.
- Explain.
- Prepare reports for review.

---

## 11. Supplier Automation Guardrails

Supplier automation must:

- Use secure credentials.
- Log each step.
- Capture evidence.
- Pause on mismatches.
- Require human approval before order submission unless workflow is explicitly approved for full automation.
- Provide manual override.
- Maintain retry/error logs.

---

## 12. Initial Permission Matrix

| Module | Executive | Finance | Operations | Marketing | Product | Customer Service | Investor Relations | External Advisor |
|---|---|---|---|---|---|---|---|---|
| Executive Dashboard | Full | Limited | Limited | Limited | Limited | No | Limited | Selected |
| Orders | View | Limited | Full | Limited | Limited | View/Update | No | No |
| Customers | View | Limited | View | Full | Limited | View/Update | No | No |
| Products | View | Limited | View | Limited | Full | View | No | No |
| Suppliers | View | No | Full | No | View/Update | No | No | No |
| Financials | Full | Full | Limited | No | Limited | No | Approved Only | Selected |
| Marketing | View | No | No | Full | Limited | No | No | No |
| Analytics | Full | Limited | Limited | Full | Limited | No | No | Selected |
| AI Analyst | Full | Finance Context | Ops Context | Marketing Context | Product Context | Limited | Approved Context | No/Selected |
| Reports | Full | Finance Reports | Ops Reports | Marketing Reports | Product Reports | No | Investor Reports | Selected |
| Tasks | Full | Full for own area | Full for own area | Full for own area | Full for own area | Full for own area | Full for own area | Selected |
| Investors | Full | Approved Financials | No | No | No | No | Full | Selected |
| Opportunities | Full | Limited | Limited | Limited | Limited | No | Limited | Selected |
| Admin | Full | No | No | No | No | No | No | No |

This matrix is a starting point and should be implemented through granular permissions.

## Cost and margin visibility (December 29, 2026)

Product and order cost, margin and gross profit are pricing figures and are shown only to holders of
`pricing.view` (owner decision). That covers the product page, the products list and its CSV export,
the supplier page's mapping costs, the dashboard's low-margin board, the order pages and the orders
CSV export, and Product Studio's project page and PDF. On the AI side it covers the assistant's
`top_products`, `search_orders` and `order_detail` tools (the last also drops the store's raw line
payloads, which carry cost), the AI dashboard snapshots, the agents' `low_margin_products` tool
(skipped without the permission), the SQL tools and `bigcommerce_read` (both now need
`pricing.view`), and the shared dashboard briefing, which carries no per-product margins.
`cost-visibility.test.ts`, `ai-filters.test.ts`, `orders/cost-redaction.test.ts` and the assistant
tool tests hold each of them. Company-level financial figures keep their own
`ai.use_financial_context` and finance permissions.

Stored AI output follows the same rule (owner decision, the same day; `ai/output-access.ts`). An agent
run, analyst answer or assistant reply is written with its author's permissions, so it is readable by
its author and by others only with `pricing.view`: the agent run list and detail, turning another
person's recommendation into a task, the AI Analyst's recent outputs and AI output review all apply
it, and the automation centre shows other people's prompt previews only with it. The shared
dashboard briefing has carried no per-product margins since PR #397; whether a stored one did is read
from its own prompt (the low-margin section heading), and such a briefing is shown, on the page and in
the AI dashboard snapshot, only to `pricing.view` holders. The supplier page's 90-day spend, a sum of
line costs, needs `pricing.view` too. Two consequences, both accepted as they are by the owner on
December 29, 2026: a role with `ai.view_logs` but not `pricing.view` (the seed Developer / Technical
Admin) sees only its own output in AI output review, and keeps no `pricing.view`; and recommendation
text a person turns into a task is readable by every `tasks.view` holder, with no warning and no
narrower task visibility.
`ai/output-access.test.ts` holds each reader.

Market (competitor) asking prices need `pricing.view` as well (owner decision, December 30, 2026;
`product-studio/market-access.ts`). The Pricing pages, Product Intelligence and the assistant's
`competitor_prices` tool already required it; Product Studio and its stored research output did not.
On a project page and in the Studio PDF, a reader without it no longer sees the researched range,
median and basis, the observed sellers' prices and notes, or where the store's price sits against
them; the store's own listed price stays, as it is public on the storefront. Free text the research
wrote (warnings, source notes, the benchmark notes, retailer page titles in the PDF) is withheld from
that reader when it names an amount or a position against the market; withheld warnings are counted
on the page and in the PDF. The PDF route removes the figures from the report data before it renders
and records `includesMarketPrices` in the audit row. Stored research output (`AiOutput` module
`product_studio_research`) carries every observed price whoever ran it, so the AI Analyst's recent
outputs and AI output review show its content only to `pricing.view` holders, its author included
(`MARKET_PRICE_OUTPUT_MODULES` in `ai/output-access.ts`). Under the seeded roles only Super Admin,
Admin and Product Manager can use Product Studio, and all three hold `pricing.view`; the rule guards custom roles.
`product-studio/market-access.test.ts`, `ai/output-access.test.ts` and `cost-visibility.test.ts` hold
it.

Product Intelligence's economics (PI-01, December 30, 2026; `docs/48` §3): each figure carries an
audience in `METRICS` (`product-intelligence/metrics.ts`). Gross profit, margin, contribution before
advertising, break-even ACoS and ROAS, the Profitability view and the cost sources in the Data
sources list need `pricing.view`. Advertising spend, attributed sales, ACoS, ROAS, TACoS and the
other paid-media figures need `marketing.view`. Contribution after advertising and its margin need
both. The seeded Marketing Manager has `marketing.view` without `pricing.view`, so sees no break-even
or contribution figure until the owner decides otherwise (D-5). `product-intelligence.test.ts` and
`metrics.test.ts` hold it.
