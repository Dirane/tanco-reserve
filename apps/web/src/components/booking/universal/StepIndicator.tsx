'use client';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui';
import { usePublicT } from './lib/i18n';

/** Sticky three-step progress indicator. Completed steps show a check (not colour alone). */
export function StepIndicator({ step, chooseLabel, sticky = true }: { step: 1 | 2 | 3; chooseLabel: string; sticky?: boolean }) {
  const t = usePublicT('svc.steps');
  const steps = [chooseLabel, t('details'), t('done')];
  return (
    <nav aria-label={t('label')} className={cn('z-20 -mx-4 border-b border-line bg-canvas/95 px-4 py-3 backdrop-blur', sticky && 'sticky top-0')}>
      <ol className="flex items-center gap-2 text-sm">
        {steps.map((s, i) => {
          const n = i + 1;
          const state = n < step ? 'done' : n === step ? 'current' : 'todo';
          return (
            <li key={s} className="flex flex-1 items-center gap-2" aria-current={state === 'current' ? 'step' : undefined}>
              <span
                className={cn(
                  'flex h-7 w-7 shrink-0 items-center justify-center rounded-full text-xs font-semibold',
                  state === 'todo' ? 'border border-line-strong text-ink-muted' : 'bg-accent text-accent-ink',
                )}
              >
                {state === 'done' ? <Check size={14} aria-hidden="true" /> : n}
              </span>
              <span className={state === 'current' ? 'whitespace-nowrap font-semibold text-ink' : 'sr-only whitespace-nowrap text-ink-muted sm:not-sr-only'}>
                {s}
                {state === 'done' && <span className="sr-only"> ({t('completed')})</span>}
              </span>
              {n < steps.length && <span aria-hidden="true" className="h-px flex-1 bg-line" />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
