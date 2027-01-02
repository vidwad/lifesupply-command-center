import {
  Crosshair,
  BarChart3,
  Bot,
  Boxes,
  Briefcase,
  Building2,
  Calculator,
  Camera,
  CircleDollarSign,
  ClipboardCheck,
  ClipboardList,
  FileSpreadsheet,
  FileText,
  Gauge,
  Globe,
  LayoutDashboard,
  Lightbulb,
  LineChart,
  ListChecks,
  Megaphone,
  PackageCheck,
  ShieldCheck,
  ShoppingCart,
  Sparkles,
  TrendingUp,
  type LucideIcon,
  Users,
  Wrench,
} from "lucide-react";

import { PERMISSIONS, type PermissionKey } from "@/lib/permissions";

export type NavItem = {
  label: string;
  href: string;
  icon: LucideIcon;
  permission: PermissionKey;
  badge?: string;
  /**
   * Other addresses whose pages belong to this item: screens reached from it
   * that live beside its address, not beneath it.
   */
  alsoUnder?: readonly string[];
};

/**
 * Primary left-nav items. Order matches docs/08 §3.2.
 * Each item is gated by a single permission key — if the user lacks it,
 * the item does not render.
 */
export const PRIMARY_NAV: NavItem[] = [
  {
    label: "Executive Summary",
    href: "/dashboard",
    icon: LayoutDashboard,
    permission: PERMISSIONS.DASHBOARD_VIEW,
  },
  {
    label: "Operations",
    href: "/operations",
    icon: Gauge,
    permission: PERMISSIONS.DASHBOARD_OPERATIONS_VIEW,
  },
  {
    label: "Orders",
    href: "/orders",
    icon: ShoppingCart,
    permission: PERMISSIONS.ORDERS_VIEW,
  },
  {
    label: "Customers",
    href: "/customers",
    icon: Users,
    permission: PERMISSIONS.CUSTOMERS_VIEW,
  },
  {
    label: "Clinic supply",
    href: "/clinic",
    icon: PackageCheck,
    permission: PERMISSIONS.CLINIC_ACCESS,
  },
  {
    label: "Products & Catalog",
    href: "/products",
    icon: Boxes,
    permission: PERMISSIONS.PRODUCTS_VIEW,
  },
  {
    // Which products to focus on, and why (product owner, 2026-12-30).
    label: "Product Intelligence",
    href: "/products/intelligence",
    icon: Lightbulb,
    permission: PERMISSIONS.PRODUCTS_VIEW,
  },
  {
    label: "Product Studio",
    href: "/products/studio",
    icon: Camera,
    permission: PERMISSIONS.PRODUCTS_UPDATE,
  },
  {
    label: "Product Studio runs",
    href: "/automation/product-studio",
    icon: Camera,
    // The run permission (owner decision, 2026-12-31): an Admin who may start
    // runs sees them; the pages also admit the Automation Center's permission.
    permission: PERMISSIONS.PRODUCTS_APPROVE_BIGCOMMERCE_UPDATE,
  },
  {
    label: "Pricing Intelligence",
    href: "/products/pricing",
    icon: CircleDollarSign,
    permission: PERMISSIONS.PRICING_VIEW,
  },
  {
    label: "Pricing runs",
    href: "/products/pricing/runs",
    icon: ListChecks,
    permission: PERMISSIONS.PRICING_VIEW,
  },
  {
    label: "Price recommendations",
    href: "/products/pricing/recommendations",
    icon: Calculator,
    permission: PERMISSIONS.PRICING_VIEW,
  },
  {
    label: "Supplier price updates",
    href: "/products/pricing/supplier-updates",
    icon: FileSpreadsheet,
    permission: PERMISSIONS.PRICING_VIEW,
    // An update's own screens: what it sent, hid, created and its progress.
    alsoUnder: [
      "/products/pricing/supplier-sends",
      "/products/pricing/supplier-archives",
      "/products/pricing/supplier-new-products",
      "/products/pricing/supplier-progress",
    ],
  },
  {
    label: "Pricing operations",
    href: "/products/pricing/operations",
    icon: ClipboardCheck,
    permission: PERMISSIONS.PRICING_VIEW,
  },
  {
    label: "Suppliers",
    href: "/suppliers",
    icon: Building2,
    permission: PERMISSIONS.SUPPLIERS_VIEW,
  },
  {
    label: "Financials",
    href: "/financials",
    icon: CircleDollarSign,
    permission: PERMISSIONS.FINANCIALS_VIEW_SUMMARY,
  },
  {
    label: "Marketing",
    href: "/marketing",
    icon: Megaphone,
    permission: PERMISSIONS.MARKETING_VIEW,
  },
  {
    label: "Marketing Intelligence",
    href: "/marketing/intelligence",
    icon: TrendingUp,
    permission: PERMISSIONS.MARKETING_VIEW,
  },
  {
    label: "Marketing targets",
    href: "/marketing/intelligence/targets",
    icon: Crosshair,
    permission: PERMISSIONS.MARKETING_MANAGE_TARGETS,
  },
  {
    label: "Analytics",
    href: "/analytics",
    icon: LineChart,
    permission: PERMISSIONS.ANALYTICS_VIEW,
  },
  {
    label: "AI Analyst",
    href: "/ai-analyst",
    icon: Bot,
    permission: PERMISSIONS.AI_USE,
  },
  {
    label: "Reports",
    href: "/reports",
    icon: FileText,
    permission: PERMISSIONS.REPORTS_VIEW,
  },
  {
    label: "Tasks & Workflows",
    href: "/tasks",
    icon: ClipboardList,
    permission: PERMISSIONS.TASKS_VIEW,
  },
  {
    label: "Approvals",
    href: "/approvals",
    icon: ShieldCheck,
    permission: PERMISSIONS.TASKS_VIEW,
  },
  {
    label: "Investor Relations",
    href: "/investors",
    icon: Briefcase,
    permission: PERMISSIONS.INVESTORS_VIEW,
  },
  {
    label: "M&A / Opportunities",
    href: "/opportunities",
    icon: TrendingUp,
    permission: PERMISSIONS.OPPORTUNITIES_VIEW,
  },
  {
    label: "Automation Center",
    href: "/automation",
    icon: Wrench,
    permission: PERMISSIONS.ADMIN_MANAGE_INTEGRATIONS,
  },
  {
    label: "Public Website",
    href: "/public-web",
    icon: Globe,
    permission: PERMISSIONS.PUBLIC_WEB_EDIT,
  },
  {
    // Owner decision, 2026-12-31: one list for price checks, comparisons and photos.
    label: "Competitors",
    href: "/admin/competitors",
    icon: Building2,
    permission: PERMISSIONS.PRICING_MANAGE_COMPETITORS,
  },
  {
    label: "Admin Settings",
    href: "/admin",
    icon: ShieldCheck,
    permission: PERMISSIONS.ADMIN_MANAGE_USERS,
  },
];

export const NAV_ICONS = {
  Sparkles,
  BarChart3,
};

/**
 * The sidebar's groups (2026-11-04, after the owner's pookt-operations
 * app): the primary items by the job they serve. An item missing from
 * every group is not shown in the sidebar; the command palette still
 * lists all of `PRIMARY_NAV`.
 *
 * Sections as the owner set them on 2026-12-29: Products, Fulfillment and
 * Marketing & Analytics added. Suppliers sits under Fulfillment, where supplier
 * order automation will join it when it is built; a group with nothing the
 * reader may see is not shown.
 */
export type NavGroup = { label: string; items: NavItem[] };

const GROUP_HREFS: ReadonlyArray<readonly [label: string, hrefs: readonly string[]]> = [
  ["Overview", ["/dashboard", "/operations"]],
  ["Commerce", ["/orders", "/customers", "/clinic"]],
  ["Products", ["/products", "/products/intelligence", "/products/studio"]],
  [
    "Pricing",
    [
      "/products/pricing",
      "/products/pricing/runs",
      "/products/pricing/recommendations",
      "/products/pricing/supplier-updates",
      "/products/pricing/operations",
    ],
  ],
  ["Fulfillment", ["/suppliers"]],
  [
    "Marketing & Analytics",
    ["/marketing", "/marketing/intelligence", "/marketing/intelligence/targets", "/analytics"],
  ],
  ["Finance & Growth", ["/financials", "/investors", "/opportunities"]],
  ["Intelligence", ["/ai-analyst", "/reports"]],
  ["Workflow", ["/tasks", "/approvals"]],
  [
    "Administration",
    ["/automation", "/automation/product-studio", "/public-web", "/admin/competitors", "/admin"],
  ],
];

export const NAV_GROUPS: NavGroup[] = GROUP_HREFS.map(([label, hrefs]) => ({
  label,
  items: hrefs
    .map((href) => PRIMARY_NAV.find((item) => item.href === href))
    .filter((item): item is NavItem => item != null),
}));

/**
 * The one item of `items` an address belongs to: the deepest matching one.
 *
 * Several items live under another's address (`/products/studio` and the
 * pricing pages under `/products`, Product Studio runs under `/automation`),
 * so a page there matches its parent too. The sidebar lights one item, the
 * deepest, or the parent stays lit after moving to the child (owner report,
 * 2026-12-28). Given the items a reader may see, a page whose own item is
 * hidden from them falls back to the nearest one above it.
 */
export function activeNavItem<T extends Pick<NavItem, "href" | "alsoUnder">>(
  pathname: string,
  items: readonly T[],
): T | null {
  let best: T | null = null;
  let bestLength = 0;
  for (const item of items) {
    for (const address of [item.href, ...(item.alsoUnder ?? [])]) {
      const matches = pathname === address || pathname.startsWith(`${address}/`);
      if (matches && address.length > bestLength) {
        best = item;
        bestLength = address.length;
      }
    }
  }
  return best;
}

/** The navigation item an address belongs to: the deepest matching one. */
export function navItemForPath(pathname: string): NavItem | null {
  return activeNavItem(pathname, PRIMARY_NAV);
}

export function navGroupForPath(pathname: string): NavGroup | null {
  const item = navItemForPath(pathname);
  if (!item) return null;
  return NAV_GROUPS.find((group) => group.items.includes(item)) ?? null;
}
