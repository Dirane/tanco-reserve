'use client';
import { useTranslations } from 'next-intl';
import { Check } from 'lucide-react';
import { cn } from '@/components/ui/cn';

const STEPS = ['plan', 'account', 'setup', 'payment'] as const;
export type OnboardingStep = (typeof STEPS)[number];

/** Get started progress: Plan → Account → Set up → Payment. */
export function OnboardingSteps({ current, className }: { current: OnboardingStep; className?: string }) {
  const t = useTranslations('onboarding');
  const at = STEPS.indexOf(current);
  return (
    <nav aria-label={t('stepsLabel')} className={className}>
      <p className="mb-2 text-sm font-medium text-ink-muted sm:sr-only">{t('stepOf', { n: at + 1 })}</p>
      <ol className="flex items-center gap-2">
        {STEPS.map((s, i) => {
          const done = i < at;
          const now = i === at;
          return (
            <li key={s} className="flex min-w-0 flex-1 items-center gap-2" aria-current={now ? 'step' : undefined}>
              <span
                className={cn(
                  'tabular flex h-8 w-8 shrink-0 items-center justify-center rounded-full text-sm font-semibold',
                  done ? 'bg-success text-white' : now ? 'bg-brand text-brand-ink' : 'border border-line-strong bg-surface text-ink-muted',
                )}
              >
                {done ? <Check size={16} aria-hidden="true" /> : i + 1}
              </span>
              <span className={cn('hidden truncate text-sm sm:inline', now ? 'font-semibold text-ink' : 'text-ink-muted')}>{t(`steps.${s}`)}</span>
              {done && <span className="sr-only">(done)</span>}
              {i < STEPS.length - 1 && <span aria-hidden="true" className={cn('h-px min-w-3 flex-1', done ? 'bg-success' : 'bg-line-strong')} />}
            </li>
          );
        })}
      </ol>
    </nav>
  );
}
