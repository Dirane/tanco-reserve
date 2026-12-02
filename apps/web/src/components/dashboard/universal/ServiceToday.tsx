'use client';
import { useMemo, useState } from 'react';
import { CalendarCheck2, CalendarPlus, RefreshCw, Search, StickyNote } from 'lucide-react';
import { formatDateTime, formatTime, minutesOfDay } from '@/lib/format';
import type { UniversalBooking } from '@/lib/types-admin';
import { Button, Card, CardHeader, EmptyState, ErrorState, LinkButton, Skeleton, cn } from '@/components/ui';
import { BookingActions } from '../BookingActions';
import { BookingDrawer } from '../BookingDrawer';
import { DatePager } from '../DatePager';
import { asItems, useAdminQuery, useBookings, type ListResponse } from '../hooks';
import { PageHeader, StatCard } from '../PageHeader';
import { useDateParam } from '../useDateParam';
import { useDT } from './i18n';
import { quantityOf, serviceLine } from './ServiceBookingDetails';
import { INACTIVE_STATUSES, StatusBadge } from './status';
import { OccasionBadge } from '@/components/booking/OccasionBadge';

const FILTERS = ['ALL', 'UPCOMING', 'PENDING_APPROVAL', 'CHECKED_IN', 'COMPLETED', 'CANCELLED', 'NO_SHOW'] as const;
type Filter = (typeof FILTERS)[number];

export function matchesFilter(b: Pick<UniversalBooking, 'status'>, f: Filter): boolean {
  switch (f) {
    case 'ALL':
      return true;
    case 'UPCOMING':
      return b.status === 'CONFIRMED' || b.status === 'PENDING_PAYMENT';
    case 'CANCELLED':
      return b.status === 'CANCELLED' || b.status === 'REJECTED' || b.status === 'EXPIRED';
    case 'CHECKED_IN':
      return b.status === 'CHECKED_IN' || b.status === 'SEATED';
    default:
      return b.status === f;
  }
}

/** Part of the day for agenda grouping. */
export function dayPart(minutes: number): 'morning' | 'afternoon' | 'evening' {
  if (minutes < 12 * 60) return 'morning';
  if (minutes < 17 * 60) return 'afternoon';
  return 'evening';
}

export function ServiceToday({ zone }: { zone: string }) {
  const t = useDT('dashboard.serviceToday');
  const [date, setDate, today] = useDateParam(zone);
  const [filter, setFilter] = useState<Filter>('ALL');
  const [search, setSearch] = useState('');
  const [openId, setOpenId] = useState<string | null>(null);
  const bookings = useBookings(date, { live: true });
  const approvals = useAdminQuery<ListResponse<UniversalBooking>>(['approvals'], '/v1/admin/approvals', undefined, { refetchInterval: 30_000 });
  const pending = asItems(approvals.data);

  const items = useMemo(() => (bookings.data?.items ?? []) as UniversalBooking[], [bookings.data]);
  const q = search.trim().toLowerCase();
  const filtered = items
    .filter((b) => matchesFilter(b, filter))
    .filter((b) => !q || `${b.guest.name} ${b.reference} ${b.guest.phone ?? ''} ${serviceLine(b)}`.toLowerCase().includes(q))
    .sort((a, b) => a.start.localeCompare(b.start));
  const groups = (['morning', 'afternoon', 'evening'] as const)
    .map((part) => ({ part, items: filtered.filter((b) => dayPart(minutesOfDay(b.start, zone, date)) === part) }))
    .filter((g) => g.items.length > 0);

  const active = items.filter((b) => !INACTIVE_STATUSES.includes(b.status));
  const checkedIn = items.filter((b) => b.status === 'CHECKED_IN' || b.status === 'SEATED').length;
  const toArrive = items.filter((b) => b.status === 'CONFIRMED').length;
  const all = [...items, ...pending];
  const open = all.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader
        title={date === today ? t('title') : t('titleOther')}
        description={t('subtitle')}
        actions={
          <>
            <Button variant="ghost" onClick={() => { bookings.refetch(); approvals.refetch(); }} aria-label={t('refresh')} loading={bookings.isFetching && !bookings.isPending}>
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

      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        <StatCard label={t('statBookings')} value={active.length} />
        <StatCard label={t('statPending')} value={pending.length} tone="brand" hint={t('statPendingHint')} />
        <StatCard label={t('statToArrive')} value={toArrive} />
        <StatCard label={t('statCheckedIn')} value={checkedIn} />
      </div>

      {pending.length > 0 && (
        <Card className="mb-6 border-accent/40">
          <CardHeader title={t('approvalsTitle', { count: pending.length })} description={t('approvalsBody')} />
          <ul className="divide-y divide-line" aria-label={t('approvalsTitle', { count: pending.length })}>
            {pending.map((b) => (
              <li key={b.id} className="flex flex-col gap-3 px-5 py-3 md:flex-row md:items-center">
                <button type="button" onClick={() => setOpenId(b.id)} className="flex min-h-11 min-w-0 flex-1 flex-col text-left">
                  <span className="truncate font-semibold">{b.guest.name}</span>
                  <span className="truncate text-sm text-ink-muted">
                    {formatDateTime(b.start, zone)} · {serviceLine(b) || b.reference}
                  </span>
                </button>
                <BookingActions booking={b} compact />
              </li>
            ))}
          </ul>
        </Card>
      )}

      <div className="mb-4 flex flex-wrap items-center gap-3">
        <div role="group" aria-label={t('filterLabel')} className="flex flex-wrap gap-1.5">
          {FILTERS.map((f) => (
            <button
              key={f}
              type="button"
              aria-pressed={filter === f}
              onClick={() => setFilter(f)}
              className={cn('min-h-11 rounded-full border px-3.5 text-sm font-medium', filter === f ? 'border-ink bg-ink text-white' : 'border-line-strong bg-surface text-ink-muted hover:text-ink')}
            >
              {t(`filters.${f}`)}
            </button>
          ))}
        </div>
        <label className="relative ml-auto w-full sm:w-64">
          <span className="sr-only">{t('searchLabel')}</span>
          <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
          <input type="search" value={search} onChange={(e) => setSearch(e.target.value)} placeholder={t('searchPlaceholder')} className="min-h-11 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-[15px]" />
        </label>
      </div>

      {bookings.isPending ? (
        <div className="flex flex-col gap-2">
          {Array.from({ length: 4 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : bookings.isError ? (
        <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState
            icon={CalendarCheck2}
            title={items.length === 0 ? t('emptyTitle') : t('emptyFilteredTitle')}
            description={items.length === 0 ? t('emptyBody') : t('emptyFilteredBody')}
            action={items.length === 0 ? <LinkButton href="/dashboard/new" variant="secondary">{t('newBooking')}</LinkButton> : undefined}
          />
        </div>
      ) : (
        <div className="flex flex-col gap-6">
          {groups.map((g) => (
            <section key={g.part} aria-labelledby={`part-${g.part}`}>
              <div className="mb-2 flex items-baseline justify-between">
                <h2 id={`part-${g.part}`} className="text-sm font-semibold uppercase tracking-wider text-ink-muted">
                  {t(`parts.${g.part}`)}
                </h2>
                <span className="text-sm text-ink-muted">{t('groupSummary', { count: g.items.length })}</span>
              </div>
              <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
                {g.items.map((b) => (
                  <li key={b.id} className="border-b border-line last:border-b-0">
                    <AgendaRow booking={b} zone={zone} onOpen={() => setOpenId(b.id)} />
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

export function AgendaRow({ booking: b, zone, onOpen }: { booking: UniversalBooking; zone: string; onOpen: () => void }) {
  const t = useDT('dashboard.serviceToday');
  const faded = [...INACTIVE_STATUSES, 'COMPLETED'].includes(b.status);
  return (
    <div className={cn('flex flex-col gap-3 px-4 py-3 sm:flex-row sm:items-center', faded && 'bg-canvas/60')}>
      <button type="button" onClick={onOpen} className="flex min-h-12 min-w-0 flex-1 items-center gap-4 rounded-xl text-left">
        <span className={cn('tabular w-[76px] shrink-0 whitespace-nowrap text-base font-semibold', faded ? 'text-ink-subtle' : 'text-ink')}>
          {b.model === 'NIGHTLY_STAY' ? t('arrival') : formatTime(b.start, zone)}
        </span>
        <span className="min-w-0 flex-1">
          <span className={cn('flex items-center gap-2 truncate font-semibold', faded && 'text-ink-muted')}>
            {b.guest.name}
            {b.note && <StickyNote size={14} aria-label={t('hasNote')} className="shrink-0 text-warning" />}
            <OccasionBadge occasion={b.occasion} compact />
          </span>
          <span className="block truncate text-sm text-ink-muted">
            {serviceLine(b) || '—'}
            {quantityOf(b) > 1 ? ` · ×${quantityOf(b)}` : ''} · {b.reference}
          </span>
        </span>
        <StatusBadge status={b.status} />
      </button>
      <div className="sm:ml-2">
        <BookingActions booking={b} compact />
      </div>
    </div>
  );
}
