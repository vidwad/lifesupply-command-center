/**
 * MKT-02a: the drafts service and its page have no delivery, export, sync or
 * write path. A draft on screen is a preview for a human; MKT-GO decides
 * any audience, content and delivery. This canary is the grep half of the
 * reviewer's evidence; browsing is the other half.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const PAGE_DIR = "app/(dashboard)/marketing/replenishment-drafts";
const SERVICE_DIR = "server/services/marketing/replenishment-drafts";
const FILES = [
  `${PAGE_DIR}/page.tsx`,
  `${SERVICE_DIR}/templates.ts`,
  `${SERVICE_DIR}/control-group.ts`,
  `${SERVICE_DIR}/preview.ts`,
  `${SERVICE_DIR}/index.ts`,
];

describe("MKT-02a no-send canary", () => {
  it.each(FILES)("%s names no email platform, network call, file export, form or send", (file) => {
    const text = read(file);
    expect(text).not.toMatch(/mailchimp/i);
    expect(text).not.toMatch(/\bfetch\(/);
    expect(text).not.toMatch(
      /MARKETING_EXPORT_CONTACTS|MARKETING_SYNC_MAILCHIMP|MARKETING_DRAFT_CAMPAIGN|MARKETING_APPROVE_CAMPAIGN/,
    );
    expect(text).not.toMatch(
      /text\/csv|Content-Disposition|\.xlsx|toCsv|\bcsv\b|exportTo|exportCampaign/i,
    );
    expect(text).not.toMatch(
      /\.send\(|sendMail|sendCampaign|sendEmail|sendMessage|createDraft|addListMember|draftReactivationCampaign|requestCampaignApproval/,
    );
    expect(text).not.toMatch(
      /"use server"|<form|<button|<input|action=|formAction|revalidatePath|redirect\(/,
    );
    expect(text).not.toMatch(/@\/server\/integrations\//);
    expect(text).not.toMatch(
      /@\/server\/services\/marketing\/campaigns|program-builder|campaign-streams/,
    );
    // No row written: no Prisma mutation, no audit row, no cache write of its own.
    expect(text).not.toMatch(
      /prisma\.\w+\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\(/,
    );
    expect(text).not.toMatch(/\$executeRaw|\$transaction|writeAudit|@\/server\/audit/);
    // No AI call during coding or at run time.
    expect(text).not.toMatch(/openai|aiCall|getOpenAiClient/i);
  });

  it("the page directory holds only the page: no route handler, action or client component", () => {
    expect(readdirSync(join(ROOT, PAGE_DIR)).sort()).toEqual(["page.tsx"]);
  });

  it("the service directory holds only the modules and their tests", () => {
    const files = readdirSync(join(ROOT, SERVICE_DIR)).sort();
    expect(files.filter((f) => !f.endsWith(".test.ts"))).toEqual([
      "control-group.ts",
      "index.ts",
      "preview.ts",
      "templates.ts",
    ]);
  });

  it("the page is behind the marketing view permission and says what it is", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    const prose = page.replace(/\s+/g, " ");
    expect(page).toContain("await requirePermission(PERMISSIONS.MARKETING_VIEW);");
    expect(page).toContain('data-testid="offline-preview-banner"');
    expect(page).toContain('data-testid="drafts-stamp"');
    expect(prose).toContain("Offline preview");
    expect(prose).toContain("Nothing is sent, exported or synced");
    expect(prose).toContain(
      "Every entry is ineligible until a consent source exists (MKT-CONSENT)",
    );
    expect(prose).toContain("MKT-GO decides any send");
    expect(prose).toContain("UTC until DAT-POL-5");
    expect(page).toContain('from "@/server/services/marketing/replenishment-drafts"');
    expect(page).toContain('from "@/server/services/marketing/cohorts"');
  });

  it("the cohorts page links to it exactly once and the marketing page not at all", () => {
    const cohortsPage = read("app/(dashboard)/marketing/cohorts/page.tsx");
    expect(cohortsPage.match(/href="\/marketing\/replenishment-drafts"/g)).toHaveLength(1);
    const marketing = read("app/(dashboard)/marketing/page.tsx");
    expect(marketing).not.toContain("/marketing/replenishment-drafts");
  });
});
