"use client";

import { useActionState } from "react";
import { FileText, Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import { filePackAction, type FilePackState } from "./actions";

/**
 * Files the pack on screen as a report, with one optional analyst note
 * (RPT-01c). The month and store come from the page's current selection.
 */
export function FilePackForm({ month, storeId }: { month: string; storeId: string | undefined }) {
  const [state, formAction, pending] = useActionState<FilePackState, FormData>(
    filePackAction,
    undefined,
  );
  return (
    <form action={formAction} className="space-y-2">
      <input type="hidden" name="month" value={month} />
      <input type="hidden" name="store" value={storeId ?? ""} />
      <label className="block text-sm font-medium" htmlFor="pack-note">
        Analyst note (optional)
      </label>
      <textarea
        id="pack-note"
        name="note"
        rows={3}
        maxLength={4000}
        placeholder="What a reader should know about this month's figures."
        className="w-full rounded-md border border-input bg-background px-3 py-2 text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
      />
      <div className="flex flex-wrap items-center gap-2">
        <Button type="submit" size="sm" disabled={pending}>
          {pending ? (
            <Loader2 className="h-4 w-4 animate-spin" />
          ) : (
            <FileText className="h-4 w-4" />
          )}
          File this pack as a report
        </Button>
        <span className="text-xs text-muted-foreground">
          Creates a report row in the generated state with the figures as shown; PDF and XLSX
          download from the report page. Nothing is sent.
        </span>
      </div>
      {state?.error && <p className="text-sm text-destructive">{state.error}</p>}
    </form>
  );
}
