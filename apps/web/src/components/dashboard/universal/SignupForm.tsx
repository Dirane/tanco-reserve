'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { INDUSTRIES, signupSchema, type Industry } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import type { LoginResponse } from '@/lib/types';
import { Logo } from '@/components/Logo';
import { Alert, Button, Input, Select, cn } from '@/components/ui';
import { useDT } from './i18n';
import { CURRENCIES, INDUSTRY_ICONS, currencyForZone, timeZones } from './industries';
import { adoptSession } from './session-adopt';

type Values = { businessName: string; industry: Industry | ''; timeZone: string; currency: string; ownerName: string; email: string; password: string };

export function SignupForm() {
  const t = useDT('signup');
  const ti = useDT('dashboard.industries');
  const [v, setV] = useState<Values>({ businessName: '', industry: '', timeZone: 'UTC', currency: 'USD', ownerName: '', email: '', password: '' });
  const [zones, setZones] = useState<string[]>(['UTC']);
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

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

  return (
    <div className="min-h-dvh bg-canvas px-4 py-6 sm:px-10">
      <Logo />
      <main id="main" className="mx-auto w-full max-w-3xl py-8">
        <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
        <p className="mt-1.5 text-ink-muted">{t('subtitle')}</p>
        <form noValidate onSubmit={submit} className="mt-8 flex flex-col gap-8">
          {formError && (
            <Alert tone="danger" live>
              {formError}
            </Alert>
          )}
          <section aria-labelledby="su-business" className="flex flex-col gap-4">
            <h2 id="su-business" className="text-lg font-semibold">
              {t('businessTitle')}
            </h2>
            <Input label={t('businessName')} value={v.businessName} maxLength={120} onChange={(e) => set('businessName', e.target.value)} error={errors.businessName || undefined} autoComplete="organization" />
            <fieldset>
              <legend className="mb-2 text-sm font-medium">{t('industry')}</legend>
              {errors.industry && (
                <p role="alert" className="mb-2 text-[13px] font-medium text-danger">
                  {errors.industry}
                </p>
              )}
              <div className="grid grid-cols-2 gap-2 sm:grid-cols-3 lg:grid-cols-4">
                {INDUSTRIES.map((ind) => {
                  const Icon = INDUSTRY_ICONS[ind];
                  const on = v.industry === ind;
                  return (
                    <label
                      key={ind}
                      className={cn(
                        'flex min-h-24 cursor-pointer flex-col gap-1.5 rounded-2xl border-2 bg-surface p-3 has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
                        on ? 'border-brand bg-brand-soft/40' : 'border-line hover:border-line-strong',
                      )}
                    >
                      <input type="radio" name="industry" value={ind} checked={on} onChange={() => set('industry', ind)} className="sr-only" />
                      <Icon size={20} aria-hidden="true" className={on ? 'text-brand' : 'text-ink-muted'} />
                      <span className="text-sm font-semibold">{ti(`${ind}.name`)}</span>
                      <span className="text-xs text-ink-muted">{ti(`${ind}.examples`)}</span>
                    </label>
                  );
                })}
              </div>
            </fieldset>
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
          <section aria-labelledby="su-owner" className="flex flex-col gap-4">
            <h2 id="su-owner" className="text-lg font-semibold">
              {t('ownerTitle')}
            </h2>
            <div className="grid gap-4 sm:grid-cols-2">
              <Input label={t('ownerName')} value={v.ownerName} maxLength={120} autoComplete="name" onChange={(e) => set('ownerName', e.target.value)} error={errors.ownerName || undefined} />
              <Input label={t('email')} type="email" inputMode="email" autoComplete="email" value={v.email} onChange={(e) => set('email', e.target.value)} error={errors.email || undefined} />
            </div>
            <Input label={t('password')} type="password" autoComplete="new-password" value={v.password} onChange={(e) => set('password', e.target.value)} error={errors.password || undefined} hint={t('passwordHint')} wrapperClassName="sm:max-w-sm" />
          </section>
          <div className="flex flex-col gap-3 sm:flex-row sm:items-center">
            <Button type="submit" size="lg" loading={busy}>
              {t('submit')}
            </Button>
            <p className="text-sm text-ink-muted">
              {t('haveAccount')}{' '}
              <Link href="/login" className="font-semibold text-brand underline-offset-2 hover:underline">
                {t('signIn')}
              </Link>
            </p>
          </div>
          <p className="text-xs text-ink-subtle">{t('draftNote')}</p>
        </form>
      </main>
    </div>
  );
}
