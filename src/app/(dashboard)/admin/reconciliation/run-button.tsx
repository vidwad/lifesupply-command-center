"use client";

/**
 * Dispatches a reconciliation run across all mapped BC stores. Runs execute
 * on the background worker; the page is refreshed after dispatch and the
 * operator refreshes again once the sync log shows completion.
 *
 * The month picker (DAT-01e, December 10, 2026) lets the operator compare one
 * calendar month instead of the worker's default last 30 days, so a closed
 * month can be reconciled per store and recorded. Months are UTC until
 * DAT-POL-5 is decided.
 */
import { useState } from "react";
import { useRouter } from "next/navigation";
import { Loader2, Scale } from "lucide-react";

import { Button } from "@/components/ui/button";
import { recentMonths } from "@/lib/month-range";

type DispatchedJob = {
  status: "queued" | "skipped";
  connectionName: string;
  storeName: string | null;
  reason?: string;
};

type State =
  | { kind: "idle" }
  | { kind: "dispatching" }
  | { kind: "done"; queued: number; skipped: DispatchedJob[]; range: string }
  | { kind: "fail"; message: string };

/** "" means the worker's default window. */
const LAST_30_DAYS = "";

/**
 * `now` comes from the server page so the month list is the same on the
 * server render and at hydration, even across a month boundary.
 */
export function RunReconciliationButton({ now }: { now: Date }): React.JSX.Element {
  const [state, setState] = useState<State>({ kind: "idle" });
  const [month, setMonth] = useState<string>(LAST_30_DAYS);
  const router = useRouter();
  const months = recentMonths(now, 12);

  async function run(): Promise<void> {
    setState({ kind: "dispatching" });
    try {
      const res = await fetch("/api/sync/bigcommerce/reconciliation", {
        method: "POST",
        cache: "no-store",
        headers: { "content-type": "application/json" },
        body: JSON.stringify(month === LAST_30_DAYS ? {} : { month }),
      });
      if (!res.ok) {
        setState({ kind: "fail", message: (await res.text()).slice(0, 300) });
        return;
      }
      const { jobs, range } = (await res.json()) as { jobs: DispatchedJob[]; range: string };
      const queued = jobs.filter((j) => j.status === "queued").length;
      const skipped = jobs.filter((j) => j.status === "skipped");
      setState({ kind: "done", queued, skipped, range });
      router.refresh();
    } catch (err) {
      setState({ kind: "fail", message: err instanceof Error ? err.message : "Network error" });
    }
  }

  return (
    <div className="flex flex-wrap items-center gap-2">
      <label className="sr-only" htmlFor="reconciliation-month">
        Period to reconcile
      </label>
      <select
        id="reconciliation-month"
        name="month"
        value={month}
        disabled={state.kind === "dispatching"}
        onChange={(event) => setMonth(event.target.value)}
        className="h-9 rounded-md border border-input bg-background px-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      >
        <option value={LAST_30_DAYS}>Last 30 days</option>
        {months.map((m) => (
          <option key={m.month} value={m.month}>
            {m.label}
          </option>
        ))}
      </select>
      <Button
        type="button"
        size="sm"
        disabled={state.kind === "dispatching"}
        onClick={() => void run()}
      >
        {state.kind === "dispatching" ? (
          <Loader2 className="mr-1 h-3 w-3 animate-spin" />
        ) : (
          <Scale className="mr-1 h-3 w-3" />
        )}
        Run reconciliation
      </Button>
      {state.kind === "done" && (
        <span className="text-xs text-muted-foreground">
          Queued {state.queued} store{state.queued === 1 ? "" : "s"} for {state.range}
          {state.skipped.length > 0 && `, ${state.skipped.length} skipped`} — runs on the worker;
          refresh in a minute for results.
        </span>
      )}
      {state.kind === "fail" && (
        <span className="break-all text-xs text-destructive">{state.message}</span>
      )}
    </div>
  );
}
