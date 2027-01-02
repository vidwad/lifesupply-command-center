"use client";

/**
 * A submit button that disables itself while its form is sending, so a
 * double click cannot send the form twice (MI-04d review).
 */
import { useFormStatus } from "react-dom";

export function PendingSubmitButton({
  children,
  pendingLabel,
  className,
  ariaLabel,
  name,
  value,
}: {
  children: React.ReactNode;
  pendingLabel: string;
  className?: string;
  ariaLabel?: string;
  name?: string;
  value?: string;
}) {
  const { pending } = useFormStatus();
  return (
    <button
      type="submit"
      disabled={pending}
      aria-disabled={pending}
      aria-label={ariaLabel}
      name={name}
      value={value}
      className={`${className ?? ""} disabled:opacity-60`}
    >
      {pending ? pendingLabel : children}
    </button>
  );
}
