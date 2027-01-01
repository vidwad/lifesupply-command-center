import { Badge } from "@/components/ui/badge";
import { listedSiteFor, type ListedSite } from "@/server/services/product-studio/listed-sites";

/**
 * Whether a page is on the competitor list (owner decisions, 2026-12-31):
 * results from outside the list are labelled. Shown only when a list exists.
 */
export function ListedBadge({
  url,
  sites,
}: {
  url: string | null | undefined;
  sites: readonly ListedSite[];
}): React.JSX.Element | null {
  if (sites.length === 0) return null;
  const site = listedSiteFor(url, sites);
  return site ? (
    <Badge variant="success" className="text-[10px]">
      Listed site
    </Badge>
  ) : (
    <Badge variant="outline" className="text-[10px]">
      Outside the list
    </Badge>
  );
}
