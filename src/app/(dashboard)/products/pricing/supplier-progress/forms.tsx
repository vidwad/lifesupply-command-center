"use client";

import { useActionState, useEffect } from "react";
import { useRouter } from "next/navigation";
import { Loader2, ShieldCheck } from "lucide-react";

import { Button } from "@/components/ui/button";

import { runSupplierUpdateVerificationAction } from "./actions";

const POLL_MS = 10_000;

/**
 * Refreshes the page while a batch or a background run is at work. Mounted
 * only then, so unmounting is what stops it (the approach Product Studio's
 * pollers use: no realtime transport, one server render per tick).
 */
export function ProgressPoller(): null {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), POLL_MS);
    return () => clearInterval(id);
  }, [router]);
  return null;
}

export function VerifyForm({
  updateId,
  sampleSize,
  disabled,
}: {
  updateId: string;
  sampleSize: number;
  disabled: boolean;
}): React.JSX.Element {
  const [state, action, pending] = useActionState(runSupplierUpdateVerificationAction, undefined);
  return (
    <form action={action} className="space-y-2">
      <input type="hidden" name="updateId" value={updateId} />
      <Button type="submit" size="sm" disabled={disabled || pending}>
        {pending ? <Loader2 className="animate-spin" /> : <ShieldCheck />}
        {pending ? "Checking the store" : `Check ${sampleSize} random products`}
      </Button>
      <p className="text-xs text-muted-foreground">
        Reads each sampled listing from the store and changes nothing. It can take a minute.
      </p>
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
    </form>
  );
}
