'use client';
import { useMemo, useState } from 'react';
import { ChevronLeft, ChevronRight, ListChecks, Search } from 'lucide-react';
import { RESERVATION_STATUSES } from '@tanco/shared';
import type { UniversalBooking } from '@/lib/types-admin';
import { Button, EmptyState, ErrorState, Select, Skeleton } from '@/components/ui';
import { BookingDrawer } from '../BookingDrawer';
import { DatePager } from '../DatePager';
import { useBookings } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useDateParam } from '../useDateParam';
import { useServices, useTenant } from './hooks';
import { useDT } from './i18n';
import { serviceLine } from './ServiceBookingDetails';
import { AgendaRow } from './ServiceToday';
import { useStatusLabel } from './status';

export const PAGE_SIZE = 20;

export function paginate<T>(items: readonly T[], page: number, size = PAGE_SIZE): { page: number; pages: number; slice: T[] } {
  const pages = Math.max(1, Math.ceil(items.length / size));
  const p = Math.min(Math.max(1, page), pages);
  return { page: p, pages, slice: items.slice((p - 1) * size, p * size) };
}

export function BookingsView() {
  const tenant = useTenant();
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  return <Bookings zone={tenant.data!.timeZone} />;
}

function Bookings({ zone }: { zone: string }) {
  const t = useDT('dashboard.bookingsList');
  const ts = useStatusLabel();
  const [date, setDate, today] = useDateParam(zone);
  const [status, setStatus] = useState('');
  const [serviceId, setServiceId] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [openId, setOpenId] = useState<string | null>(null);
  const services = useServices();
  const bookings = useBookings(date, { live: true });

  const items = useMemo(() => (bookings.data?.items ?? []) as UniversalBooking[], [bookings.data]);
  const q = search.trim().toLowerCase();
  const filtered = items
    .filter((b) => !status || b.status === status)
    .filter((b) => !serviceId || b.serviceId === serviceId)
    .filter((b) => !q || `${b.guest.name} ${b.guest.email ?? ''} ${b.guest.phone ?? ''} ${b.reference} ${serviceLine(b)}`.toLowerCase().includes(q))
    .sort((a, b) => a.start.localeCompare(b.start));
  const { page: p, pages, slice } = paginate(filtered, page);
  const reset = <T,>(fn: (v: T) => void) => (v: T) => {
    fn(v);
    setPage(1);
  };
  const open = items.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="mb-4">
        <DatePager date={date} today={today} onChange={reset(setDate)} />
      </div>
      <div className="mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-[200px_240px_minmax(0,1fr)]">
        <Select label={t('status')} value={status} onChange={(e) => reset(setStatus)(e.target.value)}>
          <option value="">{t('allStatuses')}</option>
          {RESERVATION_STATUSES.filter((s) => s !== 'SEATED').map((s) => (
            <option key={s} value={s}>
              {ts(s)}
            </option>
          ))}
        </Select>
        <Select label={t('service')} value={serviceId} onChange={(e) => reset(setServiceId)(e.target.value)}>
          <option value="">{t('allServices')}</option>
          {services.items.map((s) => (
            <option key={s.id} value={s.id}>
              {s.name}
            </option>
          ))}
        </Select>
        <div className="flex flex-col gap-1.5">
          <label htmlFor="bookings-search" className="text-sm font-medium">
            {t('search')}
          </label>
          <div className="relative">
            <Search size={16} aria-hidden="true" className="absolute left-3 top-1/2 -translate-y-1/2 text-ink-subtle" />
            <input id="bookings-search" type="search" value={search} onChange={(e) => reset(setSearch)(e.target.value)} placeholder={t('searchPlaceholder')} className="min-h-11 w-full rounded-xl border border-line-strong bg-surface pl-9 pr-3 text-[15px]" />
          </div>
        </div>
      </div>

      {bookings.isPending ? (
        <Skeleton className="h-80" />
      ) : bookings.isError ? (
        <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : filtered.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={ListChecks} title={t('emptyTitle')} description={items.length ? t('emptyFiltered') : t('emptyBody')} />
        </div>
      ) : (
        <>
          <p className="mb-2 text-sm text-ink-muted" aria-live="polite">
            {t('count', { count: filtered.length })}
          </p>
          <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
            {slice.map((b) => (
              <li key={b.id} className="border-b border-line last:border-b-0">
                <AgendaRow booking={b} zone={zone} onOpen={() => setOpenId(b.id)} />
              </li>
            ))}
          </ul>
          {pages > 1 && (
            <nav aria-label={t('pagination')} className="mt-4 flex items-center justify-center gap-3">
              <Button variant="secondary" onClick={() => setPage(p - 1)} disabled={p <= 1} aria-label={t('prev')}>
                <ChevronLeft size={16} aria-hidden="true" />
              </Button>
              <span className="text-sm" aria-current="page">
                {t('page', { page: p, pages })}
              </span>
              <Button variant="secondary" onClick={() => setPage(p + 1)} disabled={p >= pages} aria-label={t('next')}>
                <ChevronRight size={16} aria-hidden="true" />
              </Button>
            </nav>
          )}
        </>
      )}
      <BookingDrawer booking={open} timeZone={zone} onClose={() => setOpenId(null)} />
    </>
  );
}
