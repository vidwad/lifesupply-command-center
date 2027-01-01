/**
 * The operator's own storefronts. Their images and prices are the
 * catalogue's, never a competitor's: they are excluded from seller searches,
 * and cannot be put on the competitor list (2026-12-31).
 */
export const OWN_STORE_HOSTS = [
  "lifesupply.ca",
  "wellmartmedical.com",
  "lifesupplyclinics.com",
  "balkowitsch.com",
];

export function isOwnStoreHost(host: string): boolean {
  const h = host
    .replace(/^www\./i, "")
    .replace(/\.$/, "")
    .toLowerCase();
  return OWN_STORE_HOSTS.some((own) => h === own || h.endsWith("." + own));
}
