'use client';
import { MapPin, Phone } from 'lucide-react';
import type { Catalog } from '@/lib/types';
import { QuickLinks } from './QuickLinks';

/** Business header. Pass `links` (the catalog) on a booking page's first screen to show the quick links row. */
export function RestaurantHeader({
  restaurant,
  compact,
  links,
}: {
  restaurant: Catalog['restaurant'];
  compact?: boolean;
  links?: Pick<Catalog, 'restaurant' | 'opening_hours'>;
}) {
  const initials = restaurant.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-start gap-4">
        {restaurant.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- arbitrary tenant-hosted logo
          <img
            src={restaurant.logo_url}
            alt=""
            className="h-14 w-14 shrink-0 rounded-2xl object-cover"
          />
        ) : (
          <span
            aria-hidden="true"
            className="flex h-14 w-14 shrink-0 items-center justify-center rounded-2xl bg-accent font-display text-xl font-semibold text-accent-ink"
          >
            {initials}
          </span>
        )}
        <div className="min-w-0">
          <h1
            className={
              compact
                ? 'font-display text-2xl font-semibold leading-tight'
                : 'font-display text-3xl font-semibold leading-tight sm:text-4xl'
            }
          >
            {restaurant.name}
          </h1>
          {!compact && restaurant.description && (
            <p className="mt-1.5 text-[15px] leading-relaxed text-ink-muted">
              {restaurant.description}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted">
            {restaurant.address && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} aria-hidden="true" />
                {restaurant.address}
              </span>
            )}
            {restaurant.phone && !compact && (
              <a
                href={`tel:${restaurant.phone.replace(/\s/g, '')}`}
                className="inline-flex items-center gap-1.5 underline-offset-2 hover:underline"
              >
                <Phone size={14} aria-hidden="true" />
                {restaurant.phone}
              </a>
            )}
          </div>
        </div>
      </header>
      {links && <QuickLinks catalog={links} />}
    </div>
  );
}
