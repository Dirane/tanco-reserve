'use client';
import { useEffect, useMemo, useState } from 'react';
import { DateTime } from 'luxon';
import { BedDouble, ListPlus, LogIn, LogOut, Moon } from 'lucide-react';
import { formatLongDate, hhmmLabel, todayIn } from '@/lib/format';
import { useQueryClient } from '@tanstack/react-query';
import type { PublicService, StayCalendarDay, StayCalendarResponse, UniversalCatalog } from '@/lib/types-public';
import { Alert, Button, Skeleton } from '@/components/ui';
import { DateRangeCalendar } from './DateRangeCalendar';
import { LiveAnnouncer, QuantityStepper } from './parts';
import { reasonKey, type WaitlistContext } from './ServiceSlotPicker';
import { daysBetween, monthOf, pickRangeDate, plusDays, type RangeIssue, type StayRange } from './lib/dates';
import { calendarWindow, formatStayDates } from './lib/stay';
import { clamp } from './lib/duration';
import { useStayCalendar, useStayQuote } from './lib/hooks';
import { usePublicT } from './lib/i18n';
import type { Selection } from './lib/selection';
import { useServiceLabels } from './lib/useLabels';

export { formatStayDates };

export function StayPicker({
  catalog,
  service,
  onSelection,
  onWaitlist,
  mode = 'book',
  initial,
  headingLevel = 2,
}: {
  catalog: UniversalCatalog;
  service: PublicService;
  selectedKey?: string | null;
  onSelection: (s: Selection | null) => void;
  onWaitlist?: (ctx: WaitlistContext) => void;
  mode?: 'book' | 'reschedule';
  initial?: { checkIn?: string | null; checkOut?: string | null; quantity?: number };
  headingLevel?: 2 | 3;
}) {
  const t = usePublicT('svc.stay');
  const labels = useServiceLabels();
  const zone = catalog.restaurant.time_zone;
  const today = todayIn(zone);
  const lastDay = plusDays(today, service.max_days_ahead);
  const maxQty = Math.max(1, service.max_quantity);
  const H = headingLevel === 2 ? 'h2' : 'h3';
  const [range, setRange] = useState<StayRange>({ checkIn: null, checkOut: null });
  const [issue, setIssue] = useState<RangeIssue>(null);
  const [month, setMonth] = useState(() => monthOf(initial?.checkIn && initial.checkIn >= today ? initial.checkIn : today));
  const [quantity, setQuantity] = useState(() => clamp(initial?.quantity ?? 1, 1, maxQty));

  const win = calendarWindow(month, today, plusDays(lastDay, service.max_nights));
  const cal = useStayCalendar({ tenant: catalog.restaurant.slug, serviceId: service.id, from: win.from, days: win.days, enabled: catalog.restaurant.status === 'LIVE' });
  const queryClient = useQueryClient();
  // Every calendar window fetched so far (from the query cache), so ranges spanning months can be checked.
  const known = useMemo(() => {
    const map = new Map<string, StayCalendarDay>();
    const cached = queryClient.getQueriesData<StayCalendarResponse>({ queryKey: ['stay-calendar', catalog.restaurant.slug, service.id] });
    for (const [, data] of cached) for (const d of data?.days ?? []) map.set(d.date, d);
    for (const d of cal.data?.days ?? []) map.set(d.date, d);
    return map;
  }, [queryClient, catalog.restaurant.slug, service.id, cal.data]);

  const stay = useStayQuote({ tenant: catalog.restaurant.slug, serviceId: service.id, checkIn: range.checkIn, checkOut: range.checkOut, quantity });
  const nights = range.checkIn && range.checkOut ? daysBetween(range.checkIn, range.checkOut) : 0;

  const pickingDeparture = !!range.checkIn && !range.checkOut;
  const departureMax = range.checkIn ? plusDays(range.checkIn, service.max_nights) : null;

  const pick = (date: string) => {
    const res = pickRangeDate(range, date, {
      minNights: service.min_nights,
      maxNights: service.max_nights,
      arrivalAllowed: (d) => d >= today && d <= lastDay && (known.get(d)?.arrival_allowed ?? false),
      nightAvailable: (d) => (known.get(d)?.rooms_left ?? quantity) >= quantity,
    });
    setIssue(res.issue);
    if (res.range !== range) {
      setRange(res.range);
      onSelection(null);
    }
  };

  // Publish the selection once the server confirms the range and quotes it.
  useEffect(() => {
    if (!range.checkIn || !range.checkOut || !stay.data || stay.isFetching) return;
    if (!stay.data.available) {
      onSelection(null);
      return;
    }
    const when = formatStayDates(range.checkIn, range.checkOut);
    onSelection({
      model: 'NIGHTLY_STAY',
      key: `${range.checkIn}_${range.checkOut}_${quantity}`,
      holdBody: { check_in: range.checkIn, check_out: range.checkOut, quantity },
      rescheduleBody: { check_in: range.checkIn, check_out: range.checkOut },
      quote: stay.data.quote,
      quantity,
      when,
      detail: [t('nights', { count: stay.data.nights || nights }), labels.quantity('NIGHTLY_STAY', quantity)].join(' · '),
      staff: null,
      announce: t('selectedAnnounce', { when, nights: stay.data.nights || nights }),
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- labels/t are stable per render tree
  }, [stay.data, stay.isFetching, range.checkIn, range.checkOut, quantity, onSelection]);

  const issueText =
    issue === 'minNights'
      ? t('issueMin', { count: service.min_nights })
      : issue === 'maxNights'
        ? t('issueMax', { count: service.max_nights })
        : issue === 'arrivalNotAllowed'
          ? t('issueArrival')
          : issue === 'unavailable'
            ? t('issueUnavailable')
            : '';

  const announce = range.checkIn && !range.checkOut ? t('arrivalAnnounce', { date: formatLongDate(range.checkIn) }) : '';

  return (
    <div className="flex min-w-0 flex-col gap-7">
      <section aria-labelledby={`stay-${service.id}`} className="flex flex-col gap-3">
        <H id={`stay-${service.id}`} className="flex items-center gap-2 text-base font-semibold">
          <Moon size={18} aria-hidden="true" className="text-accent" />
          {t('datesLabel')}
        </H>
        <ul className="flex flex-wrap gap-x-5 gap-y-1 text-sm text-ink-muted">
          <li className="flex items-center gap-1.5">
            <LogIn size={15} aria-hidden="true" />
            {t('checkInFrom', { time: hhmmLabel(service.check_in_time) })}
          </li>
          <li className="flex items-center gap-1.5">
            <LogOut size={15} aria-hidden="true" />
            {t('checkOutBy', { time: hhmmLabel(service.check_out_time) })}
          </li>
          <li>{service.min_nights > 1 ? t('minMax', { min: service.min_nights, max: service.max_nights }) : t('maxOnly', { max: service.max_nights })}</li>
        </ul>
        <LiveAnnouncer message={announce} />
        {cal.isPending ? (
          <Skeleton className="h-80" />
        ) : (
          <DateRangeCalendar
            month={month}
            onMonthChange={setMonth}
            minDate={today}
            maxDate={plusDays(lastDay, service.max_nights)}
            range={range}
            days={known}
            currency={service.price.currency}
            onPick={pick}
            pickingDeparture={pickingDeparture}
            departureMax={departureMax}
            loading={cal.isFetching}
          />
        )}
        {cal.isError && (
          <Alert tone="danger" title={t('calendarError')} action={<Button size="sm" variant="secondary" onClick={() => cal.refetch()}>{t('retry')}</Button>} />
        )}
        {issueText && (
          <Alert tone="warning" live>
            {issueText}
          </Alert>
        )}
      </section>

      <RangeSummary range={range} nights={nights} service={service} onClear={() => { setRange({ checkIn: null, checkOut: null }); setIssue(null); onSelection(null); }} />

      {mode === 'book' && maxQty > 1 && (
        <QuantityStepper
          label={t('roomsLabel')}
          value={quantity}
          min={1}
          max={Math.min(maxQty, stay.data?.available === false ? maxQty : Math.max(1, stay.data?.rooms_left ?? maxQty))}
          onChange={(n) => {
            setQuantity(clamp(n, 1, maxQty));
            onSelection(null);
          }}
          format={(n) => labels.quantity('NIGHTLY_STAY', n)}
          hint={stay.data?.rooms_left ? t('roomsLeftHint', { count: stay.data.rooms_left }) : t('maxRooms', { max: maxQty })}
        />
      )}

      {range.checkIn && range.checkOut && (
        <div aria-live="polite">
          {stay.isFetching ? (
            <p className="text-sm text-ink-muted">{t('checking')}</p>
          ) : stay.isError ? (
            <Alert tone="danger" title={t('quoteError')}>
              {stay.error instanceof Error ? stay.error.message : null}
            </Alert>
          ) : stay.data && !stay.data.available ? (
            <div role="status" className="rounded-2xl border border-dashed border-line-strong bg-surface px-5 py-5 text-center">
              <p className="font-semibold">{t('unavailableTitle')}</p>
              <p className="mt-1 text-sm text-ink-muted">
                <ReasonText reason={stay.data.reason} service={service} />
              </p>
              {onWaitlist && mode === 'book' && (reasonKey(stay.data.reason) === 'FULLY_BOOKED' || reasonKey(stay.data.reason) === 'FULL') && (
                <Button className="mt-3" variant="accent" onClick={() => onWaitlist({ date: range.checkIn!, quantity })}>
                  <ListPlus size={17} aria-hidden="true" />
                  {t('joinWaitlist')}
                </Button>
              )}
            </div>
          ) : stay.data ? (
            <p className="flex items-center gap-2 text-sm font-medium text-success">
              <BedDouble size={16} aria-hidden="true" />
              {t('available', { count: stay.data.rooms_left })}
            </p>
          ) : null}
        </div>
      )}
    </div>
  );
}

function ReasonText({ reason, service }: { reason: string | null; service: PublicService }) {
  const t = usePublicT('svc.reasons');
  return <>{t(reasonKey(reason), { days: service.max_days_ahead, max: service.max_quantity, min: service.min_nights, maxNights: service.max_nights, duration: '' })}</>;
}

function RangeSummary({ range, nights, service, onClear }: { range: StayRange; nights: number; service: PublicService; onClear: () => void }) {
  const t = usePublicT('svc.stay');
  return (
    <div className="grid grid-cols-2 gap-3 rounded-2xl border border-line bg-surface p-4">
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">{t('arrive')}</p>
        <p className="text-[15px] font-semibold">{range.checkIn ? DateTime.fromISO(range.checkIn).toFormat('ccc, LLL d') : t('choose')}</p>
        <p className="text-[13px] text-ink-muted">{t('fromTime', { time: hhmmLabel(service.check_in_time) })}</p>
      </div>
      <div>
        <p className="text-xs font-medium uppercase tracking-wide text-ink-subtle">{t('depart')}</p>
        <p className="text-[15px] font-semibold">{range.checkOut ? DateTime.fromISO(range.checkOut).toFormat('ccc, LLL d') : t('choose')}</p>
        <p className="text-[13px] text-ink-muted">{t('byTime', { time: hhmmLabel(service.check_out_time) })}</p>
      </div>
      <div className="col-span-2 flex items-center justify-between gap-2 border-t border-line pt-3">
        <p className="text-sm font-medium" aria-live="polite">
          {nights > 0 ? t('nights', { count: nights }) : range.checkIn ? t('pickDeparture') : t('pickArrival')}
        </p>
        {range.checkIn && (
          <Button variant="ghost" size="sm" onClick={onClear}>
            {t('clear')}
          </Button>
        )}
      </div>
    </div>
  );
}
