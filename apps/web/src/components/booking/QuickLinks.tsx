'use client';
import { useId, useState, type ComponentType, type ReactNode } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { DateTime, Info } from 'luxon';
import {
  Clock,
  ExternalLink,
  Globe,
  Instagram,
  MapPin,
  Phone,
  Search,
  UtensilsCrossed,
  Tag,
} from 'lucide-react';
import { hhmmLabel } from '@/lib/format';
import type { Catalog, OpeningHour } from '@/lib/types';
import { directionsUrl, mapEmbedUrl } from '@/lib/maps';
import { cn } from '@/components/ui';
import { useEmbed } from './BookingShell';

const pill =
  'inline-flex min-h-11 items-center gap-2 rounded-full border border-line-strong bg-surface px-4 text-[15px] font-medium text-ink transition-colors ' +
  'hover:border-accent hover:bg-accent-soft focus-visible:outline-3 focus-visible:outline-offset-2 motion-reduce:transition-none';

type Icon = ComponentType<{ size?: number; 'aria-hidden'?: boolean; className?: string }>;

function Pill({
  href,
  icon: I,
  children,
  external,
}: {
  href: string;
  icon: Icon;
  children: ReactNode;
  external?: boolean;
}) {
  const t = useTranslations('bookingLinks');
  const inner = (
    <>
      <I size={17} aria-hidden className="text-accent" />
      {children}
      {external && (
        <>
          <ExternalLink size={14} aria-hidden className="text-ink-subtle" />
          <span className="sr-only">{t('newTab')}</span>
        </>
      )}
    </>
  );
  if (external) {
    return (
      <a href={href} target="_blank" rel="noopener noreferrer" className={pill}>
        {inner}
      </a>
    );
  }
  if (href.startsWith('tel:')) {
    return (
      <a href={href} className={pill}>
        {inner}
      </a>
    );
  }
  return (
    <Link href={href} className={pill}>
      {inner}
    </Link>
  );
}

/** Weekly booking hours, Monday first, today highlighted in the business time zone. */
function HoursPanel({
  id,
  hours,
  zone,
  mapUrl,
  address,
}: {
  id: string;
  hours: OpeningHour[];
  zone: string;
  mapUrl: string | null;
  address?: string | null;
}) {
  const t = useTranslations('bookingLinks');
  const today = DateTime.now().setZone(zone).weekday;
  const names = Info.weekdays('long');
  return (
    <section
      id={id}
      aria-label={mapUrl ? t('hoursLocation') : t('hoursTitle')}
      className={cn(
        'mt-3 w-full rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]',
        mapUrl ? 'max-w-2xl' : 'max-w-sm',
      )}
    >
      <div className={cn(mapUrl && 'grid gap-4 sm:grid-cols-2')}>
        {hours.length > 0 && (
          <div>
            <h2 className="mb-2 text-[15px] font-semibold text-ink">{t('hoursTitle')}</h2>
            <dl className="flex flex-col gap-0.5 text-[15px]">
              {[1, 2, 3, 4, 5, 6, 7].map((wd) => {
                const day = hours.filter((h) => h.weekday === wd);
                const isToday = wd === today;
                return (
                  <div
                    key={wd}
                    className={cn(
                      'flex justify-between gap-4 rounded-lg px-2 py-1.5',
                      isToday && 'bg-accent-soft font-semibold',
                    )}
                  >
                    <dt>
                      {names[wd - 1]}
                      {isToday && <span className="sr-only"> ({t('today')})</span>}
                    </dt>
                    <dd className="tabular text-right">
                      {day.length ? (
                        day.map((h) => (
                          <span
                            key={`${h.start}-${h.end}`}
                            className="block"
                          >{`${hhmmLabel(h.start)} – ${hhmmLabel(h.end)}`}</span>
                        ))
                      ) : (
                        <span className="text-ink-muted">{t('closed')}</span>
                      )}
                    </dd>
                  </div>
                );
              })}
            </dl>
          </div>
        )}
        {mapUrl && (
          <div>
            <h2 className="mb-2 text-[15px] font-semibold text-ink">{t('location')}</h2>
            {address && <p className="mb-2 text-[15px] text-ink-muted">{address}</p>}
            <iframe
              src={mapUrl}
              title={t('mapTitle', { address: address ?? '' })}
              loading="lazy"
              referrerPolicy="no-referrer-when-downgrade"
              className="aspect-[4/3] w-full rounded-xl border border-line"
            />
          </div>
        )}
      </div>
    </section>
  );
}

function menuLabel(
  industry: string | undefined,
  t: ReturnType<typeof useTranslations<'bookingLinks'>>,
) {
  if (!industry || industry === 'restaurant') return { label: t('menu'), icon: UtensilsCrossed };
  if (industry === 'hotel' || industry === 'rental') return { label: t('rates'), icon: Tag };
  return { label: t('prices'), icon: Tag };
}

/**
 * The business's own quick links under the booking page header. Hosted page: menu / prices, directions,
 * call, hours, find my booking, website, Instagram. Embedded widget: only "Find my booking", because the
 * host website already shows the rest.
 */
export function QuickLinks({
  catalog,
}: {
  catalog: Pick<Catalog, 'restaurant' | 'opening_hours'>;
}) {
  const t = useTranslations('bookingLinks');
  const { embed, href } = useEmbed();
  const [hoursOpen, setHoursOpen] = useState(false);
  const hoursId = useId();
  const r = catalog.restaurant;
  const find = (
    <Pill href={href(`/${r.slug}/find`)} icon={Search}>
      {t('findBooking')}
    </Pill>
  );
  if (embed) return <nav aria-label={t('label')}>{find}</nav>;
  const menu = menuLabel(r.industry, t);
  const hours = catalog.opening_hours ?? [];
  const mapUrl = mapEmbedUrl(r.address);
  return (
    // inline-size containment: the scrolling row never widens the page on phones.
    <nav aria-label={t('label')} className="w-full [contain:inline-size]">
      <ul className="relative -mx-4 flex gap-2 overflow-x-auto px-4 pb-1 [scrollbar-width:none] sm:mx-0 sm:flex-wrap sm:overflow-visible sm:px-0 [&>li]:shrink-0">
        {r.links?.menu_url && (
          <li>
            <Pill href={r.links.menu_url} icon={menu.icon} external>
              {menu.label}
            </Pill>
          </li>
        )}
        {r.address && (
          <li>
            <Pill href={directionsUrl(r.address)} icon={MapPin} external>
              {t('directions')}
            </Pill>
          </li>
        )}
        {r.phone && (
          <li>
            <Pill href={`tel:${r.phone.replace(/[^\d+]/g, '')}`} icon={Phone}>
              {t('call')}
            </Pill>
          </li>
        )}
        {(hours.length > 0 || mapUrl) && (
          <li>
            <button
              type="button"
              aria-expanded={hoursOpen}
              aria-controls={hoursId}
              onClick={() => setHoursOpen((o) => !o)}
              className={cn(pill, hoursOpen && 'border-accent bg-accent-soft')}
            >
              <Clock size={17} aria-hidden="true" className="text-accent" />
              {mapUrl ? t('hoursAndMap') : t('hours')}
            </button>
          </li>
        )}
        <li>{find}</li>
        {r.links?.website_url && (
          <li>
            <Pill href={r.links.website_url} icon={Globe} external>
              {t('website')}
            </Pill>
          </li>
        )}
        {r.links?.instagram_url && (
          <li>
            <Pill href={r.links.instagram_url} icon={Instagram} external>
              {t('instagram')}
            </Pill>
          </li>
        )}
      </ul>
      {hoursOpen && (
        <HoursPanel
          id={hoursId}
          hours={hours}
          zone={r.time_zone}
          mapUrl={mapUrl}
          address={r.address}
        />
      )}
    </nav>
  );
}
