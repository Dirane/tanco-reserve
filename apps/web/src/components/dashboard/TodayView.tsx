'use client';
import { useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { useTranslations } from 'next-intl';
import { CalendarPlus, RefreshCw, Search, StickyNote, UtensilsCrossed } from 'lucide-react';
import { hhmmLabel } from '@/lib/format';
import type { AdminBooking, ServicePeriod } from '@/lib/types';
import { Button, EmptyState, ErrorState, LinkButton, Skeleton, StatusChip, cn } from '@/components/ui';
import { BookingActions } from './BookingActions';
import { BookingDrawer } from './BookingDrawer';
import { DatePager } from './DatePager';
import { useAdminQuery, useBookings, useTenantQuery } from './hooks';
import { PageHeader, StatCard } from './PageHeader';
import { useDateParam } from './useDateParam';
import { useIndustry } from './universal/hooks';
import { ServiceToday } from './universal/ServiceToday';
import { OccasionBadge } from '@/components/booking/OccasionBadge';

const FILTERS = ['ALL', 'UPCOMING', 'SEATED', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;

export function TodayView() {
  const tenant = useTenantQuery();
  const { isRestaurant } = useIndustry();
  if (tenant.isPending) return <TodaySkeleton />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  if (!isRestaurant) return <ServiceToday zone={tenant.data.timeZone} />;
  return <Today zone={tenant.data.timeZone} />;
}

function Today({ zone }: { zone: string }) {
  const t = useTranslations('dashboard.today');
  const [date, setDate, today] = useDateParam(zone);
  const [filter, setFilter] = useState<(typeof FILTERS)[number]>('ALL');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const bookings = useBookings(date, { live: true });
  const rules = useAdminQuery<{ servicePeriods: ServicePeriod[] }>(['availability-rules'], '/v1/admin/availability-rules', undefined, { staleTime: 60_000 });

  const weekday = DateTime.fromISO(date).weekday;
  const periods = useMemo(
    () => (rules.data?.servicePeriods ?? []).filter((p) => p.weekday === weekday).sort((a, b) => a.startTime.localeCompare(b.startTime)),
    [rules.data, weekday],
  );

  const items = useMemo(() => bookings.data?.items ?? [], [bookings.data]);
  const periodOf = (b: AdminBooking) => {
    const p = periods.find((x) => b.localTime >= x.startTime && b.localTime < x.endTime);
    if (p) return p.name;
    return b.localTime < '16:00' ? t('daytime') : t('evening');
  };

  const filtered = items
    .filter((b) => {
      if (filter === 'ALL') return true;
      if (filter === 'UPCOMING') return b.status === 'CONFIRMED' || b.status === 'PENDING_PAYMENT';
      return b.status === filter;
    })
    .filter((b) => !search.trim() || `${b.guest.name} ${b.reference} ${b.guest.phone ?? ''}`.toLowerCase().includes(search.trim().toLowerCase()))
    .sort((a, b) => a.start.localeCompare(b.start));

  const groups: { name: string; items: AdminBooking[]; covers: number }[] = [];
  for (const b of filtered) {
    const name = periodOf(b);
    let g = groups.find((x) => x.name === name);
    if (!g) groups.push((g = { name, items: [], covers: 0 }));
    g.items.push(b);
    if (b.status !== 'CANCELLED' && b.status !== 'NO_SHOW' && b.status !== 'EXPIRED') g.covers += b.partySize;
  }

  const counted = items.filter((b) => !['CANCELLED', 'NO_SHOW', 'EXPIRED'].includes(b.status));
  const coversByPeriod = new Map<string, number>();
  for (const b of counted) coversByPeriod.set(periodOf(b), (coversByPeriod.get(periodOf(b)) ?? 0) + b.partySize);
  const periodNames = [...new Set([...periods.map((p) => p.name), ...coversByPeriod.keys()])];
  if (periodNames.length === 0) periodNames.push(t('daytime'), t('evening'));
  const seatedNow = items.filter((b) => b.status === 'SEATED').reduce((n, b) => n + b.partySize, 0);
  const open = items.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title={date === today ? t('title') : t('titleOther')}
        description={t('subtitle')}
        actions={
          <>
            <Button variant="ghost" onClick={() => bookings.refetch()} aria-label={t('refresh')} loading={bookings.isFetching && !bookings.isPending}>
              {!bookings.isFetching && <RefreshCw size={16} aria-hidden="true" />}
              <span className="hidden sm:inline">{t('refresh')}</span>
            </Button>
            <LinkButton href="/dashboard/new">
              <CalendarPlus size={16} aria-hidden="true" />
              {t('newBooking')}
            </LinkButton>
          </>
        }
      />

      <div className="mb-5">
        <DatePager date={date} today={today} onChange={setDate} />
      </div>

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-5">
        <StatCard label={t('statBookings')} value={bookings.data?.summary.bookings ?? counted.length} />
        <StatCard label={t('statCovers')} value={bookings.data?.summary.covers ?? counted.reduce((n, b) => n + b.partySize, 0)} tone="brand" />
        {periodNames.slice(0, 2).map((name) => (
          <StatCard key={name} label={t('statPeriodCovers', { period: name })} value={coversByPeriod.get(name) ?? 0} />
        ))}
        <StatCard label={t('statSeated')} value={seatedNow} hint={t('statSeatedHint')} />
      </div>

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t('filterLabel')} className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn(
                'min-h-10 rounded-full border px-3.5 text-sm font-medium',
                filter === f ? 'border-ink bg-ink text-white' : 'border-line-strong bg-surface text-ink-muted hover:text-ink',
              )}
            >
              {t(`filters.${f}`)}
            </button>
          ))}
        </div>
        <label className="relative ml-auto w-full sm:w-64">
          <span className="sr-only">{t('searchLabel')}</span>
          <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
          <input
            type="search"
            value={search}
            onChange={(e) => setSearch(e.target.value)}
            placeholder={t('searchPlaceholder')}
            className="min-h-11 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-[15px]"
          />
        </label>
      </div>

      {bookings.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 5 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : bookings.isError ? (
        <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState
            icon={UtensilsCrossed}
            title={items.length === 0 ? t('emptyTitle') : t('emptyFilteredTitle')}
            description={items.length === 0 ? t('emptyBody') : t('emptyFilteredBody')}
            action={items.length === 0 ? <LinkButton href="/dashboard/new" variant="secondary">{t('newBooking')}</LinkButton> : undefined}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g.name} aria-labelledby={`period-${g.name}`}>
              <div className="mb-2 flex items-baseline justify-between">
                <h2 id={`period-${g.name}`} className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
                  {g.name}
                </h2>
                <span className="text-sm text-ink-muted">{t('groupSummary', { bookings: g.items.length, covers: g.covers })}</span>
              </div>
              <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
                {g.items.map((b) => (
                  <li key={b.id} className="border-b border-line last:border-b-0">
                    <BookingRow booking={b} onOpen={() => setOpenId(b.id)} />
                  </li>
                ))}
              </ul>
            </section>
          ))}
        </div>
      )}

      <p className="mt-4 text-xs text-ink-subtle">{t('autoRefresh')}</p>
      <BookingDrawer booking={open} timeZone={zone} onClose={() => setOpenId(null)} />
    </>
  );
}

function BookingRow({ booking: b, onOpen }: { booking: AdminBooking; onOpen: () => void }) {
  const t = useTranslations('dashboard.today');
  const faded = ['CANCELLED', 'NO_SHOW', 'EXPIRED', 'COMPLETED'].includes(b.status);
  return (
    <div className={cn('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center', faded && 'bg-canvas/60')}>
      <button type="button" onClick={onOpen} className="flex min-h-12 min-w-0 flex-1 items-center gap-4 rounded-xl text-left">
        <span className={cn('tabular w-[76px] shrink-0 whitespace-nowrap text-base font-semibold', faded ? 'text-ink-subtle' : 'text-ink')}>{hhmmLabel(b.localTime)}</span>
        <span className="min-w-0 flex-1">
          <span className={cn('flex items-center gap-2 truncate font-semibold', faded && 'text-ink-muted')}>
            {b.guest.name}
            {b.note && <StickyNote size={14} aria-label={t('hasNote')} className="shrink-0 text-warning" />}
            <OccasionBadge occasion={b.occasion} compact />
            {b.guest.tags.slice(0, 2).map((tag) => (
              <span key={tag} className="hidden rounded bg-info-soft px-1.5 text-[11px] font-semibold text-info md:inline">
                {tag}
              </span>
            ))}
          </span>
          <span className="block truncate text-sm text-ink-muted">
            {t('rowMeta', { party: b.partySize, table: b.tableName ?? '—' })}
            {b.areaName ? ` · ${b.areaName}` : ''} · {b.reference}
          </span>
        </span>
        <StatusChip status={b.status} />
      </button>
      <div className="sm:ml-2">
        <BookingActions booking={b} compact />
      </div>
    </div>
  );
}

function TodaySkeleton() {
  return (
    <div className="flex flex-col gap-4">
      <Skeleton className="h-10 w-64" />
      <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {Array.from({ length: 4 }, (_, i) => (
          <Skeleton key={i} className="h-20" />
        ))}
      </div>
      <Skeleton className="h-64" />
    </div>
  );
}
