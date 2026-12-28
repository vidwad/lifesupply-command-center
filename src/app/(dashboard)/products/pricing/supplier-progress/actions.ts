"use server";

/**
 * The one action of the supplier update progress page: running the
 * verification check (docs/46 §5.6). The check reads the store and writes
 * only its own record; it sends nothing.
 */
import { revalidatePath } from "next/cache";

import { PERMISSIONS } from "@/lib/permissions";
import { requirePermission } from "@/server/permissions";
import { runSupplierUpdateVerification } from "@/server/services/pricing/supplier-update-verify/verify";
import { PricingValidationError } from "@/server/services/pricing/validation";

export type VerifyActionState = { error?: string; ok?: string } | undefined;

export async function runSupplierUpdateVerificationAction(
  _previous: VerifyActionState,
  formData: FormData,
): Promise<VerifyActionState> {
  const user = await requirePermission(PERMISSIONS.PRICING_RUN_CHECKS);
  const updateId = String(formData.get("updateId") ?? "");
  try {
    const result = await runSupplierUpdateVerification({
      updateId,
      actorUserId: user.id,
      actorPermissions: user.permissions,
    });
    revalidatePath(`/products/pricing/supplier-progress/${updateId}`);
    const n = (value: number) => value.toLocaleString("en-CA");
    const summary = `${n(result.checked)} checked: ${n(result.passed)} passed, ${n(result.failed)} failed, ${n(result.unreadable)} could not be read.`;
    const message = result.message ? `${summary} ${result.message}` : summary;
    return result.failed > 0 ? { error: message } : { ok: message };
  } catch (error) {
    if (error instanceof PricingValidationError) return { error: error.message };
    throw error;
  }
}
