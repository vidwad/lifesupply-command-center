import { readFileSync } from "node:fs";
import path from "node:path";

import { describe, expect, it } from "vitest";

import { PERMISSIONS } from "@/lib/permissions";

import {
  LOW_MARGIN_BRIEFING_HEADING,
  MARKET_PRICE_OUTPUT_MODULES,
  briefingIncludesProductMargins,
  agentRunReaderWhere,
  aiOutputReaderWhere,
  mayReadAiOutput,
  mayReadAiOutputContent,
  mayReadSharedBriefing,
  maySeeOthersAiOutput,
} from "./output-access";

const pricing = { id: "p", permissions: [PERMISSIONS.AI_USE, PERMISSIONS.PRICING_VIEW] };
const marketing = { id: "m", permissions: [PERMISSIONS.AI_USE, PERMISSIONS.PRODUCTS_VIEW] };

describe("stored AI output access (2026-12-29)", () => {
  it("lets pricing.view read everyone's output, and others only their own", () => {
    expect(maySeeOthersAiOutput(pricing)).toBe(true);
    expect(maySeeOthersAiOutput(marketing)).toBe(false);
    expect(mayReadAiOutput(pricing, "someone")).toBe(true);
    expect(mayReadAiOutput(marketing, "m")).toBe(true);
    expect(mayReadAiOutput(marketing, "someone")).toBe(false);
    expect(mayReadAiOutput(marketing, null)).toBe(false);
  });

  it("narrows the queries for readers without pricing.view", () => {
    expect(aiOutputReaderWhere(pricing)).toEqual({});
    expect(aiOutputReaderWhere(marketing)).toEqual({ userId: "m" });
    expect(agentRunReaderWhere(pricing)).toEqual({});
    expect(agentRunReaderWhere(marketing)).toEqual({ triggeredById: "m" });
  });

  it("shows a shared briefing that carried margins only to pricing.view", () => {
    expect(
      briefingIncludesProductMargins(`Context\n${LOW_MARGIN_BRIEFING_HEADING} (<35%)\n- Cane`),
    ).toBe(true);
    expect(briefingIncludesProductMargins("Context\n## Top products (last 90d)\n- Cane")).toBe(
      false,
    );
    expect(mayReadSharedBriefing(pricing, { includesProductMargins: true })).toBe(true);
    expect(mayReadSharedBriefing(marketing, { includesProductMargins: true })).toBe(false);
    expect(mayReadSharedBriefing(marketing, { includesProductMargins: false })).toBe(true);
  });

  it("the briefing context still writes the heading the check looks for", () => {
    const ai = readFileSync(path.join(process.cwd(), "src/server/services/ai/index.ts"), "utf8");
    expect(ai).toContain("lines.push(`${LOW_MARGIN_BRIEFING_HEADING} (<35%, last 90d)`)");
  });
});

describe("AI output that carries market prices (2026-12-30)", () => {
  it("shows Product Studio research content only to pricing.view, its author included", () => {
    expect(MARKET_PRICE_OUTPUT_MODULES.has("product_studio_research")).toBe(true);
    expect(mayReadAiOutputContent(pricing, "product_studio_research")).toBe(true);
    expect(mayReadAiOutputContent(marketing, "product_studio_research")).toBe(false);
    expect(mayReadAiOutputContent(marketing, "analyst_query")).toBe(true);
    expect(mayReadAiOutputContent(marketing, null)).toBe(true);
  });

  it("the module name is the one research writes", () => {
    const jobs = readFileSync(
      path.join(process.cwd(), "src/server/services/product-studio/jobs.ts"),
      "utf8",
    );
    expect(jobs).toContain('module: "product_studio_research"');
  });
});

describe("every reader of stored AI output applies it", () => {
  const read = (file: string) => readFileSync(path.join(process.cwd(), file), "utf8");

  it("agent runs: list, detail and accepting a recommendation", () => {
    expect(read("src/app/(dashboard)/ai-analyst/agents/page.tsx")).toContain(
      "listAgentRuns(25, agentRunReaderWhere(user))",
    );
    expect(read("src/app/(dashboard)/ai-analyst/agents/[id]/page.tsx")).toContain(
      "!mayReadAiOutput(user, run.triggeredById)",
    );
    const accept = read("src/server/services/ai/agents/accept.ts");
    expect(accept).toContain("!args.actorMaySeeOthers && run.triggeredById !== args.actorUserId");
    expect(read("src/app/(dashboard)/ai-analyst/agents/actions.ts")).toContain(
      "actorMaySeeOthers: maySeeOthersAiOutput(actor)",
    );
  });

  it("the AI Analyst's recent outputs and AI output review", () => {
    expect(read("src/app/(dashboard)/ai-analyst/page.tsx")).toContain(
      "...aiOutputReaderWhere(user)",
    );
    expect(read("src/app/(dashboard)/ai-analyst/outputs/page.tsx")).toContain(
      "...aiOutputReaderWhere(user)",
    );
    // Content of a market-price module is withheld in both lists.
    const analyst = read("src/app/(dashboard)/ai-analyst/page.tsx");
    expect(analyst).toContain("mayReadAiOutputContent(user, o.module)");
    expect(analyst.split("o.output").length - 1).toBe(2); // the query answer, and the gated line
    const review = read("src/app/(dashboard)/ai-analyst/outputs/page.tsx");
    expect(review.split("mayReadAiOutputContent(user, o.module)").length - 1).toBe(2);
    expect(review).toContain("mayReadAiOutputContent(user, o.module) && o.warnings.length > 0");
    expect(read("src/server/services/ai/review.ts")).toContain(
      "if (filters.userId !== undefined) where.userId = filters.userId;",
    );
    expect(read("src/server/services/ai/index.ts")).toContain(
      "...(opts.userId !== undefined ? { userId: opts.userId } : {})",
    );
  });

  it("the dashboard briefing, on the page and in the AI snapshot", () => {
    const page = read("src/app/(dashboard)/dashboard/page.tsx");
    expect(page).toContain("mayReadSharedBriefing(user, data.aiBriefing)");
    expect(page).toContain("briefing={briefing}");
    expect(page).not.toContain("briefing={data.aiBriefing}");
    expect(read("src/server/services/ai/index.ts")).toContain(
      "!canPricing && next.aiBriefing?.includesProductMargins",
    );
    expect(read("src/server/services/dashboard/index.ts")).toContain(
      "includesProductMargins: briefingIncludesProductMargins(briefing.prompt)",
    );
  });

  it("the automation centre shows other people's AI prompts only with pricing.view", () => {
    expect(read("src/app/(dashboard)/automation/page.tsx")).toContain(
      'maySeeAiText ? a.promptPreview : "—"',
    );
  });
});
