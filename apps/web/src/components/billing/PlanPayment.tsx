'use client';
import { useEffect, useId, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { CheckCircle2, Lock, Tag } from 'lucide-react';
import { quoteTerm, termEnd } from '@tanco/shared';
import { apiFetch, isApiError } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { loadChoice } from '@/lib/onboarding';
import { Alert, Button, Card, CardBody, ErrorState, Input, Skeleton, cn } from '@/components/ui';
import { useAdminQuery } from '@/components/dashboard/hooks';
import { planPrice } from './PlanCard';
import type { BillingOverview, Checkout, Plan, Quote } from './types';

type Promo = NonNullable<Quote['promotion']>;

/**
 * Pay for a plan and billing period (onboarding step 4 and Plan & billing). The prices shown here use the same
 * shared formula as the server, which works out the real amount when the checkout starts; the payment itself
 * happens on the payment provider's hosted page.
 */
export function PlanPayment({ returnTo, zone, onContinue }: { returnTo: 'setup' | 'billing'; zone: string; onContinue?: () => void }) {
  const t = useTranslations('billing.payment');
  const tb = useTranslations('billing');
  const q = useAdminQuery<BillingOverview>(['billing'], '/v1/admin/billing');
  const [planId, setPlanId] = useState<string | null>(null);
  const [months, setMonths] = useState<number | null>(null);
  const [code, setCode] = useState('');
  const [promo, setPromo] = useState<Promo | null>(null);
  const [codeError, setCodeError] = useState<string | null>(null);
  const [checking, setChecking] = useState(false);
  const [paying, setPaying] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const planGroup = useId();
  const termGroup = useId();

  // Preselect the plan from step 1 (or the highlighted one) and the longest period once the data is in.
  useEffect(() => {
    if (!q.data || planId) return;
    const wanted = new URLSearchParams(window.location.search).get('plan') ?? loadChoice().planId;
    const plans = q.data.plans;
    // eslint-disable-next-line react-hooks/set-state-in-effect -- initial selection from loaded data
    setPlanId((plans.find((p) => p.id === wanted) ?? plans.find((p) => p.highlighted) ?? plans[0])?.id ?? null);
    const terms = q.data.terms.filter((x) => x.active);
    setMonths(terms.find((x) => x.months === 1)?.months ?? terms[0]?.months ?? null);
  }, [q.data, planId]);

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const running = o.subscription && o.subscription.status !== 'CANCELED' ? o.subscription : null;
  if (running && returnTo === 'setup') {
    return (
      <Card>
        <CardBody className="flex flex-col gap-4">
          <p className="flex items-center gap-2 text-[15px]">
            <CheckCircle2 size={20} aria-hidden="true" className="shrink-0 text-success" />
            {t('haveRunning', { plan: running.plan.name, date: formatDate(running.currentPeriodEnd, zone) })}
          </p>
          <div className="flex flex-wrap gap-2">
            {onContinue && <Button onClick={onContinue}>{t('continue')}</Button>}
            <Link href="/dashboard/settings/billing" className="inline-flex min-h-11 items-center px-3 font-semibold text-brand underline-offset-4 hover:underline">
              {t('manage')}
            </Link>
          </div>
        </CardBody>
      </Card>
    );
  }

  const plan: Plan | undefined = o.plans.find((p) => p.id === planId);
  const terms = o.terms.filter((x) => x.active);
  const term = terms.find((x) => x.months === months);
  const bonusDays = o.firstSubscription && plan ? plan.trialDays : 0;
  const quoteFor = (p: Plan, m: number, pct: number, withPromo = true) =>
    quoteTerm({ priceMinor: p.priceMinor, months: m, termDiscountPercent: pct, promo: withPromo ? promo : null, bonusDays: o.firstSubscription ? p.trialDays : 0 });
  const quote = plan && term ? quoteFor(plan, term.months, term.discountPercent) : null;
  const money = (n: number) => formatMoney(n, plan?.currency ?? 'USD');

  /** Check the code with the server for this plan and period (validity, plan, limit, once per business). */
  const checkCode = async (c: string, p = planId, m = months) => {
    if (!c.trim() || !p || !m) return;
    setChecking(true);
    setCodeError(null);
    try {
      const r = await apiFetch<Quote>('/v1/admin/billing/quote', { method: 'POST', body: { planId: p, months: m, promoCode: c.trim() } });
      setPromo(r.promotion);
    } catch (err) {
      setPromo(null);
      setCodeError(isApiError(err, 'VALIDATION_ERROR') ? (err.fieldErrors().code ?? err.fieldErrors().promoCode ?? t('promoInvalid')) : t('failed'));
    } finally {
      setChecking(false);
    }
  };
  const choosePlan = (id: string) => {
    setPlanId(id);
    if (promo) void checkCode(promo.code, id, months);
  };

  const pay = async (e: FormEvent) => {
    e.preventDefault();
    if (!plan || !term || paying) return;
    setPaying(true);
    setError(null);
    try {
      const c = await apiFetch<Checkout>('/v1/admin/billing/checkout', {
        method: 'POST',
        body: { planId: plan.id, months: term.months, ...(promo ? { promoCode: promo.code } : {}), returnTo },
      });
      if (c.status === 'PAID' || !c.checkoutUrl) {
        window.location.replace(new URL(`${window.location.pathname}?checkout=${encodeURIComponent(c.id)}`, window.location.origin).href);
        return;
      }
      // The payment provider's hosted page (never inside our page).
      window.location.assign(c.checkoutUrl);
    } catch (err) {
      setPaying(false);
      setError(err instanceof Error && err.message ? err.message : t('failed'));
    }
  };

  const end = quote ? termEnd(new Date(), quote.months, quote.bonusDays).toISOString() : null;
  const maxPct = Math.max(0, ...terms.map((x) => x.discountPercent));

  return (
    <form onSubmit={pay} className={cn('grid gap-6', returnTo === 'setup' ? '2xl:grid-cols-[minmax(0,1fr)_380px]' : 'xl:grid-cols-[minmax(0,1fr)_380px]')} aria-labelledby={`${planGroup}-title`}>
      <div className="flex min-w-0 flex-col gap-6">
        <h2 id={`${planGroup}-title`} className="sr-only">
          {t('title')}
        </h2>
        {/* Plan */}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-lg font-semibold">{t('planLegend')}</legend>
          {o.plans.map((p) => {
            const on = p.id === planId;
            return (
              <label
                key={p.id}
                className={cn(
                  'flex min-h-16 cursor-pointer items-center gap-4 rounded-xl border bg-surface px-4 py-3 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
                  on ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line-strong hover:border-ink-subtle',
                )}
              >
                <input type="radio" name={`${planGroup}-plan`} value={p.id} checked={on} onChange={() => choosePlan(p.id)} className="h-5 w-5 shrink-0 accent-[var(--color-brand)]" />
                <span className="min-w-0 flex-1">
                  <span className="flex flex-wrap items-center gap-2 font-semibold">
                    {p.name}
                    {p.highlighted && <span className="rounded-full bg-brand px-2 py-0.5 text-xs font-semibold text-brand-ink">{tb('popular')}</span>}
                  </span>
                  {p.description && <span className="block text-sm text-ink-muted">{p.description}</span>}
                </span>
                <span className="tabular shrink-0 text-right font-semibold">
                  {planPrice(p.priceMinor, p.currency)}
                  <span className="block text-xs font-normal text-ink-muted">{tb('perMonth')}</span>
                </span>
              </label>
            );
          })}
        </fieldset>

        {/* Billing period */}
        <fieldset className="flex flex-col gap-2">
          <legend className="mb-2 text-lg font-semibold">{t('periodLegend')}</legend>
          <div className="grid gap-2 sm:grid-cols-2">
            {terms.map((x) => {
              const on = x.months === months;
              const q2 = plan ? quoteFor(plan, x.months, x.discountPercent, false) : null;
              return (
                <label
                  key={x.months}
                  className={cn(
                    'relative flex min-h-20 cursor-pointer flex-col justify-center gap-0.5 rounded-xl border bg-surface px-4 py-3 transition-colors has-[:focus-visible]:outline-3 has-[:focus-visible]:outline-focus',
                    on ? 'border-brand bg-brand-soft ring-1 ring-brand' : 'border-line-strong hover:border-ink-subtle',
                  )}
                >
                  <input type="radio" name={`${termGroup}-term`} value={x.months} checked={on} onChange={() => setMonths(x.months)} className="sr-only" />
                  <span className="flex items-center justify-between gap-2">
                    <span className="font-semibold">{x.months === 1 ? t('periodMonthly') : t('period', { count: x.months })}</span>
                    {x.discountPercent > 0 && (
                      <span className={cn('rounded-full px-2 py-0.5 text-xs font-semibold', x.discountPercent === maxPct ? 'bg-success text-white' : 'bg-success-soft text-success')}>
                        {t('save', { percent: x.discountPercent })}
                      </span>
                    )}
                  </span>
                  {q2 && (
                    <>
                      <span className="tabular text-[15px]">{t('perMonth', { amount: money(q2.perMonthMinor) })}</span>
                      <span className="tabular text-sm text-ink-muted">{t('periodTotal', { amount: money(q2.totalMinor), count: x.months })}</span>
                    </>
                  )}
                </label>
              );
            })}
          </div>
        </fieldset>

        {/* Promotion code */}
        <div className="flex max-w-md items-end gap-2">
          <Input
            label={t('promoLabel')}
            optional={t('optional')}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setCodeError(null);
              if (promo) setPromo(null);
            }}
            onKeyDown={(e) => {
              if (e.key === 'Enter') {
                e.preventDefault();
                void checkCode(code);
              }
            }}
            autoComplete="off"
            spellCheck={false}
            maxLength={30}
            error={codeError ?? undefined}
            hint={promo ? t('promoApplied', { code: promo.code }) : undefined}
            wrapperClassName="flex-1"
          />
          <Button type="button" variant="secondary" className="mb-[2px]" loading={checking} disabled={!code.trim()} onClick={() => checkCode(code)}>
            {t('promoApply')}
          </Button>
        </div>
      </div>

      {/* Summary */}
      <aside aria-labelledby={`${planGroup}-summary`} className={cn(returnTo === 'setup' ? 'max-w-xl 2xl:sticky 2xl:top-24 2xl:max-w-none 2xl:self-start' : 'xl:sticky xl:top-24 xl:self-start')}>
        <Card>
          <CardBody className="flex flex-col gap-4">
            <h2 id={`${planGroup}-summary`} className="text-lg font-semibold">
              {t('summaryTitle')}
            </h2>
            {plan && quote && term ? (
              <>
                <dl className="flex flex-col gap-2 text-[15px]">
                  <div className="flex justify-between gap-3">
                    <dt className="text-ink-muted">{t('lineSubtotal', { plan: plan.name, price: planPrice(plan.priceMinor, plan.currency), count: quote.months })}</dt>
                    <dd className="tabular">{money(quote.subtotalMinor)}</dd>
                  </div>
                  {quote.termDiscountMinor > 0 && (
                    <div className="flex justify-between gap-3 text-success">
                      <dt>{t('lineTermDiscount', { percent: term.discountPercent, count: quote.months })}</dt>
                      <dd className="tabular">−{money(quote.termDiscountMinor)}</dd>
                    </div>
                  )}
                  {promo && quote.promoDiscountMinor > 0 && (
                    <div className="flex justify-between gap-3 text-success">
                      <dt className="inline-flex items-center gap-1.5">
                        <Tag size={14} aria-hidden="true" />
                        {t('linePromo', { code: promo.code })}
                      </dt>
                      <dd className="tabular">−{money(quote.promoDiscountMinor)}</dd>
                    </div>
                  )}
                  {bonusDays > 0 && (
                    <div className="flex justify-between gap-3 text-success">
                      <dt>{t('lineBonus')}</dt>
                      <dd>{t('lineBonusValue', { days: bonusDays })}</dd>
                    </div>
                  )}
                  <div className="mt-2 flex items-baseline justify-between gap-3 border-t border-line pt-3">
                    <dt className="font-semibold">{t('total')}</dt>
                    <dd className="tabular text-2xl font-semibold" aria-live="polite">
                      {money(quote.totalMinor)}
                    </dd>
                  </div>
                </dl>
                <div className="flex flex-col gap-1 text-sm text-ink-muted">
                  {end && <p>{t('paidUntil', { date: formatDate(end, zone) })}</p>}
                  <p>{t('renews', { count: quote.months, amount: money(quoteTerm({ priceMinor: plan.priceMinor, months: quote.months, termDiscountPercent: term.discountPercent }).totalMinor) })}</p>
                  <p>{t('noFees')}</p>
                </div>
                {error && (
                  <Alert tone="danger" live>
                    {error}
                  </Alert>
                )}
                <Button type="submit" size="lg" block loading={paying} disabled={checking}>
                  <Lock size={16} aria-hidden="true" />
                  {quote.totalMinor === 0 ? t('payFree') : t('pay', { amount: money(quote.totalMinor) })}
                </Button>
                {paying && <p className="sr-only" role="status">{t('starting')}</p>}
                <p className="flex items-start gap-2 text-xs text-ink-muted">
                  <Lock size={13} aria-hidden="true" className="mt-0.5 shrink-0" />
                  {t('secure')}
                </p>
              </>
            ) : (
              <Skeleton className="h-40" />
            )}
          </CardBody>
        </Card>
      </aside>
    </form>
  );
}

/**
 * Back from the payment provider (?checkout=…): waits for the provider's confirmation (the signed webhook) and
 * says what happened. Returning here never starts a plan by itself.
 */
export function CheckoutReturn({ zone, onPaid }: { zone: string; onPaid?: () => void }) {
  const t = useTranslations('billing.payment');
  const qc = useQueryClient();
  const [ret, setRet] = useState<{ id: string; canceled: boolean } | null>(null);
  const [state, setState] = useState<{ status: 'checking' | 'paid' | 'canceled' | 'failed' | 'slow'; checkout?: Checkout; end?: string }>({ status: 'checking' });

  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const id = q.get('checkout');
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the return address once
    if (id && /^[\w-]{1,64}$/.test(id)) setRet({ id, canceled: q.get('canceled') === '1' });
  }, []);

  useEffect(() => {
    if (!ret) return;
    let stop = false;
    let tries = 0;
    const tidy = () => {
      const url = new URL(window.location.href);
      url.searchParams.delete('checkout');
      url.searchParams.delete('canceled');
      window.history.replaceState(null, '', url.pathname + (url.search || ''));
    };
    const poll = async () => {
      try {
        const c = await apiFetch<Checkout>(`/v1/admin/billing/checkouts/${encodeURIComponent(ret.id)}`);
        if (stop) return;
        if (c.status === 'PAID') {
          await qc.invalidateQueries({ queryKey: ['admin'] });
          const o = await apiFetch<BillingOverview>('/v1/admin/billing').catch(() => null);
          setState({ status: 'paid', checkout: c, end: o?.subscription?.currentPeriodEnd });
          tidy();
          onPaid?.();
          return;
        }
        if (c.status === 'FAILED' || c.status === 'EXPIRED') {
          setState({ status: 'failed', checkout: c });
          tidy();
          return;
        }
        if (ret.canceled) {
          setState({ status: 'canceled', checkout: c });
          tidy();
          return;
        }
      } catch {
        // keep trying for a while
      }
      if (++tries >= 20) return setState({ status: 'slow' });
      setTimeout(() => void poll(), 1500);
    };
    void poll();
    return () => {
      stop = true;
    };
    // onPaid is a callback from the parent; polling restarts only for a new return.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [ret, qc]);

  if (!ret) return null;
  if (state.status === 'checking')
    return (
      <Alert tone="info" title={t('returnChecking')} live className="mb-6">
        {t('returnCheckingBody')}
      </Alert>
    );
  if (state.status === 'paid')
    return (
      <Alert tone="success" title={t('returnPaidTitle')} live className="mb-6">
        {t('returnPaid', { plan: state.checkout?.planName ?? '', date: state.end ? formatDate(state.end, zone) : '' })}
      </Alert>
    );
  if (state.status === 'canceled')
    return (
      <Alert tone="warning" title={t('returnCanceledTitle')} live className="mb-6">
        {t('returnCanceled')}
      </Alert>
    );
  if (state.status === 'failed')
    return (
      <Alert tone="danger" title={t('returnFailedTitle')} live className="mb-6">
        {t('returnFailed')}
      </Alert>
    );
  return (
    <Alert tone="warning" live className="mb-6">
      {t('returnSlow')}
    </Alert>
  );
}
