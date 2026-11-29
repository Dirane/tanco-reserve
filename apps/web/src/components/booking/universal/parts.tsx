'use client';
import { useId, type ReactNode } from 'react';
import { DateTime } from 'luxon';
import { CalendarDays, Minus, Plus } from 'lucide-react';
import { formatLongDate } from '@/lib/format';
import { cn } from '@/components/ui';
import { usePublicT } from './lib/i18n';
import { plusDays } from './lib/dates';

export const chip =
  'min-h-11 rounded-xl border text-[15px] font-medium transition-colors focus-visible:outline-3 focus-visible:outline-offset-2 motion-reduce:transition-none';
export const chipOn = 'border-accent bg-accent text-accent-ink shadow-sm';
export const chipOff = 'border-line-strong bg-surface text-ink hover:border-accent hover:bg-accent-soft';
export const chipDisabled = 'cursor-not-allowed border-dashed border-line bg-surface-muted text-ink-subtle line-through';

export function SectionTitle({ icon: Icon, id, children, as: As = 'h2' }: { icon?: typeof CalendarDays; id?: string; children: ReactNode; as?: 'h2' | 'h3' | 'legend' }) {
  return (
    <As id={id} className="mb-3 flex items-center gap-2 text-base font-semibold">
      {Icon && <Icon size={18} aria-hidden="true" className="text-accent" />}
      {children}
    </As>
  );
}

/** −/+ stepper with a visible value, 44 px targets and an accessible group label. */
export function QuantityStepper({
  label,
  value,
  min,
  max,
  onChange,
  format,
  hint,
}: {
  label: string;
  value: number;
  min: number;
  max: number;
  onChange: (n: number) => void;
  format?: (n: number) => string;
  hint?: ReactNode;
}) {
  const t = usePublicT('svc.picker');
  const id = useId();
  const text = format ? format(value) : String(value);
  return (
    <div className="flex flex-col gap-2">
      <span id={`${id}-label`} className="text-sm font-medium text-ink">
        {label}
      </span>
      <div role="group" aria-labelledby={`${id}-label`} className="flex w-fit items-center gap-1 rounded-xl border border-line-strong bg-surface p-1">
        <button
          type="button"
          onClick={() => onChange(value - 1)}
          disabled={value <= min}
          aria-label={t('decrease', { label })}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-surface-muted focus-visible:outline-3 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Minus size={18} aria-hidden="true" />
        </button>
        <output aria-live="polite" className="tabular min-w-24 px-2 text-center text-[15px] font-semibold">
          {text}
        </output>
        <button
          type="button"
          onClick={() => onChange(value + 1)}
          disabled={value >= max}
          aria-label={t('increase', { label })}
          className="flex h-11 w-11 items-center justify-center rounded-lg text-ink hover:bg-surface-muted focus-visible:outline-3 focus-visible:outline-offset-1 disabled:cursor-not-allowed disabled:opacity-40"
        >
          <Plus size={18} aria-hidden="true" />
        </button>
      </div>
      {hint && <p className="text-[13px] text-ink-muted">{hint}</p>}
    </div>
  );
}

/** Horizontal strip of day chips plus an "Another date" input bounded by the booking window. */
export function DateStrip({
  days,
  value,
  today,
  lastDay,
  onChange,
  legend,
}: {
  days: string[];
  value: string;
  today: string;
  lastDay: string;
  onChange: (d: string) => void;
  legend: string;
}) {
  const t = usePublicT('svc.picker');
  const id = useId();
  const dayLabel = (d: string) => (d === today ? t('today') : d === plusDays(today, 1) ? t('tomorrow') : DateTime.fromISO(d).toFormat('ccc'));
  return (
    <fieldset className="flex min-w-0 flex-col gap-3">
      <legend id={id} className="mb-3 flex items-center gap-2 text-base font-semibold">
        <CalendarDays size={18} aria-hidden="true" className="text-accent" />
        {legend}
      </legend>
      <div role="group" aria-labelledby={id} className="-mx-1 flex snap-x gap-2 overflow-x-auto px-1 pb-2">
        {days.map((d) => {
          const on = value === d;
          const dt = DateTime.fromISO(d);
          return (
            <button
              key={d}
              type="button"
              aria-pressed={on}
              aria-label={formatLongDate(d)}
              onClick={() => onChange(d)}
              className={cn(chip, 'flex w-16 shrink-0 snap-start flex-col items-center justify-center py-2 leading-tight', on ? chipOn : chipOff)}
            >
              <span className={cn('text-xs', on ? 'text-accent-ink' : 'text-ink-muted')}>{dayLabel(d)}</span>
              <span className="text-lg font-semibold">{dt.day}</span>
              <span className={cn('text-[11px] uppercase', on ? 'text-accent-ink' : 'text-ink-subtle')}>{dt.toFormat('LLL')}</span>
            </button>
          );
        })}
      </div>
      <label className="flex w-fit flex-col gap-1.5 text-sm font-medium">
        {t('otherDate')}
        <input
          type="date"
          value={value}
          min={today}
          max={lastDay}
          onChange={(e) => e.target.value && e.target.value >= today && e.target.value <= lastDay && onChange(e.target.value)}
          className="min-h-11 rounded-xl border border-line-strong bg-surface px-3 text-[15px]"
        />
      </label>
    </fieldset>
  );
}

/** Polite live region (visually hidden) for selection / quote announcements. */
export function LiveAnnouncer({ message }: { message: string }) {
  return (
    <p className="sr-only" aria-live="polite" aria-atomic="true">
      {message}
    </p>
  );
}
