"use client";

/**
 * A form for the store photo actions that shows their message, success or
 * refusal, beside the control.
 */
import { useActionState } from "react";
import { useFormStatus } from "react-dom";
import { Loader2 } from "lucide-react";

import { Button } from "@/components/ui/button";

import type { StorePhotoActionState } from "../store-photo-actions";

export function StorePhotoForm({
  action,
  children,
  className,
}: {
  action: (previous: StorePhotoActionState, formData: FormData) => Promise<StorePhotoActionState>;
  children: React.ReactNode;
  className?: string;
}): React.JSX.Element {
  const [state, formAction] = useActionState(action, undefined);
  return (
    <form action={formAction} className={className}>
      {children}
      {state?.error ? (
        <p role="alert" className="mt-2 text-xs text-destructive">
          {state.error}
        </p>
      ) : null}
      {state?.ok ? (
        <p role="status" className="mt-2 text-xs text-muted-foreground">
          {state.ok}
        </p>
      ) : null}
    </form>
  );
}

export function PendingButton({
  children,
  variant = "outline",
}: {
  children: React.ReactNode;
  variant?: "outline" | "ghost" | "destructive";
}): React.JSX.Element {
  const { pending } = useFormStatus();
  return (
    <Button type="submit" size="sm" variant={variant} disabled={pending}>
      {pending ? <Loader2 className="h-3.5 w-3.5 animate-spin" /> : null}
      {children}
    </Button>
  );
}
