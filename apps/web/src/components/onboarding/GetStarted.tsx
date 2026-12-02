'use client';
import { useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { ArrowLeft, ArrowRight } from 'lucide-react';
import { INDUSTRIES, type Industry } from '@tanco/shared';
import { apiFetch } from '@/lib/api';
import { saveChoice } from '@/lib/onboarding';
import { Logo } from '@/components/Logo';
import { Button, ErrorState, Skeleton } from '@/components/ui';
import { PlanCard, type PlanInfo } from '@/components/billing/PlanCard';
import { PlanComparison } from '@/components/billing/PlanComparison';
import { useDT } from '@/components/dashboard/universal/i18n';
import { IndustryPicker } from './IndustryPicker';
import { OnboardingSteps } from './OnboardingSteps';

interface PublicPlans {
  currency: string;
  plans: PlanInfo[];
  terms: { months: number; discountPercent: number; active: boolean }[];
}

const isIndustry = (s: string | null): s is Industry => !!s && (INDUSTRIES as readonly string[]).includes(s);

/** Get started, step 1 of 4: business type, then its plans. Choosing a plan continues to the account step. */
export function GetStarted() {
  const t = useTranslations('onboarding');
  const ti = useDT('dashboard.industries');
  const router = useRouter();
  const [industry, setIndustry] = useState<Industry | ''>('');
  const [wanted, setWanted] = useState<string | null>(null);

  useEffect(() => {
    // From the pricing section (/get-started?plan=…) or back from the account step (?industry=…).
    const q = new URLSearchParams(window.location.search);
    const ind = q.get('industry');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the address once on arrival
    if (isIndustry(ind)) setIndustry(ind);
    setWanted(q.get('plan'));
  }, []);

  const plans = useQuery({
    queryKey: ['public-plans', industry],
    queryFn: () => apiFetch<PublicPlans>('/v1/billing/plans', { query: { industry } }),
    enabled: !!industry,
    staleTime: 60_000,
  });
  const maxSave = Math.max(0, ...(plans.data?.terms ?? []).filter((x) => x.active).map((x) => x.discountPercent));

  const choose = (p: PlanInfo) => {
    if (!industry) return;
    saveChoice({ industry, planId: p.id });
    router.push(`/signup?industry=${encodeURIComponent(industry)}&plan=${encodeURIComponent(p.id)}`);
  };

  return (
    <div className="min-h-dvh bg-canvas">
      <header className="flex items-center justify-between gap-4 px-5 py-4 sm:px-8">
        <Logo />
        <p className="text-[15px] text-ink-muted">
          <span className="hidden sm:inline">{t('haveAccount')} </span>
          <Link href="/login" className="inline-flex min-h-11 items-center font-semibold text-brand underline-offset-4 hover:underline">
            {t('signIn')}
          </Link>
        </p>
      </header>
      <main id="main" className="mx-auto max-w-6xl px-5 pb-20 pt-4 sm:px-8">
        <OnboardingSteps current="plan" className="max-w-2xl" />
        <p className="mt-8 text-[15px] font-semibold text-brand">{t('eyebrow')}</p>
        <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t('title')}</h1>
        <p className="mt-2 max-w-2xl text-lg text-ink-muted">{t('subtitle')}</p>

        <section aria-label={t('typeTitle')} className="mt-8 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] sm:p-7 [&_legend]:mb-4 [&_legend]:text-lg [&_legend]:font-semibold">
          <IndustryPicker value={industry} onChange={setIndustry} legend={t('typeTitle')} wide />
        </section>

        <section aria-labelledby="gs-plans" aria-live="polite" className="mt-10">
          {!industry ? (
            <p className="rounded-2xl border border-dashed border-line-strong p-6 text-center text-ink-muted">{t('pickTypeFirst')}</p>
          ) : (
            <>
              <h2 id="gs-plans" className="font-display text-2xl font-semibold tracking-tight">
                {t('plansTitle', { type: ti(`${industry}.name`) })}
              </h2>
              <p className="mt-1 text-ink-muted">
                {t('noFeesHint')} {maxSave > 0 && t('periodsHint', { percent: maxSave })}
              </p>
              {plans.isPending ? (
                <div className="mt-6 grid gap-6 md:grid-cols-3" aria-label={t('loadingPlans')}>
                  {[0, 1, 2].map((i) => (
                    <Skeleton key={i} className="h-96" />
                  ))}
                </div>
              ) : plans.isError ? (
                <ErrorState error={plans.error} onRetry={() => plans.refetch()} />
              ) : (
                <>
                  <ul className="mt-6 grid gap-6 md:grid-cols-3">
                    {plans.data.plans.map((p) => {
                      const preferred = wanted ? p.id === wanted : p.highlighted;
                      return (
                        <li key={p.id}>
                          <PlanCard
                            plan={p}
                            hideNoFees
                            footer={
                              <Button variant={preferred ? 'primary' : 'secondary'} size="lg" block onClick={() => choose(p)}>
                                {t('continueWith', { plan: p.name })}
                                <ArrowRight size={18} aria-hidden="true" />
                              </Button>
                            }
                          />
                        </li>
                      );
                    })}
                  </ul>
                  <p className="mt-4 text-sm text-ink-muted">{t('payLater')}</p>
                  <div className="mt-12">
                    <PlanComparison plans={plans.data.plans} />
                  </div>
                </>
              )}
            </>
          )}
        </section>
        <p className="mt-12">
          <Link href="/" className="inline-flex min-h-11 items-center gap-2 text-[15px] font-medium text-ink-muted hover:text-ink">
            <ArrowLeft size={16} aria-hidden="true" />
            {t('backHome')}
          </Link>
        </p>
      </main>
    </div>
  );
}
