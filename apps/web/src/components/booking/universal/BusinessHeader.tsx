'use client';
import { Globe2 } from 'lucide-react';
import { cityFromZone } from '@/lib/format';
import type { UniversalCatalog } from '@/lib/types-public';
import { QuickLinks } from '../QuickLinks';
import { RestaurantHeader } from '../RestaurantHeader';
import { usePublicT } from './lib/i18n';

/** Business header for service tenants: logo/initials in the accent, address and the time zone label. */
export function BusinessHeader({ catalog, compact, links }: { catalog: UniversalCatalog; compact?: boolean; links?: boolean }) {
  const t = usePublicT('svc.header');
  const zone = catalog.restaurant.time_zone;
  return (
    <div className="flex flex-col gap-2">
      <RestaurantHeader restaurant={catalog.restaurant} compact={compact} />
      <p className="flex items-center gap-1.5 pl-[4.5rem] text-sm text-ink-muted">
        <Globe2 size={14} aria-hidden="true" />
        {t('timeZone', { city: cityFromZone(zone), zone })}
      </p>
      {links && <QuickLinks catalog={catalog} />}
    </div>
  );
}
