/**
 * The commercial pack as a PDF (RPT-01c): one page per store, the
 * statements block on every page, every figure with its basis. Image-free:
 * PDF images took the 512 MB web process down on October 28, 2026
 * (docs/OPS_RUNBOOK.md, Render 502 note).
 */
import { Document, Page, StyleSheet, Text, View } from "@react-pdf/renderer";

import type { CommercialPack, StorePack } from "./contract";
import { packRows, RECONCILIATION_SECTION, type PackFigureRow } from "./rows";

const styles = StyleSheet.create({
  page: { padding: 44, fontSize: 9, fontFamily: "Helvetica", color: "#1f2937" },
  eyebrow: {
    fontSize: 8,
    letterSpacing: 2,
    color: "#6b7280",
    textTransform: "uppercase",
    marginBottom: 4,
  },
  title: { fontSize: 16, fontWeight: 700, marginBottom: 4 },
  meta: { fontSize: 8, color: "#6b7280", marginBottom: 10 },
  statement: { fontSize: 8, color: "#374151", marginBottom: 8, lineHeight: 1.4 },
  sectionTitle: {
    fontSize: 8,
    color: "#6b7280",
    letterSpacing: 1.5,
    textTransform: "uppercase",
    marginTop: 10,
    marginBottom: 4,
  },
  table: { borderTopWidth: 1, borderTopColor: "#e5e7eb", marginBottom: 4 },
  rowHead: {
    flexDirection: "row",
    paddingVertical: 3,
    fontSize: 7,
    color: "#6b7280",
    letterSpacing: 1,
    textTransform: "uppercase",
    borderBottomWidth: 1,
    borderBottomColor: "#e5e7eb",
  },
  row: {
    flexDirection: "row",
    borderBottomWidth: 0.5,
    borderBottomColor: "#e5e7eb",
    paddingVertical: 3,
  },
  cellLabel: { flex: 3 },
  cellValue: { flex: 1.3, textAlign: "right" },
  cellBasis: { flex: 2.6, fontSize: 7, color: "#6b7280", paddingLeft: 6 },
  notes: { fontSize: 9, marginBottom: 6, lineHeight: 1.4 },
  footer: {
    position: "absolute",
    bottom: 22,
    left: 44,
    right: 44,
    paddingTop: 6,
    borderTopWidth: 0.5,
    borderTopColor: "#e5e7eb",
    fontSize: 7,
    color: "#6b7280",
  },
  pageNumber: { position: "absolute", bottom: 22, right: 44, fontSize: 7, color: "#9ca3af" },
});

function fmt(r: PackFigureRow, v: number | null): string {
  if (v == null) {
    if (r.section === RECONCILIATION_SECTION) return "not run";
    return r.basis === "missing" ? "not connected" : "—";
  }
  if (r.unit === "money") {
    if (r.currency === "mixed") return v.toLocaleString("en-CA", { maximumFractionDigits: 2 });
    return new Intl.NumberFormat("en-CA", {
      style: "currency",
      currency: r.currency,
      maximumFractionDigits: 2,
    }).format(v);
  }
  if (r.unit === "share")
    return new Intl.NumberFormat("en-CA", { style: "percent", maximumFractionDigits: 1 }).format(v);
  return v.toLocaleString("en-CA");
}

function basis(r: PackFigureRow): string {
  const parts: string[] = [r.basis];
  if (r.coverage != null) parts.push(`coverage ${Math.round(r.coverage * 100)}%`);
  if (r.note) parts.push(r.note);
  return parts.join(" · ");
}

function Section({
  title,
  rows,
  compare,
}: {
  title: string;
  rows: PackFigureRow[];
  compare: boolean;
}) {
  if (rows.length === 0) return null;
  return (
    <View wrap={false}>
      <Text style={styles.sectionTitle}>{title}</Text>
      <View style={styles.table}>
        <View style={styles.rowHead}>
          <Text style={styles.cellLabel}>Figure</Text>
          <Text style={styles.cellValue}>This month</Text>
          {compare && <Text style={styles.cellValue}>Prior month</Text>}
          {compare && <Text style={styles.cellValue}>Last year</Text>}
          <Text style={styles.cellBasis}>Basis</Text>
        </View>
        {rows.map((r) => (
          <View key={`${r.section}|${r.figure}`} style={styles.row}>
            <Text style={styles.cellLabel}>{r.figure}</Text>
            <Text style={styles.cellValue}>{fmt(r, r.value)}</Text>
            {compare && <Text style={styles.cellValue}>{fmt(r, r.priorMonth)}</Text>}
            {compare && <Text style={styles.cellValue}>{fmt(r, r.sameMonthLastYear)}</Text>}
            <Text style={styles.cellBasis}>{basis(r)}</Text>
          </View>
        ))}
      </View>
    </View>
  );
}

function Statements({ pack, store }: { pack: CommercialPack; store?: StorePack }) {
  const cov = store?.coverage;
  return (
    <View>
      <Text style={styles.statement}>
        {pack.period.label}, {pack.period.timezone} calendar month (
        {pack.period.rangeStart.slice(0, 10)} to the day before {pack.period.rangeEnd.slice(0, 10)}
        ). Orders count as sales under the shared sale rule: cancelled, refunded, declined and fully
        refunded orders are not sales and appear in their own rows. Header figures are
        tax-inclusive; line figures are shown ex tax and inc tax. Seed rows are excluded. Unaudited;
        not reconciled to QuickBooks; accounting, traffic and marketing figures read &quot;not
        connected&quot;. Operational states are as at generation.
      </Text>
      {cov && (
        <Text style={styles.statement}>
          Coverage: sale orders with lines {pct(cov.lineCoverage)}; with a customer{" "}
          {pct(cov.customerLinkRate)}; lines with a known cost {pct(cov.costKnownRate)};{" "}
          {cov.ordersWithoutCustomer.toLocaleString("en-CA")} synced orders without a customer, all
          time
          {cov.subtotalFallbackOrders > 0
            ? `; ${cov.subtotalFallbackOrders} sale orders used the ex-tax subtotal`
            : ""}
          . Last successful sync runs:{" "}
          {Object.keys(cov.lastSuccessfulRunByType).length === 0
            ? "none"
            : Object.entries(cov.lastSuccessfulRunByType)
                .map(([t, at]) => `${t} ${at.slice(0, 16).replace("T", " ")} UTC`)
                .join("; ")}
          .
        </Text>
      )}
    </View>
  );
}

function pct(v: number | null): string {
  return v == null ? "—" : `${Math.round(v * 100)}%`;
}

export type CommercialPackPdfProps = {
  title: string;
  status: string;
  preparedBy: string;
  generatedAt: Date;
  pack: CommercialPack;
  notes: { authorName: string; text: string; at: string }[];
};

export function CommercialPackPdfDocument({
  title,
  status,
  preparedBy,
  generatedAt,
  pack,
  notes,
}: CommercialPackPdfProps) {
  const rows = packRows(pack);
  const consolidated = rows.filter((r) => r.store === "Consolidated");
  return (
    <Document title={title} author={preparedBy}>
      <Page size="LETTER" style={styles.page}>
        <Text style={styles.eyebrow}>LifeSupply Command Center · Commercial pack</Text>
        <Text style={styles.title}>{title}</Text>
        <Text style={styles.meta}>
          Generated {generatedAt.toLocaleString("en-CA")} by {preparedBy} · Status{" "}
          {status.replace(/_/g, " ")} · Pack computed{" "}
          {pack.generatedAt.slice(0, 16).replace("T", " ")} UTC
        </Text>
        <Statements pack={pack} />
        {notes.length > 0 && (
          <View>
            <Text style={styles.sectionTitle}>Analyst notes</Text>
            {notes.map((n, i) => (
              <Text key={i} style={styles.notes}>
                {n.authorName} ({n.at.slice(0, 10)}): {n.text}
              </Text>
            ))}
          </View>
        )}
        {consolidated.length > 0 && (
          <Section
            title="Consolidated sales (all stores)"
            rows={consolidated.filter((r) => r.section === "Sales")}
            compare={false}
          />
        )}
        <View>
          <Text style={styles.sectionTitle}>Open decisions that affect these figures</Text>
          {pack.decisions.map((d) => (
            <Text key={d.id} style={styles.notes}>
              {d.id} — {d.question}: {d.status}
            </Text>
          ))}
        </View>
        <Text style={styles.footer}>
          Management view from the LifeSupply Command Center. QuickBooks is the source of truth for
          accounting figures; none are included here.
        </Text>
        <Text
          style={styles.pageNumber}
          render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
          fixed
        />
      </Page>
      {pack.stores.map((s) => {
        const sr = rows.filter((r) => r.store === s.storeName);
        const by = (section: string) => sr.filter((r) => r.section === section);
        return (
          <Page key={s.storeId} size="LETTER" style={styles.page}>
            <Text style={styles.eyebrow}>{s.storeName}</Text>
            <Text style={styles.title}>
              {s.period.label} ·{" "}
              {s.period.currency === "mixed" ? "mixed currencies (not summed)" : s.period.currency}
            </Text>
            <Statements pack={pack} store={s} />
            <Section title="Sales" rows={by("Sales")} compare />
            <Section title="Payment methods" rows={by("Payment methods")} compare={false} />
            <Section title="Excluded from sales" rows={by("Excluded from sales")} compare={false} />
            <Section
              title="Check against the store (reconciliation)"
              rows={by(RECONCILIATION_SECTION)}
              compare={false}
            />
            <Section title="Lines" rows={by("Lines")} compare={false} />
            <Section title="Customers" rows={by("Customers")} compare={false} />
            <Section
              title="Top products (line sales ex tax)"
              rows={by("Top products")}
              compare={false}
            />
            <Section
              title="Category mix (share of walked line sales)"
              rows={by("Category mix")}
              compare={false}
            />
            <Section title="Margin and costs" rows={by("Margin and costs")} compare={false} />
            <Section
              title="Operations (as at generation)"
              rows={by("Operations")}
              compare={false}
            />
            <Section title="Other sources" rows={by("Other sources")} compare={false} />
            <Text style={styles.footer}>
              Management view from the LifeSupply Command Center. QuickBooks is the source of truth
              for accounting figures; none are included here.
            </Text>
            <Text
              style={styles.pageNumber}
              render={({ pageNumber, totalPages }) => `${pageNumber} / ${totalPages}`}
              fixed
            />
          </Page>
        );
      })}
    </Document>
  );
}
