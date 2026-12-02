'use client';
import { useState, type ReactNode } from 'react';
import { useTranslations } from 'next-intl';
import { Check, Minus } from 'lucide-react';
import { PLAN_FEATURE_GROUPS } from '@tanco/shared';
import { cn } from '@/components/ui/cn';
import { planPrice, type PlanInfo } from './PlanCard';

/**
 * Feature-by-feature comparison of the plans, ending with every fee (all "None" apart from the monthly price).
 * Wide screens show every plan side by side; phones show one plan at a time with a plan switcher.
 */
export function PlanComparison({ plans, currentPlanId, action, headingLevel = 3, hideHeading }: { plans: PlanInfo[]; currentPlanId?: string | null; action?: (p: PlanInfo) => ReactNode; headingLevel?: 2 | 3; hideHeading?: boolean }) {
  const t = useTranslations('billing.compare');
  const tb = useTranslations('billing');
  const [mobilePlan, setMobilePlan] = useState(() => currentPlanId ?? plans.find((p) => p.highlighted)?.id ?? plans[0]?.id);
  if (!plans.length) return null;
  const H = `h${headingLevel}` as 'h2' | 'h3';
  // Hide a feature row nobody offers (e.g. a business type's own plans with a shorter list).
  const groups = PLAN_FEATURE_GROUPS.map((g) => ({ ...g, features: g.features.filter((f) => plans.some((p) => p.includes?.includes(f.key))) })).filter((g) => g.features.length);
  const col = (p: PlanInfo) => cn(p.id !== mobilePlan && 'hidden md:table-cell', (p.highlighted || p.id === currentPlanId) && 'bg-brand-soft/40');
  const cell = 'px-4 py-3 text-center';

  return (
    <div>
      {!hideHeading && (
        <>
          <H className="font-display text-2xl font-semibold tracking-tight">{t('title')}</H>
          <p className="mt-1 text-ink-muted">{t('body')}</p>
        </>
      )}
      {plans.length > 1 && (
        <div role="group" aria-label={t('showPlan')} className="mt-4 flex gap-2 md:hidden">
          {plans.map((p) => (
            <button
              key={p.id}
              type="button"
              aria-pressed={p.id === mobilePlan}
              onClick={() => setMobilePlan(p.id)}
              className={cn(
                'min-h-11 flex-1 rounded-xl border text-[15px] font-semibold',
                p.id === mobilePlan ? 'border-brand bg-brand text-brand-ink' : 'border-line-strong bg-surface text-ink',
              )}
            >
              {p.name}
            </button>
          ))}
        </div>
      )}
      <div className="mt-4 overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
        <table className="w-full text-left text-[15px]">
          <caption className="sr-only">{t('title')}</caption>
          <thead className="border-b border-line">
            <tr>
              <td className="px-4 py-4" />
              {plans.map((p) => (
                <th key={p.id} scope="col" className={cn(cell, 'align-top', col(p))}>
                  <span className="block font-display text-lg font-semibold">{p.name}</span>
                  <span className="block text-sm font-normal text-ink-muted">
                    {planPrice(p.priceMinor, p.currency)}
                    {tb('perMonth')}
                  </span>
                  {action && <span className="mt-3 block">{action(p)}</span>}
                </th>
              ))}
            </tr>
          </thead>
          {groups.map((g) => (
            <tbody key={g.key} className="border-b border-line">
              <tr className="bg-surface-muted">
                <th scope="colgroup" colSpan={plans.length + 1} className="px-4 py-2.5 text-sm font-semibold uppercase tracking-wide text-ink-muted">
                  {g.label}
                </th>
              </tr>
              {g.features.map((f) => (
                <tr key={f.key} className="border-t border-line first:border-t-0">
                  <th scope="row" className="px-4 py-3 font-normal">
                    {f.label}
                  </th>
                  {plans.map((p) => {
                    const on = p.includes?.includes(f.key);
                    return (
                      <td key={p.id} className={cn(cell, col(p))}>
                        {on ? <Check size={20} aria-hidden="true" className="mx-auto text-brand" /> : <Minus size={18} aria-hidden="true" className="mx-auto text-ink-subtle" />}
                        <span className="sr-only">{on ? t('included') : t('notIncluded')}</span>
                      </td>
                    );
                  })}
                </tr>
              ))}
            </tbody>
          ))}
          <tbody>
            <tr className="bg-surface-muted">
              <th scope="colgroup" colSpan={plans.length + 1} className="px-4 py-2.5 text-sm font-semibold uppercase tracking-wide text-ink-muted">
                {t('pricing')}
              </th>
            </tr>
            <tr>
              <th scope="row" className="px-4 py-3 font-normal">{t('monthly')}</th>
              {plans.map((p) => (
                <td key={p.id} className={cn(cell, 'font-semibold tabular', col(p))}>
                  {planPrice(p.priceMinor, p.currency)}
                  {tb('perMonth')}
                </td>
              ))}
            </tr>
            {(['perGuest', 'website', 'serviceFees'] as const).map((k) => (
              <tr key={k} className="border-t border-line">
                <th scope="row" className="px-4 py-3 font-normal">{t(k)}</th>
                {plans.map((p) => (
                  <td key={p.id} className={cn(cell, 'font-semibold text-success', col(p))}>
                    {k === 'website' ? t('includedShort') : t('none')}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className="mt-2 text-sm text-ink-muted">{t('processing')}</p>
    </div>
  );
}
