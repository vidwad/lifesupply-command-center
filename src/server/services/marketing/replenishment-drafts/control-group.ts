/**
 * Control-group split (MKT-02a): the no-contact hold-out proposed in MKT-01,
 * a stable 20% of customers by a hash of the customer id. Pure arithmetic;
 * the split is a proposal shown as counts and flags, not a list anyone acts
 * on. MKT-GO decides whether a hold-out is used, and MKT-03 would measure
 * incremental sale orders and net sales (shared sale rule) over 30 days
 * against it, with unsubscribe and complaint counts, reporting attributed
 * and measured revenue side by side and never adding attributed revenue to
 * company sales.
 *
 * The hash is per customer, not per worklist entry, so a customer with two
 * products due is held out entirely or not at all, and the same customer
 * lands in the same group on every store, page load and day. The hash is
 * FNV-1a (32-bit) with a final avalanche so structured ids ("cust-0001",
 * cuids) spread evenly over the hundred buckets; buckets below the share
 * are the control.
 */

/** Share of customers held out of contact as the control group. */
export const CONTROL_GROUP_SHARE = 0.2;
/** Buckets the hash is reduced to; the control is the lowest `share` of them. */
export const CONTROL_GROUP_BUCKETS = 100;

/** Pure: FNV-1a over UTF-16 code units with a murmur3-style finaliser, as an unsigned 32-bit int. */
export function hashCustomerId(customerId: string): number {
  let hash = 0x811c9dc5;
  for (let i = 0; i < customerId.length; i += 1) {
    hash ^= customerId.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193) >>> 0;
  }
  hash ^= hash >>> 16;
  hash = Math.imul(hash, 0x85ebca6b) >>> 0;
  hash ^= hash >>> 13;
  hash = Math.imul(hash, 0xc2b2ae35) >>> 0;
  hash ^= hash >>> 16;
  return hash >>> 0;
}

export type ControlGroupAssignment = {
  /** 0 to CONTROL_GROUP_BUCKETS - 1. */
  bucket: number;
  /** True when the customer is held out of contact. */
  control: boolean;
};

/** Pure: the bucket and the group for one customer id. */
export function assignControlGroup(
  customerId: string,
  share = CONTROL_GROUP_SHARE,
): ControlGroupAssignment {
  const bucket = hashCustomerId(customerId) % CONTROL_GROUP_BUCKETS;
  return { bucket, control: bucket < Math.round(share * CONTROL_GROUP_BUCKETS) };
}
