'use client';
import { useState, type FormEvent } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Mail, Search } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Badge, Button, EmptyState, ErrorState, Input, Select, Skeleton, type Tone } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { planPrice } from '@/components/billing/PlanCard';
import { RemindersDialog } from './RemindersDialog';
import { shortDate } from './PlatformOverview';
import { Pagination } from './Pagination';

interface SubscriptionRow {
  business: { id: string; name: string; slug: string; industry: string };
  status: 'TRIALING' | 'ACTIVE' | 'CANCELED';
  plan: { id: string; name: string };
  priceMinor: number;
  currency: string;
  termMonths: number;
  nextBillMinor: number;
  promotion: { code: string } | null;
  currentPeriodEnd: string;
  cancelAtPeriodEnd: boolean;
}

/** Every subscription with its renewal; select rows to email payment reminders. Needs `billing.manage`. */
export function PlatformSubscriptions() {
  const t = useDT('platform.billing');
  const ts = useDT('platform.subs');
  const tb = useDT('platform.biz');
  const td = useDT('platform.detail');
  const ti = useDT('dashboard.industries');
  const [status, setStatus] = useState('');
  const [planId, setPlanId] = useState('');
  const [draft, setDraft] = useState('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(25);
  const [selected, setSelected] = useState<string[]>([]);
  const [reminding, setReminding] = useState(false);
  const plans = useQuery({ queryKey: ['platform', 'billing'], queryFn: () => apiFetch<{ plans: { id: string; name: string; industry: string | null }[] }>('/v1/platform/billing') });
  const q = useQuery({
    queryKey: ['platform', 'billing', 'subs', status, planId, search, page, pageSize],
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiFetch<{ items: SubscriptionRow[]; total: number }>('/v1/platform/billing/subscriptions', {
        query: { status: status || undefined, planId: planId || undefined, q: search || undefined, page, pageSize },
      }),
  });
  /** A new filter starts at page 1 and clears the selection. */
  const refilter = (fn: () => void) => {
    fn();
    setPage(1);
    setSelected([]);
  };
  const tone: Record<SubscriptionRow['status'], Tone> = { TRIALING: 'info', ACTIVE: 'success', CANCELED: 'neutral' };
  const items = q.data?.items ?? [];
  const allOn = items.length > 0 && items.every((x) => selected.includes(x.business.id));

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{ts('title')}</h1>
          <p className="mt-1 max-w-2xl text-ink-muted">{ts('subtitle')}</p>
        </div>
      </div>

      <form
        role="search"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          refilter(() => setSearch(draft.trim()));
        }}
        className="mt-6 flex flex-wrap items-end gap-3"
      >
        <Input label={ts('search')} value={draft} onChange={(e) => setDraft(e.target.value)} wrapperClassName="w-full sm:w-72" />
        <Select label={t('subsFilter')} value={status} onChange={(e) => refilter(() => setStatus(e.target.value))} wrapperClassName="w-44">
          <option value="">{t('allStatuses')}</option>
          {(['ACTIVE', 'TRIALING', 'CANCELED'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        <Select label={ts('plan')} value={planId} onChange={(e) => refilter(() => setPlanId(e.target.value))} wrapperClassName="w-56">
          <option value="">{ts('allPlans')}</option>
          {(plans.data?.plans ?? []).map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.industry ? ` · ${ti(`${p.industry}.name`)}` : ''}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          <Search size={16} aria-hidden="true" />
          {ts('search')}
        </Button>
      </form>

      {selected.length > 0 && (
        <div className="sticky top-16 z-20 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand bg-brand-soft px-4 py-2" role="region" aria-label={tb('selected', { count: selected.length })}>
          <span className="font-medium">{tb('selected', { count: selected.length })}</span>
          <Button size="sm" onClick={() => setReminding(true)}>
            <Mail size={16} aria-hidden="true" />
            {tb('sendReminders')}
          </Button>
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
        {q.isPending ? (
          <Skeleton className="m-4 h-32" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title={t('noSubs')} />
        ) : (
          <table className="w-full min-w-[860px] text-left text-sm">
            <caption className="sr-only">{t('subsCaption')}</caption>
            <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                <th scope="col" className="w-12 px-4 py-3">
                  <input type="checkbox" aria-label={tb('selectAll')} checked={allOn} onChange={(e) => setSelected(e.target.checked ? items.map((x) => x.business.id) : [])} className="h-5 w-5 accent-[var(--color-brand)]" />
                </th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('business')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('plan')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('status')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('price')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{td('period')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('renews')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((s) => (
                <tr key={s.business.id} className={selected.includes(s.business.id) ? 'bg-brand-soft/40' : undefined}>
                  <td className="px-4 py-3">
                    <input
                      type="checkbox"
                      aria-label={tb('select', { name: s.business.name })}
                      checked={selected.includes(s.business.id)}
                      onChange={(e) => setSelected((x) => (e.target.checked ? [...x, s.business.id] : x.filter((y) => y !== s.business.id)))}
                      className="h-5 w-5 accent-[var(--color-brand)]"
                    />
                  </td>
                  <td className="px-4 py-3">
                    <Link href={`/platform/businesses/${s.business.id}`} className="inline-flex min-h-11 flex-col justify-center font-semibold underline-offset-2 hover:underline">
                      {s.business.name}
                      <span className="text-xs font-normal text-ink-muted">{ti(`${s.business.industry}.name`)}</span>
                    </Link>
                  </td>
                  <td className="px-4 py-3">
                    {s.plan.name}
                    {s.promotion && <span className="ml-2 font-mono text-xs text-success">{s.promotion.code}</span>}
                  </td>
                  <td className="px-4 py-3">
                    <Badge tone={s.cancelAtPeriodEnd && s.status !== 'CANCELED' ? 'warning' : tone[s.status]}>
                      {s.cancelAtPeriodEnd && s.status !== 'CANCELED' ? t('ending', { date: shortDate(s.currentPeriodEnd) }) : t(`statuses.${s.status}`)}
                    </Badge>
                  </td>
                  <td className="tabular px-4 py-3 text-right">{planPrice(s.priceMinor, s.currency)}</td>
                  <td className="px-4 py-3">{td('periodValue', { count: s.termMonths })}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-muted">
                    {s.status === 'CANCELED' || s.cancelAtPeriodEnd ? '—' : `${formatMoney(s.nextBillMinor, s.currency)} · ${shortDate(s.currentPeriodEnd)}`}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {q.data && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={q.data.total}
          onPage={(n) => {
            setPage(n);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onPageSize={(n) => {
            setPageSize(n);
            setPage(1);
          }}
        />
      )}
      {reminding && <RemindersDialog ids={selected} onClose={() => setReminding(false)} onSent={() => setSelected([])} />}
    </>
  );
}
