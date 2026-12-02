'use client';
import { useEffect, useId, useState, type FormEvent } from 'react';
import { checkPassword, INDUSTRIES, signupSchema, type Industry } from '@tanco/shared';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { apiFetch, isApiError } from '@/lib/api';
import type { LoginResponse } from '@/lib/types';
import { Check, Info } from 'lucide-react';
import { useTranslations } from 'next-intl';
import { Alert, Button, Input, PasswordInput, PasswordStrength, Select, cn } from '@/components/ui';
import { AuthLayout } from '@/components/marketing/AuthLayout';
import { SubmitReadiness } from '@/components/booking/SubmitReadiness';
import { useDT } from './i18n';
import { CURRENCIES, currencyForZone, timeZones } from './industries';
import { adoptSession } from './session-adopt';
import { IndustryPicker } from '@/components/onboarding/IndustryPicker';
import { OnboardingSteps } from '@/components/onboarding/OnboardingSteps';
import { loadChoice, saveChoice } from '@/lib/onboarding';
import { planPrice, type PlanInfo } from '@/components/billing/PlanCard';

const isIndustry = (s: string | null | undefined): s is Industry => !!s && (INDUSTRIES as readonly string[]).includes(s);

type Values = { businessName: string; industry: Industry | ''; timeZone: string; currency: string; ownerName: string; email: string; password: string };

export function SignupForm() {
  const t = useDT('signup');
  const ti = useDT('dashboard.industries');
  const ts = useTranslations('site');
  const tl = useTranslations('login');
  const [v, setV] = useState<Values>({ businessName: '', industry: '', timeZone: 'UTC', currency: 'USD', ownerName: '', email: '', password: '' });
  const [zones, setZones] = useState<string[]>(['UTC']);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  // The plan chosen in step 1 (Get started); without one the business type is asked here and the plan at payment.
  const [planId, setPlanId] = useState<string | null>(null);
  const plans = useQuery({
    queryKey: ['public-plans', v.industry],
    queryFn: () => apiFetch<{ plans: PlanInfo[] }>('/v1/billing/plans', { query: { industry: v.industry } }),
    enabled: !!planId && !!v.industry,
    staleTime: 60_000,
  });
  const plan = plans.data?.plans.find((p) => p.id === planId) ?? null;

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const saved = loadChoice();
    const ind = q.get('industry') ?? saved.industry;
    const pid = q.get('plan') ?? saved.planId;
    if (isIndustry(ind) && pid) {
      // eslint-disable-next-line react-hooks/set-state-in-effect -- read the step-1 choice once on arrival
      setV((s) => ({ ...s, industry: ind }));
      setPlanId(pid.slice(0, 64));
      saveChoice({ industry: ind, planId: pid });
    }
  }, []);

  useEffect(() => {
    // Browser-only defaults (time zone list and the visitor's zone) — not available during SSR.
    const zone = Intl.DateTimeFormat().resolvedOptions().timeZone || 'UTC';
    // eslint-disable-next-line react-hooks/set-state-in-effect -- one-time client defaults
    setZones(timeZones());
    setV((s) => ({ ...s, timeZone: zone, currency: currencyForZone(zone) }));
  }, []);

  const set = <K extends keyof Values>(k: K, val: Values[K]) => {
    setV((s) => ({ ...s, [k]: val }));
    if (errors[k]) setErrors((e) => ({ ...e, [k]: '' }));
  };

  const submit = async (e: FormEvent) => {
    e.preventDefault();
    const parsed = signupSchema.safeParse({ ...v, businessName: v.businessName.trim(), ownerName: v.ownerName.trim(), email: v.email.trim().toLowerCase() });
    if (!parsed.success) {
      const errs: Record<string, string> = {};
      for (const i of parsed.error.issues) {
        const k = String(i.path[0]);
        errs[k] ??= t.has(`errors.${k}`) ? t(`errors.${k}`) : i.message;
      }
      setErrors(errs);
      setFormError(t('errors.fix'));
      return;
    }
    setErrors({});
    setFormError(null);
    setBusy(true);
    try {
      const res = await apiFetch<LoginResponse>('/v1/auth/signup', { method: 'POST', body: parsed.data });
      // Full navigation (not router.push) so the AuthProvider re-hydrates from the adopted session.
      const target = adoptSession(res) ? '/dashboard/setup' : '/login?next=%2Fdashboard%2Fsetup';
      window.location.replace(new URL(target, window.location.origin).href);
    } catch (err) {
      if (isApiError(err, 'VALIDATION_ERROR')) {
        setErrors(err.fieldErrors());
        setFormError(t('errors.fix'));
      } else if (isApiError(err, 'POLICY_VIOLATION')) setFormError(err.message || t('errors.refused'));
      else if (isApiError(err, 'RATE_LIMITED')) setFormError(t('errors.rateLimited'));
      else setFormError(err instanceof Error ? err.message : t('errors.generic'));
      setBusy(false);
    }
  };

  const readinessId = useId();
  const missing = [
    v.businessName.trim().length < 2 && t('needBusiness'),
    !v.industry && t('needIndustry'),
    !v.ownerName.trim() && t('needName'),
    !v.email.trim() && t('needEmail'),
    !checkPassword(v.password, [v.email, v.ownerName, v.businessName]).ok && t('needPassword'),
  ].filter((x): x is string => !!x);

  const aside = (
    <>
      <p className="font-display text-4xl font-semibold leading-tight xl:text-5xl">{t('asideTitle')}</p>
      <p className="mt-4 max-w-md text-lg text-white/80">{t('asideBody')}</p>
      <ol className="mt-10 flex flex-col gap-5">
        {[t('step1'), t('step2'), t('step3'), t('step4')].map((x, i) => (
          <li key={x} className="flex items-center gap-4">
            <span className={cn('tabular flex h-10 w-10 shrink-0 items-center justify-center rounded-full font-semibold', i === 1 ? 'bg-white text-ink' : i === 0 && planId ? 'bg-success text-white' : 'bg-white/15 text-white')}>{i + 1}</span>
            <span className="text-[17px] font-medium">{x}</span>
          </li>
        ))}
      </ol>
      <ul className="mt-12 flex flex-col gap-3 border-t border-white/15 pt-8 text-[15px] text-white/85">
        {[t('asidePoint1'), t('asidePoint2'), t('asidePoint3')].map((x) => (
          <li key={x} className="flex items-start gap-3">
            <Check size={18} className="mt-0.5 shrink-0" />
            {x}
          </li>
        ))}
      </ul>
    </>
  );

  const asideCompact = (
    <>
      <p className="font-display text-xl font-semibold leading-snug sm:text-2xl">{t('asideTitle')}</p>
      <ul className="mt-3 flex flex-col gap-1.5 text-[15px] text-white/85 sm:flex-row sm:flex-wrap sm:gap-x-5">
        {[t('asidePoint1'), t('asidePoint3')].map((x) => (
          <li key={x} className="flex items-center gap-2">
            <Check size={16} aria-hidden="true" className="shrink-0" />
            {x}
          </li>
        ))}
      </ul>
    </>
  );

  return (
    <AuthLayout wide aside={aside} asideCompact={asideCompact} backLabel={ts('backHome')} switchPrompt={t('haveAccount')} switchLabel={t('signIn')} switchHref="/login">
      <OnboardingSteps current="account" className="mb-8" />
      <p className="text-[15px] font-semibold text-brand">{t('eyebrow')}</p>
      <h1 className="mt-2 font-display text-3xl font-semibold tracking-tight sm:text-4xl">{t('title')}</h1>
      <p className="mt-2 text-lg text-ink-muted">{t('subtitle')}</p>
      <form noValidate onSubmit={submit} className="mt-8 flex flex-col gap-6">
        {formError && (
          <Alert tone="danger" live reveal>
            {formError}
          </Alert>
        )}
        <section aria-labelledby="su-business" className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] sm:p-7">
          <h2 id="su-business" className="text-lg font-semibold">
            {t('businessTitle')}
          </h2>
          <Input label={t('businessName')} value={v.businessName} maxLength={120} onChange={(e) => set('businessName', e.target.value)} error={errors.businessName || undefined} autoComplete="organization" />
          {planId && isIndustry(v.industry) ? (
            <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-brand bg-brand-soft px-4 py-3">
              <p className="min-w-0">
                <span className="block text-sm text-ink-muted">{t('planTitle')}</span>
                <span className="block font-semibold">
                  {ti(`${v.industry}.name`)} · {plan ? `${plan.name} · ${planPrice(plan.priceMinor, plan.currency)}${t('perMonth')}` : '…'}
                </span>
              </p>
              <Link href={`/get-started?industry=${encodeURIComponent(v.industry)}`} className="inline-flex min-h-11 items-center font-semibold text-brand underline-offset-4 hover:underline">
                {t('planChange')}
              </Link>
            </div>
          ) : (
            <IndustryPicker value={v.industry} onChange={(ind) => set('industry', ind)} legend={t('industry')} error={errors.industry || undefined} name="industry" />
          )}
          <div className="grid gap-4 sm:grid-cols-2">
            <Select label={t('timeZone')} value={v.timeZone} onChange={(e) => set('timeZone', e.target.value)} error={errors.timeZone || undefined} hint={t('timeZoneHint')}>
              {[...new Set([v.timeZone, ...zones])].map((z) => (
                <option key={z} value={z}>
                  {z.replace(/_/g, ' ')}
                </option>
              ))}
            </Select>
            <Select label={t('currency')} value={v.currency} onChange={(e) => set('currency', e.target.value)} error={errors.currency || undefined}>
              {CURRENCIES.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </Select>
          </div>
        </section>
        <section aria-labelledby="su-owner" className="flex flex-col gap-5 rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)] sm:p-7">
          <h2 id="su-owner" className="text-lg font-semibold">
            {t('ownerTitle')}
          </h2>
          <div className="grid gap-4 sm:grid-cols-2">
            <Input label={t('ownerName')} value={v.ownerName} maxLength={120} autoComplete="name" onChange={(e) => set('ownerName', e.target.value)} error={errors.ownerName || undefined} />
            <Input label={t('email')} type="email" inputMode="email" autoComplete="email" value={v.email} onChange={(e) => set('email', e.target.value)} error={errors.email || undefined} />
          </div>
          <PasswordInput
            label={t('password')}
            autoComplete="new-password"
            value={v.password}
            onChange={(e) => set('password', e.target.value)}
            error={errors.password || undefined}
            showLabel={tl('showPassword')}
            hideLabel={tl('hidePassword')}
            feedback={<PasswordStrength password={v.password} context={[v.email, v.ownerName, v.businessName]} />}
          />
        </section>
        <p className="flex items-start gap-3 rounded-xl bg-info-soft px-4 py-3 text-[15px] text-info">
          <Info size={18} aria-hidden="true" className="mt-0.5 shrink-0" />
          {t('draftNote')}
        </p>
        <div className="flex flex-col gap-2">
          <Button type="submit" size="lg" block loading={busy} inactive={missing.length > 0} aria-describedby={readinessId}>
            {t('submit')}
          </Button>
          <SubmitReadiness id={readinessId} missing={missing} intro={(items) => t('missingIntro', { items })} ready={t('readyHint')} />
        </div>
      </form>
    </AuthLayout>
  );
}
