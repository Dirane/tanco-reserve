'use client';
import { useId, useState, type FormEvent } from 'react';
import { Receipt, Tag } from 'lucide-react';
import { isApiError } from '@/lib/api';
import { formatDate, formatMoney } from '@/lib/format';
import { Alert, Badge, Button, Card, CardBody, CardHeader, Dialog, EmptyState, ErrorState, Input, SimulatedBadge, Skeleton, useToast, type Tone } from '@/components/ui';
import { PlanCard, planPrice, type PlanInfo } from '@/components/billing/PlanCard';
import { PlanComparison } from '@/components/billing/PlanComparison';
import { useDT } from '../universal/i18n';
import { useAdminMutation, useAdminQuery, useTenantQuery } from '../hooks';

interface Plan extends PlanInfo {
  industry: string | null;
}
interface Subscription {
  id: string;
  status: 'TRIALING' | 'ACTIVE' | 'CANCELED';
  plan: Plan;
  priceMinor: number;
  currency: string;
  nextBillMinor: number;
  promotion: { code: string; kind: 'PERCENT' | 'AMOUNT'; value: number; discountMinor: number; billsLeft: number | null } | null;
  currentPeriodStart: string;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
  canceledAt: string | null;
  trialUsed: boolean;
}
interface Invoice {
  id: string;
  planName: string;
  periodStart: string;
  periodEnd: string;
  amountMinor: number;
  discountMinor: number;
  totalMinor: number;
  currency: string;
  promotionCode: string | null;
  status: string;
  paidAt: string | null;
}
export interface BillingOverview {
  industry: string | null;
  subscription: Subscription | null;
  plans: Plan[];
  invoices: Invoice[];
}
interface PromoPreview {
  code: string;
  kind: 'PERCENT' | 'AMOUNT';
  value: number;
  durationMonths: number | null;
  priceMinor: number;
  discountMinor: number;
  totalMinor: number;
}

const STATUS_TONE: Record<Subscription['status'], Tone> = { TRIALING: 'info', ACTIVE: 'success', CANCELED: 'neutral' };

/** Owner screen: current plan, plan choice (flat monthly prices, no fees), promotion codes, cancel/resume, bills. */
export function BillingSettings() {
  const t = useDT('dashboard.billing');
  const toast = useToast();
  const zone = useTenantQuery().data?.timeZone ?? 'UTC';
  const q = useAdminQuery<BillingOverview>(['billing'], '/v1/admin/billing');
  const [choosing, setChoosing] = useState<Plan | null>(null);
  const [canceling, setCanceling] = useState(false);
  const setCancel = useAdminMutation<boolean, BillingOverview>((cancel) => ({ path: `/v1/admin/billing/${cancel ? 'cancel' : 'resume'}`, method: 'POST' }), { invalidate: [['billing']] });

  if (q.isPending) return <Skeleton className="h-64" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const { subscription: sub, plans, invoices } = q.data;
  const running = sub && sub.status !== 'CANCELED' ? sub : null;
  const date = (iso: string) => formatDate(iso, zone);
  const off = (p: { kind: 'PERCENT' | 'AMOUNT'; value: number }, currency: string) => (p.kind === 'PERCENT' ? t('percentOff', { value: p.value }) : planPrice(p.value, currency));

  const resume = async () => {
    try {
      await setCancel.mutateAsync(false);
      toast.show(t('resumedToast'));
    } catch {
      toast.show(t('failed'), 'error');
    }
  };

  return (
    <div className="flex flex-col gap-8">
      <Alert tone="info">
        <span className="inline-flex flex-wrap items-center gap-2">
          <SimulatedBadge />
          {t('simulated')}
        </span>
      </Alert>

      {/* Current plan */}
      {running ? (
        <Card>
          <CardHeader
            title={t('currentTitle')}
            action={<Badge tone={running.cancelAtPeriodEnd ? 'warning' : STATUS_TONE[running.status]}>{running.cancelAtPeriodEnd ? t('status.canceling', { date: date(running.currentPeriodEnd) }) : t(`status.${running.status}`)}</Badge>}
          />
          <CardBody className="flex flex-col gap-4 sm:flex-row sm:items-end sm:justify-between">
            <div className="min-w-0">
              <p className="font-display text-2xl font-semibold">{running.plan.name}</p>
              <p className="mt-1 flex items-baseline gap-1">
                <span className="tabular text-xl font-semibold">{planPrice(running.priceMinor, running.currency)}</span>
                <span className="text-ink-muted">{t('perMonth')}</span>
              </p>
              {running.priceMinor !== running.plan.priceMinor && <p className="text-sm text-ink-muted">{t('lockedPrice')}</p>}
              <p className="mt-2 text-[15px]">
                {running.cancelAtPeriodEnd
                  ? t('endsOn', { date: date(running.currentPeriodEnd) })
                  : running.status === 'TRIALING'
                    ? t('trialUntil', { date: date(running.currentPeriodEnd), amount: formatMoney(running.nextBillMinor, running.currency) })
                    : t('nextBill', { amount: formatMoney(running.nextBillMinor, running.currency), date: date(running.currentPeriodEnd) })}
              </p>
              {running.promotion && (
                <p className="mt-1 inline-flex items-center gap-1.5 text-sm text-success">
                  <Tag size={14} aria-hidden="true" />
                  {t('discount', { code: running.promotion.code, off: off(running.promotion, running.currency) })} ·{' '}
                  {running.promotion.billsLeft === null ? t('discountForever') : t('discountBills', { count: running.promotion.billsLeft })}
                </p>
              )}
            </div>
            <div className="flex flex-wrap gap-2">
              <Button variant="secondary" onClick={() => document.getElementById('plans-heading')?.scrollIntoView({ behavior: 'smooth' })}>
                {t('changePlan')}
              </Button>
              {running.cancelAtPeriodEnd ? (
                <Button onClick={resume} loading={setCancel.isPending}>
                  {t('keepPlan')}
                </Button>
              ) : (
                <Button variant="ghost" onClick={() => setCanceling(true)}>
                  {t('cancelPlan')}
                </Button>
              )}
            </div>
          </CardBody>
        </Card>
      ) : (
        <Alert tone={sub ? 'warning' : 'info'} title={t('noPlanTitle')}>
          {sub ? t('endedOn', { date: date(sub.canceledAt ?? sub.currentPeriodEnd) }) : t('noPlanBody')}
        </Alert>
      )}

      {/* Plans */}
      <section aria-labelledby="plans-heading" className="scroll-mt-24">
        <h2 id="plans-heading" className="text-lg font-semibold">
          {t('plansTitle')}
        </h2>
        <p className="mt-1 max-w-2xl text-ink-muted">{t('plansBody')}</p>
        <ul className="mt-6 grid gap-6 lg:grid-cols-3">
          {plans.map((p) => {
            const isCurrent = running?.plan.id === p.id;
            return (
              <li key={p.id}>
                <PlanCard
                  plan={p}
                  current={isCurrent}
                  footer={
                    isCurrent ? (
                      <Button variant="secondary" block disabled>
                        {t('yourPlan')}
                      </Button>
                    ) : (
                      <Button variant={p.highlighted ? 'primary' : 'secondary'} block onClick={() => setChoosing(p)}>
                        {running ? t('switchTo', { plan: p.name }) : t('choose', { plan: p.name })}
                      </Button>
                    )
                  }
                />
              </li>
            );
          })}
        </ul>
        <div className="mt-10">
          <PlanComparison plans={plans} currentPlanId={running?.plan.id} />
        </div>
      </section>

      {running && <PromoCard />}

      {/* Bills */}
      <Card>
        <CardHeader title={t('billsTitle')} />
        {invoices.length === 0 ? (
          <EmptyState icon={Receipt} title={t('billsEmpty')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">{t('billsCaption')}</caption>
              <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('billDate')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('billPlan')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('billPeriod')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">{t('billPrice')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">{t('billDiscount')}</th>
                  <th scope="col" className="px-4 py-3 text-right font-semibold">{t('billTotal')}</th>
                  <th scope="col" className="px-4 py-3 font-semibold">{t('billStatus')}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-line">
                {invoices.map((i) => (
                  <tr key={i.id}>
                    <td className="whitespace-nowrap px-4 py-3">{date(i.paidAt ?? i.periodStart)}</td>
                    <td className="px-4 py-3 font-medium">{i.planName}</td>
                    <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                      {date(i.periodStart)} – {date(i.periodEnd)}
                    </td>
                    <td className="tabular px-4 py-3 text-right">{formatMoney(i.amountMinor, i.currency)}</td>
                    <td className="tabular px-4 py-3 text-right text-success">{i.discountMinor ? `−${formatMoney(i.discountMinor, i.currency)}` : '—'}</td>
                    <td className="tabular px-4 py-3 text-right font-semibold">{formatMoney(i.totalMinor, i.currency)}</td>
                    <td className="px-4 py-3">
                      <Badge tone="success">{t('paid')}</Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>

      {choosing && <ChoosePlanDialog plan={choosing} overview={q.data} zone={zone} onClose={() => setChoosing(null)} />}
      {running && (
        <Dialog
          open={canceling}
          onClose={() => setCanceling(false)}
          title={t('cancelTitle')}
          description={t('cancelBody', { plan: running.plan.name, date: date(running.currentPeriodEnd) })}
          footer={
            <>
              <Button variant="secondary" onClick={() => setCanceling(false)}>
                {t('keepPlan')}
              </Button>
              <Button
                variant="danger"
                loading={setCancel.isPending}
                onClick={async () => {
                  try {
                    await setCancel.mutateAsync(true);
                    setCanceling(false);
                    toast.show(t('canceledToast', { date: date(running.currentPeriodEnd) }));
                  } catch {
                    toast.show(t('failed'), 'error');
                  }
                }}
              >
                {t('cancelConfirm')}
              </Button>
            </>
          }
        />
      )}
    </div>
  );
}

/** Confirm a plan choice: what is paid and when, with an optional promotion code (checked before confirming). */
function ChoosePlanDialog({ plan, overview, zone, onClose }: { plan: Plan; overview: BillingOverview; zone: string; onClose: () => void }) {
  const t = useDT('dashboard.billing');
  const toast = useToast();
  const codeId = useId();
  const running = overview.subscription && overview.subscription.status !== 'CANCELED' ? overview.subscription : null;
  // When the free trial would end if started now (fixed when the dialog opens).
  const [trialEnd] = useState(() => new Date(Date.now() + plan.trialDays * 86_400_000).toISOString());
  const [code, setCode] = useState('');
  const [codeError, setCodeError] = useState<string | null>(null);
  const [promo, setPromo] = useState<PromoPreview | null>(null);
  const [formError, setFormError] = useState<string | null>(null);
  const preview = useAdminMutation<string, PromoPreview>((c) => ({ path: '/v1/admin/billing/promo-preview', method: 'POST', body: { code: c, planId: plan.id } }), { invalidate: [] });
  const choose = useAdminMutation<{ planId: string; promoCode?: string }, BillingOverview>((body) => ({ path: '/v1/admin/billing/subscription', method: 'POST', body }), { invalidate: [['billing']] });

  const money = (n: number) => formatMoney(n, plan.currency);
  const monthly = promo ? promo.totalMinor : plan.priceMinor;
  const trial = !running && !overview.subscription && plan.trialDays > 0;

  const apply = async (e?: FormEvent) => {
    e?.preventDefault();
    if (!code.trim()) return;
    setCodeError(null);
    try {
      setPromo(await preview.mutateAsync(code.trim()));
    } catch (err) {
      setPromo(null);
      setCodeError(isApiError(err, 'VALIDATION_ERROR') ? (err.fieldErrors().code ?? t('promoInvalid')) : t('failed'));
    }
  };

  const confirm = async () => {
    setFormError(null);
    try {
      await choose.mutateAsync({ planId: plan.id, ...(promo ? { promoCode: promo.code } : {}) });
      toast.show(running ? t('changedToast', { plan: plan.name }) : t('startedToast', { plan: plan.name }));
      onClose();
    } catch (err) {
      setFormError(isApiError(err, 'VALIDATION_ERROR') ? (err.fieldErrors().code ?? t('failed')) : err instanceof Error ? err.message : t('failed'));
    }
  };

  return (
    <Dialog
      open
      onClose={onClose}
      title={running ? t('confirmTitleChange', { plan: plan.name }) : t('confirmTitleNew', { plan: plan.name })}
      footer={
        <>
          <Button variant="secondary" onClick={onClose}>
            {t('cancel')}
          </Button>
          <Button onClick={confirm} loading={choose.isPending}>
            {t('confirm')}
          </Button>
        </>
      }
    >
      <div className="flex flex-col gap-4">
        {formError && (
          <Alert tone="danger" live>
            {formError}
          </Alert>
        )}
        <p className="flex items-baseline gap-1">
          <span className="tabular text-3xl font-semibold">{planPrice(plan.priceMinor, plan.currency)}</span>
          <span className="text-ink-muted">{t('perMonth')}</span>
        </p>
        <p className="text-[15px]">
          {running
            ? t('confirmChange', { date: formatDate(running.currentPeriodEnd, zone), amount: money(monthly) })
            : trial
              ? t('confirmTrial', { days: plan.trialDays, amount: money(monthly), date: formatDate(trialEnd, zone) })
              : t('confirmNew', { amount: money(monthly) })}
        </p>
        <p className="rounded-lg bg-surface-muted px-3 py-2 text-sm text-ink-muted">{t('confirmNoFees')}</p>
        <form onSubmit={apply} className="flex items-end gap-2">
          <Input
            id={codeId}
            label={t('promoLabel')}
            optional={t('optional')}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setCodeError(null);
              if (promo) setPromo(null);
            }}
            autoComplete="off"
            spellCheck={false}
            error={codeError ?? undefined}
            wrapperClassName="flex-1"
          />
          <Button type="submit" variant="secondary" loading={preview.isPending} className="mb-[2px]" disabled={!code.trim()}>
            {t('promoApply')}
          </Button>
        </form>
        {promo && (
          <Alert tone="success" live>
            {t('promoApplied', {
              code: promo.code,
              off: promo.kind === 'PERCENT' ? t('percentOff', { value: promo.value }) : planPrice(promo.value, plan.currency),
              duration: promo.durationMonths === null ? t('promoForever') : t('promoMonths', { count: promo.durationMonths }),
            })}{' '}
            {t('promoNewTotal', { amount: money(promo.totalMinor) })}
          </Alert>
        )}
      </div>
    </Dialog>
  );
}

/** Add a promotion code to the running plan. */
function PromoCard() {
  const t = useDT('dashboard.billing');
  const toast = useToast();
  const [code, setCode] = useState('');
  const [error, setError] = useState<string | null>(null);
  const apply = useAdminMutation<string, BillingOverview>((c) => ({ path: '/v1/admin/billing/promo', method: 'POST', body: { code: c } }), { invalidate: [['billing']] });
  const submit = async (e: FormEvent) => {
    e.preventDefault();
    if (!code.trim()) return;
    setError(null);
    try {
      await apply.mutateAsync(code.trim());
      toast.show(t('promoToast', { code: code.trim().toUpperCase() }));
      setCode('');
    } catch (err) {
      setError(isApiError(err, 'VALIDATION_ERROR') ? (err.fieldErrors().code ?? t('promoInvalid')) : t('failed'));
    }
  };
  return (
    <Card>
      <CardHeader title={t('promoTitle')} description={t('promoBody')} />
      <CardBody>
        <form onSubmit={submit} className="flex max-w-md items-end gap-2">
          <Input
            label={t('promoLabel')}
            value={code}
            onChange={(e) => {
              setCode(e.target.value.toUpperCase());
              setError(null);
            }}
            autoComplete="off"
            spellCheck={false}
            error={error ?? undefined}
            wrapperClassName="flex-1"
          />
          <Button type="submit" variant="secondary" loading={apply.isPending} className="mb-[2px]" disabled={!code.trim()}>
            {t('promoApply')}
          </Button>
        </form>
      </CardBody>
    </Card>
  );
}

