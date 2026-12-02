import Image from "next/image";

import { SUPPLIER_LOGOS } from "@/lib/public-site/supplier-logos";

/**
 * A static selection of registered brands carried by the operating stores.
 * The legacy export and data hook remain compatible; no moving belt or
 * duplicate list is rendered. These are not client or partner endorsements.
 */
export function SupplierMarquee({ label }: { label: string }) {
  return (
    <section
      aria-label={label}
      data-supplier-marquee
      className="border-b border-[var(--lsh-rule)] bg-[var(--lsh-warm)] py-8 text-[var(--lsh-charcoal)]"
    >
      <div className="mx-auto max-w-7xl px-5 lg:px-8">
        <p className="text-center text-xs font-medium text-[var(--lsh-muted)]">{label}</p>
        <ul className="mt-6 grid grid-cols-3 items-center gap-x-8 gap-y-6 sm:grid-cols-6">
          {SUPPLIER_LOGOS.slice(0, 6).map((logo) => (
            <li key={logo.slug} className="flex min-w-0 items-center justify-center">
              <Image
                src={logo.src}
                alt={logo.name}
                width={logo.width}
                height={logo.height}
                sizes="(min-width: 640px) 150px, 100px"
                className="h-9 w-auto max-w-full opacity-80"
              />
            </li>
          ))}
        </ul>
      </div>
    </section>
  );
}
