/**
 * The import page's outcome message travels in a short-lived cookie, not the
 * address, so no link can put words in the page's alert box (MI-01b review).
 */
export const FLASH_COOKIE = "mi_import_flash";

/** Pure: the message a cookie carries, or nothing when it is absent or malformed. */
export function readFlash(raw: string | undefined): { ok?: string; error?: string } {
  if (!raw) return {};
  try {
    const parsed = JSON.parse(raw) as { ok?: unknown; error?: unknown };
    return {
      ok: typeof parsed.ok === "string" ? parsed.ok.slice(0, 500) : undefined,
      error: typeof parsed.error === "string" ? parsed.error.slice(0, 500) : undefined,
    };
  } catch {
    return {};
  }
}
