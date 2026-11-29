'use client';
import { useEffect, useMemo, useState } from 'react';
import { Boxes, BedDouble } from 'lucide-react';
import { RESOURCE_TYPES } from '@tanco/shared';
import { formatTime, minutesOfDay } from '@/lib/format';
import type { Resource, UniversalBooking } from '@/lib/types-admin';
import { EmptyState, ErrorState, LinkButton, Select, Skeleton, cn } from '@/components/ui';
import { BookingDrawer } from '../BookingDrawer';
import { DatePager } from '../DatePager';
import { useBookings } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useDateParam } from '../useDateParam';
import { useResources, useTenant } from './hooks';
import { useDT } from './i18n';
import { quantityOf } from './ServiceBookingDetails';
import { INACTIVE_STATUSES, STATUS_BARS, useStatusLabel } from './status';

const HOUR_PX = 64;
const TIME_COL = 64;
const COL_MIN = 168;
export const UNASSIGNED = '__unassigned__';

/** Column ids a booking appears in (one per assigned resource, else the unassigned column). */
export function columnsOf(b: Pick<UniversalBooking, 'resources'>): string[] {
  const ids = (b.resources ?? []).map((r) => r.id ?? r.resourceId).filter((x): x is string => !!x);
  return ids.length ? ids : [UNASSIGNED];
}

/** Visible hour range: 8–20 by default, widened to fit bookings. */
export function hourRange(mins: { start: number; end: number }[]): [number, number] {
  let s = 8;
  let e = 20;
  for (const m of mins) {
    s = Math.min(s, Math.floor(m.start / 60));
    e = Math.max(e, Math.ceil(m.end / 60));
  }
  return [Math.max(0, s), Math.min(24, e)];
}

export function CalendarView() {
  const tenant = useTenant();
  if (tenant.isPending) return <Skeleton className="h-96" />;
  if (tenant.isError) return <ErrorState error={tenant.error} onRetry={() => tenant.refetch()} />;
  return <Calendar zone={tenant.data!.timeZone} />;
}

function Calendar({ zone }: { zone: string }) {
  const t = useDT('dashboard.calendar');
  const tr = useDT('dashboard.resourceTypes');
  const ts = useStatusLabel();
  const [date, setDate, today] = useDateParam(zone);
  const [type, setType] = useState<string>('ALL');
  const [showCancelled, setShowCancelled] = useState(false);
  const [openId, setOpenId] = useState<string | null>(null);
  const bookings = useBookings(date, { live: true });
  const resources = useResources();
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const id = setInterval(() => setNow(Date.now()), 60_000);
    return () => clearInterval(id);
  }, []);

  const items = useMemo(() => ((bookings.data?.items ?? []) as UniversalBooking[]).filter((b) => showCancelled || !INACTIVE_STATUSES.includes(b.status)), [bookings.data, showCancelled]);
  const stays = items.filter((b) => b.model === 'NIGHTLY_STAY');
  const timed = items.filter((b) => b.model !== 'NIGHTLY_STAY');
  const types = [...new Set(resources.items.filter((r) => r.active).map((r) => r.type))];
  const columns: (Pick<Resource, 'id' | 'name' | 'type'> & { color?: string | null })[] = resources.items
    .filter((r) => r.active && (type === 'ALL' || r.type === type))
    .sort((a, b) => RESOURCE_TYPES.indexOf(a.type) - RESOURCE_TYPES.indexOf(b.type) || a.sortOrder - b.sortOrder || a.name.localeCompare(b.name));
  if (timed.some((b) => columnsOf(b)[0] === UNASSIGNED) && type === 'ALL') columns.push({ id: UNASSIGNED, name: t('unassigned'), type: 'OTHER' });

  const mins = timed.map((b) => ({ start: minutesOfDay(b.start, zone, date), end: minutesOfDay(b.end, zone, date) })).filter((m) => m.start >= 0 && m.start < 1440);
  const [startH, endH] = hourRange(mins);
  const hours = Array.from({ length: endH - startH }, (_, i) => startH + i);
  const height = hours.length * HOUR_PX;
  const y = (iso: string) => ((minutesOfDay(iso, zone, date) - startH * 60) / 60) * HOUR_PX;
  const nowY = date === today ? y(new Date(now).toISOString()) : null;
  const open = items.find((b) => b.id === openId) ?? null;

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div className="mb-4 flex flex-wrap items-end justify-between gap-3">
        <DatePager date={date} today={today} onChange={setDate} />
        <div className="flex flex-wrap items-end gap-3">
          {types.length > 1 && (
            <Select label={t('typeFilter')} value={type} onChange={(e) => setType(e.target.value)} wrapperClassName="w-48">
              <option value="ALL">{t('allTypes')}</option>
              {types.map((ty) => (
                <option key={ty} value={ty}>
                  {tr(ty)}
                </option>
              ))}
            </Select>
          )}
          <label className="flex min-h-11 items-center gap-2 text-sm">
            <input type="checkbox" checked={showCancelled} onChange={(e) => setShowCancelled(e.target.checked)} className="h-5 w-5 accent-[var(--brand)]" />
            {t('showCancelled')}
          </label>
        </div>
      </div>

      {stays.length > 0 && (
        <section aria-labelledby="cal-stays" className="mb-4 rounded-2xl border border-line bg-surface p-4">
          <h2 id="cal-stays" className="mb-2 flex items-center gap-2 text-sm font-semibold">
            <BedDouble size={16} aria-hidden="true" />
            {t('stays', { count: stays.length })}
          </h2>
          <ul className="flex flex-wrap gap-2">
            {stays.map((b) => (
              <li key={b.id}>
                <button type="button" onClick={() => setOpenId(b.id)} className={cn('min-h-11 rounded-lg border px-3 text-left text-sm font-semibold', STATUS_BARS[b.status])}>
                  {b.guest.name} · {(b.resources ?? []).map((r) => r.name).join(', ') || b.serviceName} · {ts(b.status)}
                </button>
              </li>
            ))}
          </ul>
        </section>
      )}

      {bookings.isPending || resources.isPending ? (
        <Skeleton className="h-96" />
      ) : bookings.isError ? (
        <ErrorState error={bookings.error} onRetry={() => bookings.refetch()} />
      ) : columns.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
          <EmptyState icon={Boxes} title={t('emptyTitle')} description={t('emptyBody')} action={<LinkButton href="/dashboard/resources" variant="secondary">{t('addResources')}</LinkButton>} />
        </div>
      ) : (
        <div className="overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          <div className="relative" style={{ minWidth: TIME_COL + columns.length * COL_MIN }}>
            <div className="sticky top-0 z-10 flex border-b border-line bg-surface">
              <div style={{ width: TIME_COL }} className="sticky left-0 z-20 shrink-0 border-r border-line bg-surface" />
              {columns.map((c) => (
                <div key={c.id} className="flex min-w-0 flex-1 flex-col border-r border-line/60 px-3 py-2" style={{ minWidth: COL_MIN }}>
                  <span className="flex items-center gap-1.5 truncate text-sm font-semibold">
                    {c.color && <span aria-hidden="true" className="h-2.5 w-2.5 shrink-0 rounded-full" style={{ background: c.color }} />}
                    {c.name}
                  </span>
                  <span className="text-xs text-ink-subtle">{c.id === UNASSIGNED ? t('unassignedHint') : tr(c.type)}</span>
                </div>
              ))}
            </div>
            <div className="relative flex" style={{ height }}>
              <div style={{ width: TIME_COL }} className="sticky left-0 z-[5] shrink-0 border-r border-line bg-surface" aria-hidden="true">
                {hours.map((h, i) => (
                  <span key={h} className="tabular absolute right-2 text-[11px] text-ink-subtle" style={{ top: i * HOUR_PX + 2 }}>
                    {(h % 12 || 12) + (h < 12 ? ' AM' : ' PM')}
                  </span>
                ))}
              </div>
              {columns.map((c) => (
                <div key={c.id} role="group" aria-label={c.name} className="relative min-w-0 flex-1 border-r border-line/60" style={{ minWidth: COL_MIN }}>
                  {hours.map((h, i) => (
                    <span key={h} aria-hidden="true" className="absolute inset-x-0 border-t border-line/50" style={{ top: i * HOUR_PX }} />
                  ))}
                  {timed
                    .filter((b) => columnsOf(b).includes(c.id))
                    .map((b) => {
                      const top = Math.max(0, y(b.start));
                      const h = Math.max(28, y(b.end) - top - 2);
                      return (
                        <button
                          key={b.id}
                          type="button"
                          onClick={() => setOpenId(b.id)}
                          style={{ top: top + 1, height: h }}
                          className={cn('absolute inset-x-1 overflow-hidden rounded-lg border px-2 py-1 text-left text-xs font-semibold shadow-sm hover:brightness-95', STATUS_BARS[b.status])}
                          aria-label={t('barLabel', { name: b.guest.name, service: b.serviceName ?? '', time: formatTime(b.start, zone), status: ts(b.status), resource: c.name })}
                        >
                          <span className="block truncate">{b.guest.name}</span>
                          <span className="block truncate font-normal opacity-80">
                            {formatTime(b.start, zone)} · {b.serviceName}
                            {quantityOf(b) > 1 ? ` ×${quantityOf(b)}` : ''}
                          </span>
                          <span className="block truncate font-normal opacity-80">{ts(b.status)}</span>
                        </button>
                      );
                    })}
                </div>
              ))}
              {nowY !== null && nowY >= 0 && nowY <= height && (
                <div aria-hidden="true" className="pointer-events-none absolute right-0 z-[6] h-0.5 bg-danger" style={{ top: nowY, left: TIME_COL }} />
              )}
            </div>
          </div>
        </div>
      )}
      <BookingDrawer booking={open} timeZone={zone} onClose={() => setOpenId(null)} />
    </>
  );
}
