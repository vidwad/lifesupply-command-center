/**
 * The import page's outcome message travels in a short-lived cookie, not the
 * address, so no link can put words in the page's alert box (MI-01b review).
 * The cookie carries an id that the redirect's address names too: the page
 * shows the message only when the two agree, so a stale message never
 * reappears beside a later page.
 */
export const FLASH_COOKIE = "mi_import_flash";

export type Flash = { id?: string; ok?: string; error?: string };

/** Pure: the message a cookie carries for this address's id, or nothing. */
export function readFlash(
  raw: string | undefined,
  id: string | undefined,
): { ok?: string; error?: string } {
  if (!raw || !id) return {};
  try {
    const parsed = JSON.parse(raw) as { id?: unknown; ok?: unknown; error?: unknown };
    if (parsed.id !== id) return {};
    return {
      ok: typeof parsed.ok === "string" ? parsed.ok.slice(0, 500) : undefined,
      error: typeof parsed.error === "string" ? parsed.error.slice(0, 500) : undefined,
    };
  } catch {
    return {};
  }
}
