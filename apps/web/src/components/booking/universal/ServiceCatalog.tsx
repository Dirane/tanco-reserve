'use client';
import { useMemo } from 'react';
import { SearchX } from 'lucide-react';
import type { PublicService, UniversalCatalog } from '@/lib/types-public';
import { EmptyState } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { BusinessHeader } from './BusinessHeader';
import { NotLiveCard } from './NotLiveCard';
import { ServiceCard } from './ServiceCard';
import { groupServices } from './lib/catalog';
import { usePublicT } from './lib/i18n';

export function ServiceCatalog({ catalog }: { catalog: UniversalCatalog & { services: PublicService[] } }) {
  const t = usePublicT('svc.catalog');
  const { href, embed } = useEmbed();
  const slug = catalog.restaurant.slug;
  const groups = useMemo(() => groupServices(catalog.services, t('otherCategory')), [catalog.services, t]);
  const live = catalog.restaurant.status === 'LIVE';
  const single = groups.length === 1;

  return (
    <div className="flex flex-col gap-8">
      <BusinessHeader catalog={catalog} compact={embed} links />
      {!live ? (
        <NotLiveCard phone={catalog.restaurant.phone} />
      ) : catalog.services.length === 0 ? (
        <EmptyState icon={SearchX} title={t('emptyTitle')} description={t('emptyBody')} />
      ) : (
        <div className="flex flex-col gap-8">
          {groups.map((g, i) => (
            <section key={g.category} aria-labelledby={`cat-${i}`} className="flex flex-col gap-3">
              <h2 id={`cat-${i}`} className={single ? 'sr-only' : 'text-xs font-semibold uppercase tracking-wider text-ink-subtle'}>
                {g.category}
              </h2>
              <ul className="grid grid-cols-1 gap-4 md:grid-cols-2">
                {g.services.map((s) => (
                  <li key={s.id}>
                    <ServiceCard service={s} href={href(`/${slug}/s/${encodeURIComponent(s.id)}`)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}
    </div>
  );
}
