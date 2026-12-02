'use client';
import type { ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Sparkles } from 'lucide-react';
import { cn } from '@/components/ui/cn';
import { formatMoney } from '@/lib/format';

export interface PlanInfo {
  id: string;
  name: string;
  description: string;
  priceMinor: number;
  currency: string;
  trialDays: number;
  features: readonly string[];
  /** Comparison-table feature keys (PLAN_FEATURE_GROUPS). */
  includes?: readonly string[];
  highlighted: boolean;
}

/** Whole dollars without cents ($25), cents only when there are some ($24.50). */
export function planPrice(minor: number, currency: string) {
  return minor % 100 === 0 ? formatMoney(minor, currency).replace(/\.00$/, '') : formatMoney(minor, currency);
}

/**
 * One plan, OpenTable-style: name, flat monthly price, the "no fees" promise, features, one action.
 * `current` marks the business's own plan; `footer` is the action (button or link).
 */
export function PlanCard({ plan, current, priceNote, footer, headingLevel = 3, hideNoFees }: { plan: PlanInfo; current?: boolean; priceNote?: ReactNode; footer?: ReactNode; headingLevel?: 2 | 3; hideNoFees?: boolean }) {
  const t = useTranslations('billing');
  const H = `h${headingLevel}` as 'h2' | 'h3';
  const featured = plan.highlighted || current;
  return (
    <article
      aria-labelledby={`plan-${plan.id}`}
      className={cn(
        'relative flex h-full flex-col rounded-2xl border bg-surface p-6 shadow-[var(--shadow-card)]',
        featured ? 'border-brand ring-1 ring-brand' : 'border-line',
      )}
    >
      {(current || plan.highlighted) && (
        <p className="absolute -top-3 left-6 inline-flex items-center gap-1 rounded-full bg-brand px-3 py-0.5 text-xs font-semibold text-brand-ink">
          {!current && <Sparkles size={12} aria-hidden="true" />}
          {current ? t('current') : t('popular')}
        </p>
      )}
      <H id={`plan-${plan.id}`} className="font-display text-xl font-semibold text-ink">
        {plan.name}
      </H>
      {plan.description && <p className="mt-1 text-[15px] leading-snug text-ink-muted">{plan.description}</p>}
      <p className="mt-5 flex items-baseline gap-1">
        <span className="tabular text-4xl font-semibold tracking-tight text-ink">{planPrice(plan.priceMinor, plan.currency)}</span>
        <span className="text-ink-muted">{t('perMonth')}</span>
      </p>
      {priceNote}
      {plan.trialDays > 0 && <p className="mt-1 text-sm font-medium text-success">{t('trial', { days: plan.trialDays })}</p>}
      {!hideNoFees && <p className="mt-3 rounded-lg bg-surface-muted px-3 py-2 text-sm text-ink-muted">{t('noFees')}</p>}
      <ul className="mt-5 flex flex-1 flex-col gap-2.5 text-[15px]">
        {plan.features.map((f) => (
          <li key={f} className="flex gap-2">
            <Check size={18} aria-hidden="true" className="mt-0.5 shrink-0 text-brand" />
            <span>{f}</span>
          </li>
        ))}
      </ul>
      {footer && <div className="mt-6">{footer}</div>}
    </article>
  );
}
