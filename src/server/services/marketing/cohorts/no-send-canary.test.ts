/**
 * MKT-01 WP-06: the cohorts page and the services behind it have no send,
 * export or sync path. A cohort on screen is not an audience; MKT-GO decides
 * any audience, content and send. This canary is the grep half of the
 * reviewer's evidence; browsing is the other half.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const PAGE_DIR = "app/(dashboard)/marketing/cohorts";
const FILES = [
  `${PAGE_DIR}/page.tsx`,
  "server/services/marketing/cohorts/lifecycle-cohorts.ts",
  "server/services/marketing/cohorts/index.ts",
  "server/services/customers/replenishment.ts",
];

describe("MKT-01 no-send canary", () => {
  it.each(FILES)("%s names no email platform, network call, file export or send", (file) => {
    const text = read(file);
    expect(text).not.toMatch(/mailchimp/i);
    expect(text).not.toMatch(/\bfetch\(/);
    expect(text).not.toMatch(
      /MARKETING_EXPORT_CONTACTS|MARKETING_SYNC_MAILCHIMP|MARKETING_DRAFT_CAMPAIGN/,
    );
    expect(text).not.toMatch(/text\/csv|Content-Disposition|\.xlsx|toCsv|exportTo|exportCampaign/);
    expect(text).not.toMatch(/\.send\(|sendMail|sendCampaign|sendEmail|createDraft|addListMember/);
    expect(text).not.toMatch(/"use server"|<form|<button|action=|formAction|revalidatePath/);
    expect(text).not.toMatch(/@\/server\/integrations\//);
  });

  it("the page directory holds only the page: no route handler, action or client component", () => {
    expect(readdirSync(join(ROOT, PAGE_DIR)).sort()).toEqual(["page.tsx"]);
  });

  it("the page is behind the marketing view permission and says what it is", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    // JSX prose wraps at the formatter's whim; compare it with one space between words.
    const prose = page.replace(/\s+/g, " ");
    expect(page).toContain("await requirePermission(PERMISSIONS.MARKETING_VIEW);");
    expect(page).toContain('data-testid="consent-banner"');
    expect(page).toContain('data-testid="cohorts-stamp"');
    expect(page).toContain('data-testid="cohorts-freshness"');
    expect(prose).toContain("UTC until DAT-POL-5");
    expect(prose).toContain("no send, export or sync exists on this page");
    expect(prose).toContain("refreshed every 30 minutes");
    expect(prose).toContain("Eligible counts are 0 until a consent source exists");
    // The services are reached through their index, not any integration.
    expect(page).toContain('from "@/server/services/marketing/cohorts"');
  });

  it("the marketing page links to it exactly once", () => {
    const marketing = read("app/(dashboard)/marketing/page.tsx");
    expect(marketing.match(/href="\/marketing\/cohorts"/g)).toHaveLength(1);
  });
});
