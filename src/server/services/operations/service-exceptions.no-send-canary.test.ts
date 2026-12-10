/**
 * OPS-01a and OPS-01b: the service-exception worklist, its draft, its
 * resolution baseline and its page have no path to the customer. The draft
 * is text on a screen for a human to review; the writes are one task through
 * the tasks service, behind tasks.create (Assign action), and that task's
 * completion through the tasks service, behind tasks.update (Record
 * resolution). This canary is the grep half of the reviewer's evidence.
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
  `${PAGE_DIR}/resolution-actions.ts`,
  `${PAGE_DIR}/resolution-form.tsx`,
  `${PAGE_DIR}/resolution-baseline-card.tsx`,
  "server/services/operations/service-exceptions.ts",
  "server/services/operations/draft-customer-update.ts",
  "server/services/operations/resolution-metrics.ts",
  "server/services/operations/service-exception-resolution.ts",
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
      "server/services/operations/resolution-metrics.ts",
      "server/services/operations/service-exception-resolution.ts",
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

  it("the page directory holds the page, two server actions with their tests, the baseline card and the client tools", () => {
    expect(readdirSync(join(ROOT, PAGE_DIR)).sort()).toEqual([
      "actions.test.ts",
      "actions.ts",
      "page.tsx",
      "resolution-actions.test.ts",
      "resolution-actions.ts",
      "resolution-baseline-card.tsx",
      "resolution-form.tsx",
      "row-tools.tsx",
    ]);
  });

  it("the assign action creates a task through the tasks service behind tasks.create", () => {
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

  it("the resolution action completes a task through the tasks service behind tasks.update", () => {
    const actions = read(`${PAGE_DIR}/resolution-actions.ts`);
    expect(actions.match(/export async function/g)).toHaveLength(1);
    expect(actions).toContain("await requirePermission(PERMISSIONS.TASKS_UPDATE);");
    expect(actions).toContain('import { updateTaskStatus } from "@/server/services/tasks";');
    expect(actions).toContain('action: "operations.service_exception.resolved"');
    // It re-reads the task and refuses on source, order and status before writing.
    expect(actions).toContain('task.sourceType !== "service_exception"');
    expect(actions).toContain("task.relatedEntityId !== orderId");
    expect(actions).toContain("ACTIVE_TASK_STATUSES.has(task.status)");
    // The prisma calls are the re-read, the conditional metadata write and its undo; the completion is the service's.
    expect(actions.match(/prisma\.\w+\.\w+\(/g)).toEqual([
      "prisma.task.findUnique(",
      "prisma.task.updateMany(",
      "prisma.task.updateMany(",
    ]);
    expect(actions).toContain(
      'if (marked === 0) return { error: "This task was already resolved." };',
    );
    expect(actions).toMatch(/status: "completed"/);
    expect(actions).not.toMatch(/prisma\.order\./);
    expect(actions).not.toMatch(/err instanceof Error \? err\.message/);
    // The note is stored on the task; the audit row carries only its length.
    expect(actions).toContain("noteChars: resolution.note?.length ?? 0");
    expect(actions).not.toMatch(/afterData:[\s\S]*?note: resolution\.note/);
    expect(actions).toContain("expireServiceExceptionWorklist();");
    expect(actions).toContain("expireResolutionMetrics();");
  });

  it("the resolution form posts only to the resolution action with the fixed code list", () => {
    const form = read(`${PAGE_DIR}/resolution-form.tsx`);
    expect(form).toContain('"use client"');
    expect(form).toContain('from "./resolution-actions"');
    expect(form).toContain("RESOLUTION_CODES.map(");
    expect(form).toContain("maxLength={RESOLUTION_NOTE_MAX_CHARS}");
    expect(form).toContain("No customer details");
    expect(form).not.toMatch(
      /from "@\/server\/(?!services\/operations\/service-exception-resolution")/,
    );
  });

  it("the baseline card renders the service's figures and carries the stamp", () => {
    const card = read(`${PAGE_DIR}/resolution-baseline-card.tsx`);
    const prose = card.replace(/\s+/g, " ");
    expect(card).not.toContain('"use client"');
    expect(card).not.toMatch(/prisma|@\/server\/db|useActionState|<form/);
    expect(card).toContain('data-testid="resolution-baseline"');
    expect(card).toContain('data-testid="resolution-baseline-stamp"');
    expect(prose).toContain(
      "UTC weeks until DAT-POL-5; measured from tasks created by Assign action; no task before OPS-01a shipped, so the baseline starts from the first week with data.",
    );
  });

  it("the metrics module reads one bounded statement over tasks and nothing about the customer", () => {
    const metrics = read("server/services/operations/resolution-metrics.ts");
    expect(metrics.match(/\$queryRaw/g)).toHaveLength(1);
    expect(metrics).toContain("createKeyedTtlCache");
    expect(metrics).toContain("RESOLUTION_METRICS_TTL_MS = 30 * 60 * 1000");
    expect(metrics).not.toMatch(/customers|firstName|lastName|email/);
    // Not warmed at start: the first reader after a deploy pays the load.
    expect(read("instrumentation.ts")).not.toMatch(/resolution-metrics|getResolutionMetrics/);
  });

  it("the page is behind the operations permission and says what it is", () => {
    const page = read(`${PAGE_DIR}/page.tsx`);
    const prose = page.replace(/\s+/g, " ");
    expect(page).toContain("await requirePermission(PERMISSIONS.DASHBOARD_OPERATIONS_VIEW);");
    expect(page).toContain("userHasPermission(user, PERMISSIONS.TASKS_CREATE)");
    expect(page).toContain("userHasPermission(user, PERMISSIONS.TASKS_UPDATE)");
    // Record resolution is offered only for the task Assign action created; a manual task keeps the link alone.
    expect(page).toContain('entry.openTaskSourceType === "service_exception"');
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
