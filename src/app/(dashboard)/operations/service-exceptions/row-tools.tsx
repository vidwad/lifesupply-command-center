"use client";

import { useActionState, useState } from "react";
import Link from "next/link";
import { Check, Copy } from "lucide-react";

import { Button } from "@/components/ui/button";

import { assignServiceAction, type AssignActionState } from "./actions";

/**
 * Copies the draft to the clipboard. The text is always visible beside the
 * button, so a failed write (insecure origin, withheld permission) leaves
 * the agent able to select it; the button says so rather than claiming a
 * copy that did not happen. Nothing leaves the browser.
 */
export function CopyDraftButton({ text, orderNumber }: { text: string; orderNumber: string }) {
  const [state, setState] = useState<"idle" | "copied" | "failed">("idle");

  async function copy() {
    try {
      await navigator.clipboard.writeText(text);
      setState("copied");
    } catch {
      setState("failed");
    }
    window.setTimeout(() => setState("idle"), 4000);
  }

  return (
    <span className="inline-flex items-center gap-2">
      <Button type="button" size="sm" variant="outline" onClick={copy}>
        {state === "copied" ? (
          <Check className="mr-1 h-3.5 w-3.5" aria-hidden />
        ) : (
          <Copy className="mr-1 h-3.5 w-3.5" aria-hidden />
        )}
        {state === "copied" ? "Copied" : state === "failed" ? "Copy failed" : "Copy draft"}
        <span className="sr-only"> for order {orderNumber}</span>
      </Button>
      <span role="status" aria-live="polite" className="sr-only">
        {state === "copied"
          ? `Draft for order ${orderNumber} copied to the clipboard`
          : state === "failed"
            ? "Could not copy. The draft is shown above and can be selected."
            : ""}
      </span>
    </span>
  );
}

/** Per-row "Assign action": creates one task for the order's next action, assigned to the actor. */
export function AssignActionButton({
  orderId,
  nextAction,
}: {
  orderId: string;
  nextAction: string;
}) {
  const [state, formAction, pending] = useActionState<AssignActionState, FormData>(
    assignServiceAction,
    undefined,
  );
  return (
    <form action={formAction} className="inline-flex flex-col items-start gap-1">
      <input type="hidden" name="orderId" value={orderId} />
      <input type="hidden" name="nextAction" value={nextAction} />
      <Button type="submit" size="sm" variant="outline" disabled={pending || Boolean(state?.ok)}>
        {pending ? "Assigning…" : state?.ok ? "Assigned" : "Assign action"}
      </Button>
      {state?.error && <p className="text-[10px] text-destructive">{state.error}</p>}
      {state?.ok && (
        <p className="text-[10px] text-success">
          {state.ok}{" "}
          {state.taskId && (
            <Link href={`/tasks/${state.taskId}`} className="text-primary hover:underline">
              Open task
            </Link>
          )}
        </p>
      )}
    </form>
  );
}
