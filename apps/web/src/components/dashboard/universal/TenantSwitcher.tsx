'use client';
import { useRouter } from 'next/navigation';
import { useAuth } from '@/lib/auth';
import { useDT } from './i18n';
import { useMe } from './hooks';

/**
 * Business switcher for users with several memberships (owner@demo.tanco owns all demo tenants).
 * Memberships come from `/v1/auth/me` (fresh, with industry) and fall back to the login response.
 */
export function TenantSwitcher({ fallbackName }: { fallbackName?: string | null }) {
  const t = useDT('dashboard.switcher');
  const ti = useDT('dashboard.industries');
  const { session, switchRestaurant } = useAuth();
  const me = useMe();
  const router = useRouter();
  const memberships = me.data?.memberships?.length ? me.data.memberships : (session?.memberships ?? []);

  if (!session || memberships.length <= 1) return <p className="truncate text-base font-semibold">{fallbackName}</p>;

  const label = (m: (typeof memberships)[number]) => {
    const industry = 'industry' in m && m.industry ? (ti.has(`${m.industry}.name`) ? ti(`${m.industry}.name`) : m.industry) : null;
    return industry ? `${m.restaurantName} · ${industry}` : m.restaurantName;
  };

  return (
    <label className="flex min-w-0 items-center gap-2">
      <span className="sr-only">{t('label')}</span>
      <select
        value={session.restaurantId ?? ''}
        onChange={(e) => {
          switchRestaurant(e.target.value);
          router.push('/dashboard');
        }}
        data-testid="tenant-switcher"
        className="min-h-11 max-w-[280px] truncate rounded-xl border border-line-strong bg-surface px-3 text-[15px] font-semibold"
      >
        {memberships.map((m) => (
          <option key={m.restaurantId} value={m.restaurantId}>
            {label(m)}
          </option>
        ))}
      </select>
    </label>
  );
}
