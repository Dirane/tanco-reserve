'use client';
import { useEffect, useMemo, useState } from 'react';
import { useTranslations } from 'next-intl';
import { LayoutGrid } from 'lucide-react';
import { formatTime, minutesOfDay } from '@/lib/format';
import type { ReservationStatus, TimelineResponse } from '@/lib/types';
import { EmptyState, ErrorState, LinkButton, Skeleton, cn } from '@/components/ui';
import { BookingDrawer } from './BookingDrawer';
import { DatePager } from './DatePager';
import { useAdminQuery, useBookings, useRestaurant } from './hooks';
import { PageHeader } from './PageHeader';
import { useDateParam } from './useDateParam';
import { STATUS_BARS, useStatusLabel } from './universal/status';

const HOUR_PX = 112;
const LABEL_PX = 136;
const LEGEND: ReservationStatus[] = ['CONFIRMED', 'PENDING_PAYMENT', 'SEATED', 'COMPLETED', 'NO_SHOW', 'CANCELLED'];

export function TimelineView() {
  const restaurant = useRestaurant();
  if (restaurant.isPending) return <Skeleton className="h-96" />;
  if (restaurant.isError) return <ErrorState error={restaurant.error} onRetry={() => restaurant.refetch()} />;
  return <Timeline zone={restaurant.data.timeZone} />;
}

function Timeline({ zone }: { zone: string }) {
  const t = useTranslations('dashboard.timeline');
  const ts = useStatusLabel();
  const [date, setDate, today] = useDateParam(zone);
  const [openId, setOpenId] = useState<string | null>(null);
  const [showCancelled, setShowCancelled] = useState(false);
  const timeline = useAdminQuery<TimelineResponse>(['timeline', date], '/v1/admin/tables/timeline', { date }, { refetchInterval: 15_000 });
  const bookings = useBookings(date, { live: true });
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  // Only bars that start on the selected local day (defensive against off-by-zone server data).
  const onDay = (b: { start: string }) => {
    const m = minutesOfDay(b.start, zone, date);
    return m >= 0 && m < 24 * 60;
  };
  const [startH, endH] = useMemo(() => {
    let s = 11;
    let e = 24;
    for (const a of timeline.data?.areas ?? [])
      for (const tb of a.tables)
        for (const b of tb.bookings.filter((x) => {
          const m = minutesOfDay(x.start, zone, date);
          return m >= 0 && m < 24 * 60;
        })) {
          s = Math.min(s, Math.floor(minutesOfDay(b.start, zone, date) / 60));
          e = Math.max(e, Math.ceil(minutesOfDay(b.end, zone, date) / 60));
        }
    return [Math.max(0, s), Math.min(30, e)];
  }, [timeline.data, zone, date]);

  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const width = hours.length * HOUR_PX;
  const x = (iso: string) => ((minutesOfDay(iso, zone, date) - startH * 60) / 60) * HOUR_PX;
  const nowX = date === today ? x(new Date(now).toISOString()) : null;
  const open = bookings.data?.items.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="mb-4 flex flex-wrap items-center justify-between gap-3">
        <DatePager date={date} today={today} onChange={setDate} />
        <label className="flex min-h-11 items-center gap-2 text-sm">
          <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
          {t('showCancelled')}
        </label>
      </div>
      <ul className="mb-4 flex flex-wrap gap-3 text-xs" aria-label={t('legend')}>
        {LEGEND.map((s) => (
          <li key={s} className="flex items-center gap-1.5">
            <span aria-hidden="true" className={cn('h-3 w-5 rounded border', STATUS_BARS[s])} />
            {ts(s)}
          </li>
        ))}
      </ul>

      {timeline.isPending ? (
        <Skeleton className="h-96" />
      ) : timeline.isError ? (
        <ErrorState error={timeline.error} onRetry={() => timeline.refetch()} />
      ) : timeline.data.areas.every((a) => a.tables.length === 0) ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={LayoutGrid} title={t('emptyTitle')} description={t('emptyBody')} action={<LinkButton href="/dashboard/settings/tables" variant="secondary">{t('addTables')}</LinkButton>} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          <div style={{ width: width + LABEL_PX }} className="relative">
            {/* Hour header */}
            <div className="sticky top-0 z-10 flex border-b border-line bg-surface">
              <div style={{ width: LABEL_PX }} className="sticky left-0 z-20 shrink-0 border-r border-line bg-surface px-3 py-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">
                {t('table')}
              </div>
              {hours.map((h) => (
                <div key={h} style={{ width: HOUR_PX }} className="tabular shrink-0 border-r border-line/60 px-2 py-2 text-xs font-medium text-ink-muted">
                  {((h % 24) % 12 || 12) + (h % 24 < 12 ? ' AM' : ' PM')}
                </div>
              ))}
            </div>
            {timeline.data.areas.map((area) => (
              <div key={area.id} role="group" aria-label={area.name}>
                <div className="sticky left-0 border-b border-line bg-surface-muted px-3 py-1.5 text-xs font-semibold uppercase tracking-wider text-ink-muted" style={{ width: LABEL_PX + width }}>
                  {area.name}
                </div>
                {area.tables.map((tb) => (
                  <div key={tb.id} className="flex border-b border-line last:border-b-0">
                    <div style={{ width: LABEL_PX }} className="sticky left-0 z-[5] flex shrink-0 flex-col justify-center border-r border-line bg-surface px-3 py-2">
                      <span className="text-sm font-semibold">{tb.name}</span>
                      <span className="text-xs text-ink-subtle">{t('seats', { min: tb.minSeats, max: tb.maxSeats })}</span>
                    </div>
                    <div className="relative h-14 shrink-0" style={{ width }}>
                      {hours.map((h, i) => (
                        <span key={h} aria-hidden="true" className="absolute inset-y-0 border-r border-line/50" style={{ left: (i + 1) * HOUR_PX - 1 }} />
                      ))}
                      {tb.bookings
                        .filter((b) => onDay(b) && (showCancelled || (b.status !== 'CANCELLED' && b.status !== 'EXPIRED')))
                        .map((b) => {
                          const left = Math.max(0, x(b.start));
                          const w = Math.max(28, x(b.end) - left - 2);
                          return (
                            <button
                              key={b.id}
                              type="button"
                              onClick={() => setOpenId(b.id)}
                              style={{ left: left + 1, width: w }}
                              className={cn(
                                'absolute inset-y-1.5 overflow-hidden rounded-lg border px-2 text-left text-xs font-semibold shadow-sm transition-[filter] hover:brightness-95',
                                STATUS_BARS[b.status],
                              )}
                              aria-label={t('barLabel', { name: b.guestName ?? ts(b.status), party: b.partySize, time: formatTime(b.start, zone), status: ts(b.status), table: tb.name })}
                            >
                              <span className="block truncate">{b.guestName ?? ts(b.status)}</span>
                              <span className="block truncate font-normal opacity-80">
                                {formatTime(b.start, zone)} · {b.partySize}p
                              </span>
                            </button>
                          );
                        })}
                    </div>
                  </div>
                ))}
              </div>
            ))}
            {nowX !== null && nowX >= 0 && nowX <= width && (
              <div aria-hidden="true" className="pointer-events-none absolute bottom-0 top-0 z-[6] w-0.5 bg-danger" style={{ left: LABEL_PX + nowX }}>
                <span className="absolute -left-1 top-8 h-2.5 w-2.5 rounded-full bg-danger" />
              </div>
            )}
          </div>
        </div>
      )}
      <BookingDrawer booking={open} timeZone={zone} onClose={() => setOpenId(null)} />
    </>
  );
}
