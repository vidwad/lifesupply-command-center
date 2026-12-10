"use client";

import { useActionState } from "react";

import { Button } from "@/components/ui/button";
import { Label } from "@/components/ui/label";
import {
  RESOLUTION_CODE_LABELS,
  RESOLUTION_CODES,
  RESOLUTION_NOTE_MAX_CHARS,
} from "@/server/services/operations/service-exception-resolution";

import { recordServiceResolution, type RecordResolutionState } from "./resolution-actions";

/**
 * Per-row "Record resolution": closes the task Assign action created for the
 * order with a code from the fixed list and an optional note. Collapsed by
 * default so the worklist stays one line per order; posts only to the one
 * server action. Nothing leaves the browser but the form.
 */
export function RecordResolutionForm({
  taskId,
  orderId,
  orderNumber,
}: {
  taskId: string;
  orderId: string;
  orderNumber: string;
}) {
  const [state, formAction, pending] = useActionState<RecordResolutionState, FormData>(
    recordServiceResolution,
    undefined,
  );
  const codeId = `resolution-code-${taskId}`;
  const noteId = `resolution-note-${taskId}`;

  if (state?.ok) {
    return (
      <p className="max-w-[16rem] whitespace-normal text-[10px] text-success" role="status">
        {state.ok}
      </p>
    );
  }

  return (
    <details className="mt-1">
      <summary className="cursor-pointer text-xs font-medium text-primary hover:underline">
        Record resolution
      </summary>
      <form
        action={formAction}
        className="mt-2 w-[16rem] space-y-2 rounded-md border bg-muted/20 p-3"
      >
        <input type="hidden" name="taskId" value={taskId} />
        <input type="hidden" name="orderId" value={orderId} />
        <div className="space-y-1">
          <Label htmlFor={codeId} className="text-xs">
            Outcome for order {orderNumber}
          </Label>
          <select
            id={codeId}
            name="code"
            required
            disabled={pending}
            defaultValue=""
            className="h-9 w-full rounded-md border bg-background px-2 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          >
            <option value="" disabled>
              Choose a resolution code
            </option>
            {RESOLUTION_CODES.map((code) => (
              <option key={code} value={code}>
                {RESOLUTION_CODE_LABELS[code]}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor={noteId} className="text-xs">
            Note (optional)
          </Label>
          <textarea
            id={noteId}
            name="note"
            rows={2}
            maxLength={RESOLUTION_NOTE_MAX_CHARS}
            disabled={pending}
            placeholder="What settled it, for the record. No customer details."
            className="flex w-full rounded-md border border-input bg-background px-2 py-1.5 text-xs focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-50"
          />
        </div>
        <Button type="submit" size="sm" variant="outline" disabled={pending}>
          {pending ? "Recording…" : "Complete task with this resolution"}
        </Button>
        {state?.error && (
          <p className="max-w-[16rem] whitespace-normal text-[10px] text-destructive" role="alert">
            {state.error}
          </p>
        )}
      </form>
    </details>
  );
}
