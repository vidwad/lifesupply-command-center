/**
 * How a store listing stands with shoppers: whether it is shown, and whether
 * it can be bought. Pure definitions, shared by the writer that sets the two
 * (integrations/bigcommerce/listing-visibility-write.ts) and the rules that
 * decide when it may (services/pricing/supplier-listing-archive/rules.ts).
 */
export const LISTING_AVAILABILITIES = ["available", "disabled", "preorder"] as const;
export type ListingAvailability = (typeof LISTING_AVAILABILITIES)[number];

export type ListingState = { isVisible: boolean; availability: ListingAvailability };

/** Hidden from shoppers and not purchasable: what "archived" means here. */
export const ARCHIVED_STATE: ListingState = { isVisible: false, availability: "disabled" };

export const isListingAvailability = (value: unknown): value is ListingAvailability =>
  typeof value === "string" && (LISTING_AVAILABILITIES as readonly string[]).includes(value);
