'use client';
import { useId, useState } from 'react';
import { useDT } from '@/components/dashboard/universal/i18n';
import { cn } from '@/components/ui';

export interface BarDatum {
  /** YYYY-MM */
  month: string;
  value: number;
  /** Formatted value for labels and the tooltip. */
  display: string;
}

const monthLabel = (m: string, long = false) => new Date(`${m}-01T00:00:00Z`).toLocaleDateString('en-US', { month: long ? 'long' : 'short', year: long ? 'numeric' : undefined, timeZone: 'UTC' });

/**
 * One series per month as thin bars (one brand hue, so no legend: the title names it). Bars are anchored to the
 * baseline with rounded tops; each bar has a hover/focus tooltip, the largest value is labelled directly, and the
 * same numbers are available as a table.
 */
export function MonthlyBars({ title, data }: { title: string; data: BarDatum[] }) {
  const t = useDT('platform.ov');
  const id = useId();
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.value));
  const peak = data.reduce((best, d, i) => (d.value > (data[best]?.value ?? 0) ? i : best), 0);
  return (
    <figure className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]" aria-labelledby={`${id}-t`}>
      <div className="flex items-baseline justify-between gap-3">
        <figcaption id={`${id}-t`} className="font-semibold">
          {title}
        </figcaption>
        <button type="button" className="min-h-11 text-sm font-medium text-brand underline-offset-2 hover:underline" aria-expanded={table} aria-controls={`${id}-table`} onClick={() => setTable((v) => !v)}>
          {table ? t('hideTable') : t('showTable')}
        </button>
      </div>
      <div className="relative mt-4 h-44 border-b border-line-strong">
        <div className="absolute inset-x-0 top-0 border-t border-dashed border-line" />
        <div className="absolute inset-x-0 top-1/2 border-t border-dashed border-line" />
        <ol className="relative flex h-full items-end gap-1.5">
          {data.map((d, i) => (
            <li key={d.month} className="group relative flex h-full flex-1 items-end justify-center">
              <button
                type="button"
                tabIndex={table ? -1 : 0}
                aria-label={`${monthLabel(d.month, true)}: ${d.display}`}
                className="flex h-full w-full max-w-7 items-end justify-center rounded-t focus-visible:outline-3"
              >
                <span
                  className={cn('block w-full rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80', d.value === 0 && 'bg-line-strong')}
                  style={{ height: `${d.value === 0 ? 2 : Math.max(3, (d.value / max) * 100)}%` }}
                />
              </button>
              {i === peak && d.value > 0 && <span className="pointer-events-none absolute -top-5 whitespace-nowrap text-xs font-semibold text-ink">{d.display}</span>}
              <span role="tooltip" className="pointer-events-none absolute bottom-full z-10 mb-1 hidden whitespace-nowrap rounded-lg bg-ink px-2 py-1 text-xs text-white shadow group-hover:block group-focus-within:block">
                {monthLabel(d.month, true)} · {d.display}
              </span>
            </li>
          ))}
        </ol>
      </div>
      <ol className="mt-1.5 flex gap-1.5 text-[11px] text-ink-subtle" aria-hidden="true">
        {data.map((d, i) => (
          <li key={d.month} className="flex-1 text-center">
            {i % 2 === 0 || data.length <= 6 ? monthLabel(d.month) : ''}
          </li>
        ))}
      </ol>
      {table && (
        <table id={`${id}-table`} className="mt-4 w-full text-left text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="text-xs uppercase tracking-wide text-ink-subtle">
            <tr>
              <th scope="col" className="py-1.5 font-semibold">{t('month')}</th>
              <th scope="col" className="py-1.5 text-right font-semibold">{t('value')}</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {data.map((d) => (
              <tr key={d.month}>
                <th scope="row" className="py-1.5 font-normal">{monthLabel(d.month, true)}</th>
                <td className="py-1.5 text-right tabular">{d.display}</td>
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </figure>
  );
}
