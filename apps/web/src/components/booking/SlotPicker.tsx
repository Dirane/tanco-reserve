'use client';
import { useId, useMemo } from 'react';
import { DateTime } from 'luxon';
import { useTranslations } from 'next-intl';
import { CalendarDays, Clock, Phone, Users } from 'lucide-react';
import { addDays, cityFromZone, formatLongDate, todayIn } from '@/lib/format';
import type { Availability, Catalog, Slot } from '@/lib/types';
import { Alert, Button, ErrorState, Skeleton, cn } from '@/components/ui';
import { isApiError } from '@/lib/api';
import { useAvailability } from './hooks';

export interface SlotQuery {
  partySize: number;
  date: string;
  areaId: string;
}

const chip =
  'min-h-11 rounded-xl border text-[15px] font-medium transition-colors focus-visible:outline-3 focus-visible:outline-offset-2';
const chipOn = 'border-accent bg-accent text-accent-ink shadow-sm';
const chipOff = 'border-line-strong bg-surface text-ink hover:border-accent hover:bg-accent-soft';

export function SlotPicker({
  catalog,
  value,
  onChange,
  onSelect,
  selectedStart,
  busyStart,
  showArea = true,
  headingLevel = 2,
}: {
  catalog: Catalog;
  value: SlotQuery;
  onChange: (v: SlotQuery) => void;
  onSelect: (slot: Slot) => void;
  selectedStart?: string | null;
  busyStart?: string | null;
  showArea?: boolean;
  headingLevel?: 2 | 3;
}) {
  const t = useTranslations('booking.search');
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const zone = catalog.restaurant.time_zone;
  const rules = catalog.rules;
  const today = todayIn(zone);
  const lastDay = addDays(today, rules.max_days_ahead);
  const partyGroup = useId();
  const dateGroup = useId();

  const days = useMemo(() => {
    const n = Math.min(14, rules.max_days_ahead + 1);
    return Array.from({ length: n }, (_, i) => addDays(today, i));
  }, [today, rules.max_days_ahead]);

  const partyOptions = useMemo(
    () => Array.from({ length: Math.max(0, rules.max_party - rules.min_party + 1) }, (_, i) => rules.min_party + i),
    [rules.min_party, rules.max_party],
  );

  const availability = useAvailability({
    tenant: catalog.restaurant.slug,
    date: value.date,
    partySize: value.partySize,
    areaId: value.areaId || null,
    enabled: catalog.restaurant.status === 'LIVE',
  });

  const dayLabel = (d: string) => {
    if (d === today) return t('today');
    if (d === addDays(today, 1)) return t('tomorrow');
    return DateTime.fromISO(d).toFormat('ccc');
  };

  return (
    <div className="flex min-w-0 flex-col gap-7">
      {/* Party size */}
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend id={partyGroup} className="mb-3 flex items-center gap-2 text-base font-semibold">
          <Users size={18} aria-hidden="true" className="text-accent" />
          {t('partyLabel')}
        </legend>
        {partyOptions.length <= 10 ? (
          <div role="group" aria-labelledby={partyGroup} className="grid grid-cols-[repeat(auto-fill,minmax(52px,1fr))] gap-2">
            {partyOptions.map((n) => (
              <button
                key={n}
                type="button"
                aria-pressed={value.partySize === n}
                aria-label={t('guests', { count: n })}
                onClick={() => onChange({ ...value, partySize: n })}
                className={cn(chip, value.partySize === n ? chipOn : chipOff)}
              >
                {n}
              </button>
            ))}
          </div>
        ) : (
          <select
            aria-labelledby={partyGroup}
            value={value.partySize}
            onChange={(e) => onChange({ ...value, partySize: Number(e.target.value) })}
            className="min-h-11 rounded-xl border border-line-strong bg-surface px-3"
          >
            {partyOptions.map((n) => (
              <option key={n} value={n}>
                {t('guests', { count: n })}
              </option>
            ))}
          </select>
        )}
        {catalog.restaurant.phone && (
          <p className="text-sm text-ink-muted">
            {t.rich('largerParty', {
              max: rules.max_party,
              phone: () => (
                <a className="font-medium text-accent underline underline-offset-2" href={`tel:${catalog.restaurant.phone!.replace(/\s/g, '')}`}>
                  {catalog.restaurant.phone}
                </a>
              ),
            })}
          </p>
        )}
        {rules.deposit_from_party_size !== null && value.partySize >= rules.deposit_from_party_size && rules.deposit_per_guest_minor > 0 && (
          <p className="text-sm text-ink-muted">{t('depositHint', { size: rules.deposit_from_party_size })}</p>
        )}
      </fieldset>

      {/* Date */}
      <fieldset className="flex min-w-0 flex-col gap-3">
        <legend id={dateGroup} className="mb-3 flex items-center gap-2 text-base font-semibold">
          <CalendarDays size={18} aria-hidden="true" className="text-accent" />
          {t('dateLabel')}
        </legend>
        <div role="group" aria-labelledby={dateGroup} className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
          {days.map((d) => {
            const on = value.date === d;
            const dt = DateTime.fromISO(d);
            return (
              <button
                key={d}
                type="button"
                aria-pressed={on}
                aria-label={formatLongDate(d)}
                onClick={() => onChange({ ...value, date: d })}
                className={cn(chip, 'flex w-16 shrink-0 snap-start flex-col items-center justify-center py-2 leading-tight', on ? chipOn : chipOff)}
              >
                <span className={cn('text-xs', on ? 'text-accent-ink' : 'text-ink-muted')}>{dayLabel(d)}</span>
                <span className="text-lg font-semibold">{dt.day}</span>
                <span className={cn('text-xs uppercase', on ? 'text-accent-ink' : 'text-ink-subtle')}>{dt.toFormat('LLL')}</span>
              </button>
            );
          })}
        </div>
        <div className="flex flex-wrap items-end gap-3">
          <label className="flex flex-col gap-1.5 text-sm font-medium">
            {t('otherDate')}
            <input
              type="date"
              value={value.date}
              min={today}
              max={lastDay}
              onChange={(e) => e.target.value && e.target.value >= today && e.target.value <= lastDay && onChange({ ...value, date: e.target.value })}
              className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 text-[15px]"
            />
          </label>
          {showArea && catalog.areas.length > 1 && (
            <label className="flex flex-col gap-1.5 text-sm font-medium">
              {t('areaLabel')}
              <select
                value={value.areaId}
                onChange={(e) => onChange({ ...value, areaId: e.target.value })}
                className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 pr-8 text-[15px]"
              >
                <option value="">{t('anyArea')}</option>
                {catalog.areas.map((a) => (
                  <option key={a.id} value={a.id}>
                    {a.name}
                  </option>
                ))}
              </select>
            </label>
          )}
        </div>
      </fieldset>

      {/* Times */}
      <section aria-labelledby="times-heading" className="flex flex-col gap-3">
        <div className="flex flex-wrap items-baseline justify-between gap-2">
          <H id="times-heading" className="flex items-center gap-2 text-base font-semibold">
            <Clock size={18} aria-hidden="true" className="text-accent" />
            {t('timesFor', { date: formatLongDate(value.date) })}
          </H>
          <p className="text-sm text-ink-muted">{t('timesShownIn', { city: cityFromZone(zone) })}</p>
        </div>
        <Times
          catalog={catalog}
          query={availability}
          selectedStart={selectedStart}
          busyStart={busyStart}
          onSelect={onSelect}
          onNextDay={() => onChange({ ...value, date: addDays(value.date, 1) })}
          canNextDay={value.date < lastDay}
        />
      </section>
    </div>
  );
}

function Times({
  catalog,
  query,
  selectedStart,
  busyStart,
  onSelect,
  onNextDay,
  canNextDay,
}: {
  catalog: Catalog;
  query: ReturnType<typeof useAvailability>;
  selectedStart?: string | null;
  busyStart?: string | null;
  onSelect: (slot: Slot) => void;
  onNextDay: () => void;
  canNextDay: boolean;
}) {
  const t = useTranslations('booking.search');
  if (query.isPending) {
    return (
      <div className="grid grid-cols-3 gap-2 sm:grid-cols-4" aria-busy="true" aria-label={t('loadingTimes')}>
        {Array.from({ length: 8 }, (_, i) => (
          <Skeleton key={i} className="h-12" />
        ))}
      </div>
    );
  }
  if (query.isError) {
    if (isApiError(query.error, 'RESTAURANT_NOT_LIVE')) return <Alert tone="info" title={t('notLiveTitle')}>{t('notLiveBody')}</Alert>;
    return <ErrorState error={query.error} onRetry={() => query.refetch()} title={t('timesError')} />;
  }
  const data: Availability = query.data;
  if (data.reason || data.slots.length === 0) {
    return <NoTimes data={data} catalog={catalog} onNextDay={onNextDay} canNextDay={canNextDay} />;
  }

  const groups: { period: string; slots: Slot[] }[] = [];
  for (const s of data.slots) {
    const g = groups.at(-1);
    if (g && g.period === s.period) g.slots.push(s);
    else groups.push({ period: s.period || t('times'), slots: [s] });
  }

  return (
    <div className="flex flex-col gap-5">
      {groups.map((g) => (
        <div key={g.period} role="group" aria-label={g.period}>
          <p className="mb-2 text-xs font-semibold uppercase tracking-wider text-ink-subtle">{g.period}</p>
          <div className="grid grid-cols-3 gap-2 sm:grid-cols-4">
            {g.slots.map((s) => {
              const on = selectedStart === s.start;
              const busy = busyStart === s.start;
              return (
                <button
                  key={s.start}
                  type="button"
                  onClick={() => onSelect(s)}
                  disabled={!!busyStart}
                  aria-pressed={on}
                  aria-busy={busy || undefined}
                  className={cn(chip, 'tabular min-h-12 px-2 text-base font-semibold disabled:opacity-60', on || busy ? chipOn : chipOff)}
                >
                  {s.label_local}
                </button>
              );
            })}
          </div>
        </div>
      ))}
    </div>
  );
}

function NoTimes({ data, catalog, onNextDay, canNextDay }: { data: Availability; catalog: Catalog; onNextDay: () => void; canNextDay: boolean }) {
  const t = useTranslations('booking.reasons');
  const phone = data.phone ?? catalog.restaurant.phone;
  const tel = phone ? `tel:${phone.replace(/\s/g, '')}` : undefined;
  const reason = data.reason ?? 'FULL';
  const body = (() => {
    switch (reason) {
      case 'CLOSED':
        return t('CLOSED');
      case 'OUTSIDE_BOOKING_WINDOW':
        return t('OUTSIDE_BOOKING_WINDOW', { days: catalog.rules.max_days_ahead });
      case 'PARTY_TOO_LARGE':
        return t('PARTY_TOO_LARGE', { max: catalog.rules.max_party });
      case 'PARTY_TOO_SMALL':
        return t('PARTY_TOO_SMALL', { min: catalog.rules.min_party });
      case 'NO_SERVICE':
        return t('NO_SERVICE');
      case 'NO_TABLE_FITS':
        return t('NO_TABLE_FITS');
      default:
        return t('FULL');
    }
  })();
  const showNext = canNextDay && reason !== 'PARTY_TOO_LARGE' && reason !== 'PARTY_TOO_SMALL' && reason !== 'OUTSIDE_BOOKING_WINDOW';
  return (
    <div className="rounded-2xl border border-dashed border-line-strong bg-surface px-5 py-6 text-center" role="status">
      <p className="font-semibold text-ink">{t(`title_${reason}` as 'title_FULL')}</p>
      <p className="mt-1 text-sm text-ink-muted">{body}</p>
      <div className="mt-4 flex flex-wrap justify-center gap-2">
        {showNext && (
          <Button variant="secondary" onClick={onNextDay}>
            {t('tryNextDay')}
          </Button>
        )}
        {(reason === 'PARTY_TOO_LARGE' || reason === 'NO_TABLE_FITS') && tel && (
          <a href={tel} className="inline-flex min-h-11 items-center gap-2 rounded-xl bg-accent px-4 font-medium text-accent-ink">
            <Phone size={16} aria-hidden="true" />
            {t('call', { phone: phone! })}
          </a>
        )}
      </div>
    </div>
  );
}
