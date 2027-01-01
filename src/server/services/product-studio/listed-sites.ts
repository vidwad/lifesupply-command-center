/**
 * The competitor list, as Product Studio's searches read it (owner
 * decisions, 2026-12-31): listed sites first, the open web only when none of
 * them has the product, and results from outside the list labelled.
 *
 * "photos" reads the sites ticked for photos, "comparisons" those ticked for
 * product comparisons; only enabled entries count. Manufacturers come first,
 * then distributors, competitor retailers and marketplaces. Reads only.
 */
import { isOwnStoreHost } from "@/lib/own-stores";
import { prisma } from "@/server/db/client";
import { competitorHostKey } from "@/server/services/pricing/validation";

export type ListedSite = { id: string; name: string; siteType: string; host: string };

export type ListedSiteUse = "photos" | "comparisons";

/**
 * The most domains one restricted search is given. Beyond it the rest are
 * still preferred by name in the prompt and by the labels, just not enforced.
 */
export const MAX_ALLOWED_DOMAINS = 100;

const TYPE_ORDER: Record<string, number> = {
  manufacturer: 0,
  distributor: 1,
  competitor_retailer: 2,
  marketplace: 3,
};

/** Pure: the list in search order, one entry per host, hosts only. */
export function orderListedSites(
  rows: readonly { id: string; name: string; siteType: string; baseUrl: string }[],
): ListedSite[] {
  const seen = new Set<string>();
  const sites: ListedSite[] = [];
  for (const row of [...rows].sort(
    (a, b) =>
      (TYPE_ORDER[a.siteType] ?? 9) - (TYPE_ORDER[b.siteType] ?? 9) || a.name.localeCompare(b.name),
  )) {
    const host = competitorHostKey(row.baseUrl);
    // Our own stores are never a competitor (2026-12-31).
    if (!host || seen.has(host) || isOwnStoreHost(host)) continue;
    seen.add(host);
    sites.push({ id: row.id, name: row.name, siteType: row.siteType, host });
  }
  return sites;
}

export async function loadListedSites(use: ListedSiteUse): Promise<ListedSite[]> {
  const rows = await prisma.pricingCompetitor.findMany({
    where: {
      enabled: true,
      ...(use === "photos" ? { useForPhotos: true } : { useForComparisons: true }),
    },
    select: { id: true, name: true, siteType: true, baseUrl: true },
  });
  return orderListedSites(rows);
}

/** Pure: the domains a restricted search is limited to. */
export function allowedDomainsOf(sites: readonly ListedSite[]): string[] {
  return sites.slice(0, MAX_ALLOWED_DOMAINS).map((site) => site.host);
}

/** Pure: the listed site a page belongs to (its host or a subdomain of it), if any. */
export function listedSiteFor(
  url: string | null | undefined,
  sites: readonly ListedSite[],
): ListedSite | null {
  const host = url ? competitorHostKey(url) : null;
  if (!host) return null;
  return sites.find((site) => host === site.host || host.endsWith("." + site.host)) ?? null;
}
