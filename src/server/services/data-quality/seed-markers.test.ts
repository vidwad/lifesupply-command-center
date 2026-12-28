import { readFileSync } from "node:fs";
import { join } from "node:path";

import { describe, expect, it } from "vitest";

import {
  connectionState,
  countSeedRows,
  financialSeedNotice,
  SEED_FINANCIALS_PAGE_FIGURES,
  isSeedFinancialSummary,
  isSeedWebsiteMetric,
  SEED_SOURCE_SYSTEM,
  websiteMetricSeedNotice,
} from "./seed-markers";

const root = join(__dirname, "..", "..", "..", "..");
const read = (path: string) => readFileSync(join(root, path), "utf8").replace(/\r\n/g, "\n");

const FILES = {
  markers: "src/server/services/data-quality/seed-markers.ts",
  provenance: "src/server/services/data-quality/seed-provenance.ts",
  dashboard: "src/server/services/dashboard/index.ts",
  financials: "src/server/services/financials/index.ts",
  analytics: "src/server/services/analytics/index.ts",
  dashboardPage: "src/app/(dashboard)/dashboard/page.tsx",
  analyticsPage: "src/app/(dashboard)/analytics/page.tsx",
  seed: "prisma/seed/management.ts",
  qboSync: "src/server/integrations/quickbooks/sync-reports.ts",
  qboImport: "src/server/services/imports/quickbooks.ts",
  ga4Sync: "src/server/integrations/ga4/sync-daily.ts",
};

const at = (iso: string) => new Date(iso);

describe("isSeedFinancialSummary", () => {
  it("marks the rows the seed writes", () => {
    expect(SEED_SOURCE_SYSTEM).toBe("seed");
    expect(isSeedFinancialSummary({ sourceSystem: "seed" })).toBe(true);
  });

  it("does not mark QuickBooks rows, or rows with no source", () => {
    expect(isSeedFinancialSummary({ sourceSystem: "quickbooks" })).toBe(false);
    expect(isSeedFinancialSummary({ sourceSystem: null })).toBe(false);
    expect(isSeedFinancialSummary({ sourceSystem: "Seed" })).toBe(false);
  });
});

describe("isSeedWebsiteMetric", () => {
  const firstSync = new Map([["store-a", at("2026-12-01T10:00:00Z")]]);

  it("marks every row of a store that has never had a GA4 sync", () => {
    expect(
      isSeedWebsiteMetric({ storeId: "store-b", createdAt: at("2026-12-05T00:00:00Z") }, firstSync),
    ).toBe(true);
    expect(
      isSeedWebsiteMetric({ storeId: "store-a", createdAt: at("2026-05-11T00:00:00Z") }, new Map()),
    ).toBe(true);
  });

  it("marks rows created before the store's first GA4 sync started", () => {
    expect(
      isSeedWebsiteMetric({ storeId: "store-a", createdAt: at("2026-05-11T09:00:00Z") }, firstSync),
    ).toBe(true);
  });

  it("does not mark rows created once the store's first GA4 sync had started", () => {
    expect(
      isSeedWebsiteMetric({ storeId: "store-a", createdAt: at("2026-12-01T10:00:00Z") }, firstSync),
    ).toBe(false);
    expect(
      isSeedWebsiteMetric({ storeId: "store-a", createdAt: at("2026-12-01T10:00:03Z") }, firstSync),
    ).toBe(false);
  });

  it("ignores the row's source column, which the seed sets to ga4 like the real sync", () => {
    const seedLike = {
      storeId: "store-b",
      createdAt: at("2026-05-11T09:00:00Z"),
      sourceSystem: "ga4",
    };
    expect(isSeedWebsiteMetric(seedLike, firstSync)).toBe(true);
  });
});

describe("countSeedRows", () => {
  it("counts the seed rows among the rows given", () => {
    const rows = [
      { sourceSystem: "seed" },
      { sourceSystem: "quickbooks" },
      { sourceSystem: "seed" },
    ];
    expect(countSeedRows(rows, isSeedFinancialSummary)).toEqual({ rows: 3, seedRows: 2 });
    expect(countSeedRows([], isSeedFinancialSummary)).toEqual({ rows: 0, seedRows: 0 });
  });
});

describe("connectionState", () => {
  it("is true only when a connection is configured", () => {
    expect(connectionState(["configured"])).toBe(true);
    expect(connectionState(["not_configured", "configured"])).toBe(true);
    expect(connectionState(["error", "configured"])).toBe(true);
  });

  it("is false only when every connection is not_configured, or there is none", () => {
    expect(connectionState(["not_configured"])).toBe(false);
    expect(connectionState(["not_configured", "not_configured"])).toBe(false);
    expect(connectionState([])).toBe(false);
  });

  it("says nothing (null) for error or disabled connections", () => {
    expect(connectionState(["error"])).toBeNull();
    expect(connectionState(["disabled"])).toBeNull();
    expect(connectionState(["not_configured", "error"])).toBeNull();
  });
});

describe("notices appear only when seed rows are present", () => {
  it("gives no financial notice when no row is seed, whatever the connection state", () => {
    for (const connected of [true, false, null]) {
      expect(financialSeedNotice({ rows: 3, seedRows: 0 }, connected)).toBeNull();
      expect(financialSeedNotice({ rows: 0, seedRows: 0 }, connected)).toBeNull();
    }
  });

  it("names the seed financial figures, and says QuickBooks is not configured only when known", () => {
    expect(financialSeedNotice({ rows: 7, seedRows: 7 }, false)).toBe(
      "Sample data: revenue, gross profit, gross margin, operating income, cash and the six-period trend come from seed rows, not QuickBooks; QuickBooks is not configured. 7 of 7 rows are seed.",
    );
    expect(financialSeedNotice({ rows: 1, seedRows: 1 }, null)).toBe(
      "Sample data: revenue, gross profit, gross margin, operating income, cash and the six-period trend come from seed rows, not QuickBooks. 1 of 1 row is seed.",
    );
  });

  it("says 'some of' when only part of the financial rows are seed, with a singular verb for one", () => {
    expect(financialSeedNotice({ rows: 2, seedRows: 1 }, true)).toBe(
      "Sample data: some of the revenue, gross profit, gross margin, operating income, cash and the six-period trend figures come from seed rows, not QuickBooks. 1 of 2 rows is seed.",
    );
  });

  it("gives no metrics notice when no row is seed", () => {
    for (const connected of [true, false, null]) {
      expect(websiteMetricSeedNotice({ rows: 30, seedRows: 0 }, connected)).toBeNull();
    }
  });

  it("labels seed metrics and says GA4 is not configured only when known", () => {
    expect(websiteMetricSeedNotice({ rows: 60, seedRows: 60 }, false)).toBe(
      "Sample data: GA4 is not configured; these metrics are seed rows. 60 of 60 rows are seed.",
    );
    expect(websiteMetricSeedNotice({ rows: 60, seedRows: 60 }, null)).toBe(
      "Sample data: these metrics are seed rows, not GA4. 60 of 60 rows are seed.",
    );
    expect(websiteMetricSeedNotice({ rows: 60, seedRows: 30 }, true)).toBe(
      "Sample data: some of these metrics are seed rows, not GA4. 30 of 60 rows are seed.",
    );
    expect(websiteMetricSeedNotice({ rows: 3, seedRows: 1 }, false)).toBe(
      "Sample data: GA4 is not configured; some of these metrics are seed rows. 1 of 3 rows is seed.",
    );
  });

  it("renders each page's notice and assistant note only from the service's notice", () => {
    const dashboardPage = read(FILES.dashboardPage);
    const analyticsPage = read(FILES.analyticsPage);
    expect(dashboardPage).toMatch(/\{data\.financialSource\.seedNotice && \(/);
    expect(dashboardPage).toMatch(
      /\.\.\.\(data\.financialSource\.seedNotice\s*\?\s*\{ dataSource: data\.financialSource\.seedNotice \}\s*:\s*\{\}\)/,
    );
    // The notice itself, the assistant note, and the line beside the AI briefing.
    expect(dashboardPage.match(/seedNotice/g)).toHaveLength(5);
    expect(analyticsPage).toMatch(/\{data\.metricSource\.seedNotice && \(/);
    expect(analyticsPage).toMatch(
      /\.\.\.\(data\.metricSource\.seedNotice \? \{ dataSource: data\.metricSource\.seedNotice \} : \{\}\)/,
    );
    expect(analyticsPage.match(/seedNotice/g)).toHaveLength(4);

    expect(read(FILES.dashboard)).toMatch(
      /seedNotice: financialSeedNotice\(summaries, quickbooksConnected\)/,
    );
    expect(read(FILES.analytics)).toMatch(
      /seedNotice: websiteMetricSeedNotice\(metrics, provenance\.ga4Connected\)/,
    );
  });
});

describe("the markers rest on what the writers actually write", () => {
  it("the seed writes sourceSystem seed on every financial summary, and ga4 on website metrics", () => {
    const seed = read(FILES.seed);
    expect(seed).toMatch(/const SEED_SOURCE = "seed";/);
    // Both the per-division and the consolidated summary payloads.
    const financials = seed.slice(seed.indexOf("async function seedFinancials"));
    const block = financials.slice(0, financials.indexOf("\n}\n"));
    expect(block.match(/sourceSystem: SEED_SOURCE,/g)).toHaveLength(2);
    expect(block.match(/prisma\.financialSummary\.upsert/g)).toHaveLength(2);
    // Which is why the website metric marker cannot be the source column.
    const analytics = seed.slice(seed.indexOf("async function seedAnalytics"));
    expect(analytics).toMatch(/sourceSystem: "ga4",/);
  });

  it("the QuickBooks writers set their own source on financial summaries", () => {
    for (const file of [FILES.qboSync, FILES.qboImport]) {
      const src = read(file);
      expect(src).toMatch(/const SOURCE_SYSTEM = "quickbooks"/);
      expect(src).toMatch(/sourceSystem: SOURCE_SYSTEM,/);
    }
  });

  it("the GA4 sync writes rows only inside a sync it was dispatched for, and never resets createdAt", () => {
    const ga4 = read(FILES.ga4Sync);
    expect(ga4.match(/prisma\.websiteMetric\.upsert/g)).toHaveLength(1);
    expect(ga4).not.toMatch(/createdAt:/);
  });
});

describe("canary: this work package labels only", () => {
  const WRITES =
    /\.(create|createMany|update|updateMany|upsert|delete|deleteMany)\(|\$executeRaw|\$queryRaw|\$transaction/;

  it("the marker and provenance modules never write", () => {
    expect(read(FILES.markers)).not.toMatch(/^import /m); // pure: no database client
    const provenance = read(FILES.provenance);
    expect(provenance).not.toMatch(WRITES);
    // Bounded: it reads connections and sync logs, never the labelled tables.
    expect(provenance.match(/prisma\.\w+\.\w+/g)).toEqual([
      "prisma.integrationConnection.findMany",
      "prisma.integrationSyncLog.groupBy",
    ]);
    expect(provenance).toMatch(/createTtlCache<SourceProvenance>\(SEED_PROVENANCE_TTL_MS/);
  });

  it("the dashboard, analytics and financials services neither write nor filter rows by the marker", () => {
    for (const file of [FILES.dashboard, FILES.analytics, FILES.financials]) {
      const src = read(file);
      expect(src).not.toMatch(WRITES);
      expect(src).not.toMatch(/\.filter\([^)]*isSeed/);
      expect(src).not.toMatch(/sourceSystem: \{|sourceSystem: "|SEED_SOURCE_SYSTEM|"seed"/);
      // The marker is only ever counted.
      for (const use of src.match(/isSeed\w+\(/g) ?? []) expect(use).toBe("isSeedWebsiteMetric(");
      expect(src.match(/countSeedRows\(/g)).toHaveLength(1);
    }
  });

  it("the analytics figures still come from every row in range", () => {
    const src = read(FILES.analytics);
    expect(src).toMatch(/const totals = rows\.reduce\(/);
    expect(src).toMatch(/const prevTotals = prevRows\.reduce\(/);
    expect(src).toMatch(/for \(const r of rows\) \{/);
  });

  it("the dashboard financial figures still come from the same summaries", () => {
    const src = read(FILES.dashboard);
    expect(src).toMatch(/const revenueCurrent = num\(currentSummary\?\.revenue\);/);
    expect(src).toMatch(/const revenuePrev = numOrNull\(previousSummary\?\.revenue\);/);
    expect(src).toMatch(/revenue: num\(summary\?\.revenue\),/);
  });
});

describe("financialSeedNotice on the Financials page (DAT-01o)", () => {
  it("names that page's figures", () => {
    expect(financialSeedNotice({ rows: 8, seedRows: 8 }, false, SEED_FINANCIALS_PAGE_FIGURES)).toBe(
      "Sample data: KPIs, six-period trend, division comparison and monthly table come from seed rows, not QuickBooks; QuickBooks is not configured. 8 of 8 rows are seed.",
    );
  });

  it("reads correctly when only some rows are seed", () => {
    expect(
      financialSeedNotice({ rows: 16, seedRows: 15 }, true, SEED_FINANCIALS_PAGE_FIGURES),
    ).toBe(
      "Sample data: some of the KPIs, six-period trend, division comparison and monthly table figures come from seed rows, not QuickBooks. 15 of 16 rows are seed.",
    );
  });

  it("is wired into the Financials page and its service", () => {
    const service = read("src/server/services/financials/index.ts");
    expect(service).toContain("countSeedRows([...shownRows.values()], isSeedFinancialSummary)");
    expect(service).toContain("SEED_FINANCIALS_PAGE_FIGURES");
    const page = read("src/app/(dashboard)/financials/page.tsx");
    expect(page).toContain("{data.seedNotice && (");
    expect(page).toContain('data-testid="financials-seed-notice"');
    expect(page).toContain("dataSource: data.seedNotice");
  });
});
