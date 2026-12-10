/**
 * OPS-01a: the service-exception worklist, its draft and its page have no
 * path to the customer. The draft is text on a screen for a human to review;
 * the only write is one task through the tasks service, behind tasks.create.
 * This canary is the grep half of the reviewer's evidence.
 */
import { readdirSync, readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

const ROOT = join(__dirname, "../../..");
const read = (rel: string) => readFileSync(join(ROOT, rel), "utf8").replace(/\r\n/g, "\n");

const PAGE_DIR = "app/(dashboard)/operations/service-exceptions";
const FILES = [
  `${PAGE_DIR}/page.tsx`,
  `${PAGE_DIR}/actions.ts`,
  `${PAGE_DIR}/row-tools.tsx`,
  "server/services/operations/service-exceptions.ts",
  "server/services/operations/draft-customer-update.ts",
];

describe("OPS-01a no-send canary", () => {
  it.each(FILES)("%s imports no email, campaign, model or store-write module", (file) => {
    const text = read(file);
    expect(text).not.toMatch(/mailchimp|resend|nodemailer|sendgrid|postmark|twilio/i);
    expect(text).not.toMatch(/from "openai"|getOpenAiClient|@\/server\/ai\//);
    expect(text).not.toMatch(/@\/server\/integrations\//);
    expect(text).not.toMatch(/catalog-publish|price-writeback|bigcommerce\/client/);
    expect(text).not.toMatch(/\bfetch\(/);
    expect(text).not.toMatch(/\.send\(|sendMail|sendEmail|sendCampaign|sendMessage|createDraft/);
    expect(text).not.toMatch(/inngest/i);
    expect(text).not.toMatch(/text\/csv|Content-Disposition|toCsv|exportTo/);
  });

  it("the services write nothing: no prisma mutation, no audit, no server action", () => {
    for (const file of [
      "server/services/operations/service-exceptions.ts",
      "server/services/operations/draft-customer-update.ts",
    ]) {
      const text = read(file);
      expect(text).not.toMatch(
        /\.(create|update|upsert|delete|createMany|updateMany|deleteMany)\(/,
      );
      expect(text).not.toMatch(/\$executeRaw|\$transaction/);
      expect(text).not.toMatch(/writeAudit|"use server"|revalidatePath/);
    }
  });

  it("the draft module reads only the record it is given", () => {
    const text = read("server/services/operations/draft-customer-update.ts");
    expect(text).not.toMatch(/prisma|@\/server\/db/);
    expect(text).not.toMatch(/customerName|firstName|lastName|email|phone|address/i);
  });

  it("the page directory holds the page, one server action with its test, and the client row tools", () => {
    expect(readdirSync(join(ROOT, PAGE_DIR)).sort()).toEqual([
      "actions.test.ts",
      "actions.ts",
      "page.tsx",
      "row-tools.tsx",
    ]);
  });

  it("the one server action creates a task through the tasks service behind tasks.create", () => {
    const actions = read(`${PAGE_DIR}/actions.ts`);
    expect(actions.match(/export async function/g)).toHaveLength(1);
    expect(actions).toContain("await requirePermission(PERMISSIONS.TASKS_CREATE);");
    expect(actions).toContain('import { createTask } from "@/server/services/tasks";');
    expect(actions).toContain('action: "operations.service_exception.action_assigned"');
    // It re-reads the live order; it does not trust the form for anything but the id.
    expect(actions).toContain("await loadServiceExceptionEntry(orderId)");
    // The only prisma call is the duplicate check.
    expect(actions.match(/prisma\.\w+\.\w+\(/g)).toEqual(["prisma.task.findFirst("]);
    // Only a validation message reaches the browser; other errors are generic.
    expect(actions).toContain("err instanceof ZodError");
    expect(actions).not.toMatch(/err instanceof Error \? err\.message/);
  });

  it("the client row tools copy to the clipboard and post only to the one action", () => {
    const tools = read(`${PAGE_DIR}/row-tools.tsx`);
    expect(tools).toContain("navigator.clipboard.writeText(text)");
    expect(tools).toContain('from "./actions"');
    expect(tools).not.toMatch(/from "@\/server\//);
  });

  it("the page is behind the operations permission and says what it is", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    const prose = page.replace(/\s+/g, " ");
    expect(page).toContain("await requirePermission(PERMISSIONS.DASHBOARD_OPERATIONS_VIEW);");
    expect(page).toContain("userHasPermission(user, PERMISSIONS.TASKS_CREATE)");
    expect(page).toContain('data-testid="service-exceptions-stamp"');
    expect(page).toContain('data-testid="service-exceptions-summary"');
    expect(prose).toContain("refreshed every 30 minutes");
    expect(prose).toContain("UTC until DAT-POL-5");
    expect(prose).toContain("Drafts are for human review and are never sent from here");
    // No customer field is rendered: the order number is the key.
    expect(page).not.toMatch(/customerLabel|customerId|\.email|firstName|lastName/);
  });

  it("the operations page links to it exactly once", () => {
    const operations = read("app/(dashboard)/operations/page.tsx");
    expect(operations.match(/href="\/operations\/service-exceptions"/g)).toHaveLength(1);
  });
});
