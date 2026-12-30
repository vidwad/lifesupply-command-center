"use client";

/**
 * The batch form for copying the backlog to another store (2026-12-30): a
 * size, the approval box and the button; the outcome of each project below.
 */
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Loader2, Send } from "lucide-react";

import { Button } from "@/components/ui/button";

import { copyTwinBacklogAction, type TwinBacklogActionState } from "../publish-actions";

const LABEL: Record<string, string> = {
  sent: "Sent",
  nothing_to_send: "Nothing to send",
  refused: "Not sent",
  failed: "Failed",
};

function Submit({ storeName }: { storeName: string }) {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" variant="destructive" disabled={pending}>
      {pending ? <Loader2 className="h-4 w-4 animate-spin" /> : <Send className="h-4 w-4" />}
      {pending ? "Sending…" : `Copy to ${storeName}`}
    </Button>
  );
}

export function BacklogForm({
  storeId,
  storeName,
  sizes,
}: {
  storeId: string;
  storeName: string;
  sizes: readonly number[];
}): React.JSX.Element {
  const [state, action] = useActionState<TwinBacklogActionState, FormData>(
    copyTwinBacklogAction,
    undefined,
  );
  return (
    <form action={action} className="space-y-3">
      <input type="hidden" name="storeId" value={storeId} />
      <div className="flex flex-wrap items-center gap-3 text-sm">
        <label className="flex items-center gap-2">
          Next
          <select
            name="limit"
            defaultValue={sizes[0]}
            className="h-9 rounded-md border bg-background px-2"
          >
            {sizes.map((size) => (
              <option key={size} value={size}>
                {size}
              </option>
            ))}
          </select>
          projects
        </label>
      </div>
      <label className="flex items-start gap-2 text-sm">
        <input type="checkbox" name="approve" required className="mt-1 h-4 w-4 accent-primary" />
        <span>
          I approve sending each project&rsquo;s images published to its main listing, its kept
          store photos and its description to its listing on {storeName}. Prices, names, SKUs, stock
          and visibility are not changed.
        </span>
      </label>
      <Submit storeName={storeName} />
      {state?.error ? (
        <p role="alert" className="text-sm text-destructive">
          {state.error}
        </p>
      ) : null}
      {state?.ok ? (
        <p role="status" className="text-sm text-muted-foreground">
          {state.ok}
        </p>
      ) : null}
      {state?.result && state.result.items.length > 0 ? (
        <ul className="space-y-1 text-xs">
          {state.result.items.map((item) => (
            <li key={item.projectId} className="flex flex-wrap gap-2">
              <span
                className={
                  item.status === "sent"
                    ? "font-medium text-success"
                    : item.status === "failed"
                      ? "font-medium text-destructive"
                      : "font-medium text-muted-foreground"
                }
              >
                {LABEL[item.status] ?? item.status}
              </span>
              <a href={`/products/studio/${item.projectId}`} className="hover:underline">
                {item.title}
              </a>
              <span className="font-mono text-muted-foreground">{item.sku}</span>
              {item.status !== "sent" ? (
                <span className="text-muted-foreground">{item.message}</span>
              ) : null}
            </li>
          ))}
        </ul>
      ) : null}
    </form>
  );
}
