'use client';
import { useEffect, useId, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { DateTime } from 'luxon';
import { ChevronLeft, ChevronRight } from 'lucide-react';
import { formatMoney } from '@/lib/format';
import type { StayCalendarDay } from '@/lib/types-public';
import { cn } from '@/components/ui';
import { addMonths, clampDate, isNightInRange, monthGrid, monthOf, moveDate, type StayRange } from './lib/dates';
import { usePublicT } from './lib/i18n';
import { priceBand } from './lib/stay';

const BAND = ['', 'bg-accent-soft/50', 'bg-accent-soft'] as const;

/**
 * Keyboard-navigable month grid (WAI-ARIA date picker dialog pattern, inline):
 * arrows move by day/week, Home/End to week start/end, PageUp/PageDown by month, Enter/Space picks.
 */
export function DateRangeCalendar({
  month,
  onMonthChange,
  minDate,
  maxDate,
  range,
  days,
  currency,
  onPick,
  pickingDeparture,
  departureMax,
  loading,
}: {
  month: string;
  onMonthChange: (m: string) => void;
  minDate: string;
  maxDate: string;
  range: StayRange;
  days: Map<string, StayCalendarDay>;
  currency: string;
  onPick: (date: string) => void;
  pickingDeparture: boolean;
  departureMax: string | null;
  loading?: boolean;
}) {
  const t = usePublicT('svc.stay.calendar');
  const headingId = useId();
  const gridRef = useRef<HTMLTableElement>(null);
  const [focusDate, setFocusDate] = useState(() => clampDate(range.checkIn ?? minDate, minDate, maxDate));
  const shouldFocus = useRef(false);
  const weeks = useMemo(() => monthGrid(month), [month]);
  const monthLabel = DateTime.fromISO(`${month}-01`).toFormat('LLLL yyyy');
  const canPrev = month > monthOf(minDate);
  const canNext = month < monthOf(maxDate);

  // Keep the roving focus target inside the visible month.
  const visibleFocus = monthOf(focusDate) === month ? focusDate : clampDate(`${month}-01`, minDate, maxDate);

  const prices = useMemo(() => [...days.values()].filter((d) => d.date.startsWith(month)).map((d) => d.price_minor), [days, month]);
  const minP = prices.length ? Math.min(...prices) : 0;
  const maxP = prices.length ? Math.max(...prices) : 0;

  useEffect(() => {
    if (!shouldFocus.current) return;
    shouldFocus.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`button[data-date="${visibleFocus}"]`)?.focus();
  }, [visibleFocus, month]);

  const onKeyDown = (e: KeyboardEvent<HTMLTableElement>) => {
    const next = moveDate(visibleFocus, e.key);
    if (!next) return;
    e.preventDefault();
    const clamped = clampDate(next, minDate, maxDate);
    shouldFocus.current = true;
    setFocusDate(clamped);
    if (monthOf(clamped) !== month) onMonthChange(monthOf(clamped));
  };

  const weekdayNames = useMemo(
    () => Array.from({ length: 7 }, (_, i) => DateTime.fromISO('2024-01-01').plus({ days: i })), // a Monday
    [],
  );

  return (
    <div className="flex flex-col gap-3">
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={() => onMonthChange(addMonths(month, -1))}
          disabled={!canPrev}
          aria-label={t('prevMonth')}
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface hover:bg-surface-muted focus-visible:outline-3 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronLeft size={18} aria-hidden="true" />
        </button>
        <h3 id={headingId} aria-live="polite" className="font-semibold">
          {monthLabel}
        </h3>
        <button
          type="button"
          onClick={() => onMonthChange(addMonths(month, 1))}
          disabled={!canNext}
          aria-label={t('nextMonth')}
          className="flex h-11 w-11 items-center justify-center rounded-xl border border-line-strong bg-surface hover:bg-surface-muted focus-visible:outline-3 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <ChevronRight size={18} aria-hidden="true" />
        </button>
      </div>
      <p id={`${headingId}-help`} className="text-[13px] text-ink-muted">
        {pickingDeparture ? t('helpDeparture') : t('helpArrival')} {t('keyboardHelp')}
      </p>
      <table
        ref={gridRef}
        role="grid"
        aria-labelledby={headingId}
        aria-describedby={`${headingId}-help`}
        aria-busy={loading || undefined}
        onKeyDown={onKeyDown}
        className="w-full table-fixed border-separate border-spacing-1"
      >
        <thead>
          <tr>
            {weekdayNames.map((d) => (
              <th key={d.weekday} scope="col" abbr={d.toFormat('cccc')} className="pb-1 text-center text-xs font-semibold text-ink-subtle">
                {d.toFormat('ccc')}
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {weeks.map((week, wi) => (
            <tr key={wi}>
              {week.map((date, di) => {
                if (!date) return <td key={di} />;
                const info = days.get(date);
                const outside = date < minDate || date > maxDate;
                const isArrival = range.checkIn === date;
                const isDeparture = range.checkOut === date;
                const inRange = isNightInRange(date, range) && !isArrival;
                const soldOut = !!info && info.rooms_left <= 0;
                const asDeparture = pickingDeparture && !!range.checkIn && date > range.checkIn && (!departureMax || date <= departureMax);
                const arrivalOk = !!info?.arrival_allowed;
                const selectable = !outside && (asDeparture || arrivalOk);
                const dt = DateTime.fromISO(date);
                const status = outside
                  ? t('unavailable')
                  : soldOut
                    ? t('soldOut')
                    : info
                      ? [formatMoney(info.price_minor, currency), info.rooms_left <= 3 ? t('roomsLeft', { count: info.rooms_left }) : null, !arrivalOk && !asDeparture ? t('noArrival') : null]
                          .filter(Boolean)
                          .join(', ')
                      : '';
                const role = isArrival ? t('arrival') : isDeparture ? t('departure') : inRange ? t('inStay') : '';
                return (
                  <td key={date} role="gridcell" aria-selected={isArrival || isDeparture || inRange} className="p-0">
                    <button
                      type="button"
                      data-date={date}
                      tabIndex={date === visibleFocus ? 0 : -1}
                      aria-disabled={!selectable || undefined}
                      aria-label={[dt.toFormat('cccc, LLLL d'), role, status].filter(Boolean).join(', ')}
                      onClick={() => {
                        setFocusDate(date);
                        if (!outside) onPick(date);
                      }}
                      className={cn(
                        'flex min-h-12 w-full flex-col items-center justify-center rounded-lg border text-sm leading-tight transition-colors focus-visible:outline-3 focus-visible:outline-offset-1 motion-reduce:transition-none',
                        isArrival || isDeparture
                          ? 'border-accent bg-accent font-semibold text-accent-ink'
                          : inRange
                            ? 'border-accent/30 bg-accent-soft text-ink'
                            : !selectable
                              ? 'cursor-not-allowed border-transparent text-ink-subtle'
                              : cn('border-line hover:border-accent', BAND[info ? priceBand(info.price_minor, minP, maxP) : 0]),
                      )}
                    >
                      <span className={cn('tabular', !selectable && !isArrival && !isDeparture && !inRange && 'line-through decoration-ink-subtle/60')}>{dt.day}</span>
                      {info && !outside && (
                        <span aria-hidden="true" className={cn('tabular text-[10px]', isArrival || isDeparture ? 'text-accent-ink' : soldOut ? 'text-danger' : 'text-ink-muted')}>
                          {soldOut ? t('soldOutShort') : formatMoney(info.price_minor, currency).replace(/\.00$/, '')}
                        </span>
                      )}
                    </button>
                  </td>
                );
              })}
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-wrap gap-x-4 gap-y-1 text-[12px] text-ink-muted" aria-label={t('legend')}>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-3 rounded border border-accent bg-accent" />
          {t('legendSelected')}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="h-3 w-3 rounded bg-accent-soft" />
          {t('legendHigher')}
        </li>
        <li className="flex items-center gap-1.5">
          <span aria-hidden="true" className="text-[11px] line-through">12</span>
          {t('legendUnavailable')}
        </li>
      </ul>
    </div>
  );
}
