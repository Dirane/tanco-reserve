'use client';
import { MapPin, Phone } from 'lucide-react';
import type { Catalog } from '@/lib/types';
import { QuickLinks } from './QuickLinks';

/** Business header. Pass `links` (the catalog) on a booking page's first screen to show the quick links row. */
export function TenantHeader({
  tenant,
  compact,
  links,
}: {
  tenant: Catalog['tenant'];
  compact?: boolean;
  links?: Pick<Catalog, 'tenant' | 'opening_hours'>;
}) {
  const initials = tenant.name
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0])
    .join('')
    .toUpperCase();
  return (
    <div className="flex flex-col gap-4">
      <header className="flex items-start gap-4">
        {tenant.logo_url ? (
          // eslint-disable-next-line @next/next/no-img-element -- arbitrary tenant-hosted logo
          <img
            src={tenant.logo_url}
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
            {tenant.name}
          </h1>
          {!compact && tenant.description && (
            <p className="mt-1.5 text-[15px] leading-relaxed text-ink-muted">
              {tenant.description}
            </p>
          )}
          <div className="mt-2 flex flex-wrap gap-x-4 gap-y-1 text-sm text-ink-muted">
            {tenant.address && (
              <span className="inline-flex items-center gap-1.5">
                <MapPin size={14} aria-hidden="true" />
                {tenant.address}
              </span>
            )}
            {tenant.phone && !compact && (
              <a
                href={`tel:${tenant.phone.replace(/\s/g, '')}`}
                className="inline-flex items-center gap-1.5 underline-offset-2 hover:underline"
              >
                <Phone size={14} aria-hidden="true" />
                {tenant.phone}
              </a>
            )}
          </div>
        </div>
      </header>
      {links && <QuickLinks catalog={links} />}
    </div>
  );
}
