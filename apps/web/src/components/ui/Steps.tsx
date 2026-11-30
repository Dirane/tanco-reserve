'use client';
import { useEffect, useRef } from 'react';
import { Check } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { cn } from './cn';

export interface StepItem {
  key: string;
  label: string;
  done: boolean;
}

/**
 * Progress header for multi-step flows: "Step 2 of 4 · Business details", a bar showing how much is
 * complete, what comes next, and a clickable list of steps (done / current / to do).
 * `orientation="vertical"` suits a sidebar from lg; it always lays out horizontally on small screens.
 */
export function StepProgress({
  steps,
  current,
  onSelect,
  label,
  orientation = 'horizontal',
  className,
}: {
  steps: StepItem[];
  current: string;
  onSelect?: (key: string) => void;
  label: string;
  orientation?: 'horizontal' | 'vertical';
  className?: string;
}) {
  const t = useTranslations('common.steps');
  const idx = Math.max(0, steps.findIndex((s) => s.key === current));
  const doneCount = steps.filter((s) => s.done).length;
  const pct = Math.round((doneCount / steps.length) * 100);
  const cur = steps[idx]!;
  const upcoming = steps.slice(idx + 1).find((s) => !s.done) ?? steps.find((s, i) => i !== idx && !s.done);
  const vertical = orientation === 'vertical';
  const listRef = useRef<HTMLOListElement>(null);

  // When the list scrolls sideways (small screens), keep the current step in view.
  useEffect(() => {
    const list = listRef.current;
    const el = list?.children[idx] as HTMLElement | undefined;
    if (!list || !el || list.scrollWidth <= list.clientWidth) return;
    list.scrollTo({ left: Math.max(0, el.offsetLeft - 16), behavior: 'smooth' });
  }, [idx]);

  return (
    <nav aria-label={label} className={cn('min-w-0', className)}>
      <div className="mb-3 rounded-2xl border border-line bg-surface p-4">
        <div className="flex flex-wrap items-baseline justify-between gap-x-3 gap-y-1">
          <p className="text-sm font-semibold">
            {t('stepOf', { current: idx + 1, total: steps.length })}
            <span className="font-normal text-ink-muted"> · {cur.label}</span>
          </p>
          <p className="text-sm tabular text-ink-muted">{t('complete', { done: doneCount, total: steps.length })}</p>
        </div>
        <div
          role="progressbar"
          aria-label={t('progressLabel')}
          aria-valuemin={0}
          aria-valuemax={steps.length}
          aria-valuenow={doneCount}
          aria-valuetext={t('complete', { done: doneCount, total: steps.length })}
          className="mt-2 h-2 overflow-hidden rounded-full bg-surface-muted"
        >
          <div className="h-full rounded-full bg-success transition-[width] duration-500" style={{ width: `${pct}%` }} />
        </div>
        <p className="mt-2 text-[13px] text-ink-muted">{upcoming ? t('next', { step: upcoming.label }) : doneCount === steps.length ? t('allDone') : t('last')}</p>
      </div>
      <ol ref={listRef} className={cn('relative flex gap-2 overflow-x-auto pb-1', vertical && 'lg:flex-col lg:overflow-visible')}>
        {steps.map((s, i) => {
          const state = i === idx ? 'current' : s.done ? 'done' : 'todo';
          const body = (
            <>
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  s.done ? 'bg-success text-white' : state === 'current' ? 'bg-brand text-white' : 'border border-line-strong text-ink-muted',
                )}
              >
                {s.done ? <Check size={14} aria-hidden="true" /> : i + 1}
              </span>
              <span className="whitespace-nowrap">{s.label}</span>
              <span className="sr-only">
                {' '}
                ({t(s.done ? 'stateDone' : state === 'current' ? 'stateCurrent' : 'stateTodo')})
              </span>
            </>
          );
          const cls = cn(
            'flex min-h-12 w-full items-center gap-3 rounded-xl px-3 text-left text-sm',
            state === 'current' ? 'bg-surface font-semibold shadow-[var(--shadow-card)] ring-1 ring-brand/30' : 'text-ink-muted',
            onSelect && state !== 'current' && 'hover:bg-surface-muted hover:text-ink',
          );
          return (
            <li key={s.key} className="shrink-0">
              {onSelect ? (
                <button type="button" onClick={() => onSelect(s.key)} aria-current={state === 'current' ? 'step' : undefined} className={cls}>
                  {body}
                </button>
              ) : (
                <div aria-current={state === 'current' ? 'step' : undefined} className={cls}>
                  {body}
                </div>
              )}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
