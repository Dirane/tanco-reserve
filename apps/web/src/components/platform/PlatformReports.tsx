'use client';
import { useState, type FormEvent } from 'react';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { INDUSTRIES } from '@tanco/shared';
import { Download, X } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Button, Card, CardBody, CardHeader, ErrorState, Input, Select, Skeleton, cn, useToast } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { MonthlyBars } from './MonthlyBars';
import { downloadCsv } from './download';
import { usePlatformPerms } from './PlatformShell';

interface Report {
  from: string;
  to: string;
  currency: string;
  totals: { revenueMinor: number; discountsMinor: number; bills: number; newBusinesses: number; bookings: number };
  months: { month: string; signups: number; revenueMinor: number; bills: number }[];
  revenueByPlan: { plan: string; revenueMinor: number; bills: number }[];
  revenueByIndustry: { industry: string; revenueMinor: number; businesses: number }[];
  bookingsByIndustry: { industry: string; bookings: number }[];
  plans: { id: string; name: string; industry: string | null }[];
}
type Filters = { industry: string; planId: string; status: string };

const iso = (d: Date) => d.toISOString().slice(0, 10);
function preset(k: '30d' | '12m' | 'ytd') {
  const now = new Date();
  const to = iso(now);
  if (k === '30d') return { from: iso(new Date(now.getTime() - 29 * 86_400_000)), to };
  if (k === 'ytd') return { from: `${now.getUTCFullYear()}-01-01`, to };
  return { from: iso(new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth() - 11, 1))), to };
}

/** Revenue, sign-ups and bookings for a period, with CSV exports. Needs `reports.view`. */
export function PlatformReports() {
  const t = useDT('platform.reports');
  const ti = useDT('dashboard.industries');
  const tp = useDT('platform');
  const tb = useDT('platform.biz');
  const toast = useToast();
  const perms = usePlatformPerms();
  const [range, setRange] = useState(() => preset('12m'));
  const [draft, setDraft] = useState(range);
  const [active, setActive] = useState<'30d' | '12m' | 'ytd' | null>('12m');
  const [busy, setBusy] = useState<string | null>(null);
  const [filters, setFilters] = useState<Filters>({ industry: '', planId: '', status: '' });
  const query = { ...range, industry: filters.industry || undefined, planId: filters.planId || undefined, status: filters.status || undefined };
  const q = useQuery({ queryKey: ['platform', 'reports', query], placeholderData: keepPreviousData, queryFn: () => apiFetch<Report>('/v1/platform/reports', { query }) });
  const plans = q.data?.plans ?? [];
  const applied = [
    filters.industry && ti(`${filters.industry}.name`),
    filters.planId && (plans.find((p) => p.id === filters.planId)?.name ?? ''),
    filters.status && tp(`statuses.${filters.status}`),
  ].filter(Boolean) as string[];

  const choose = (k: '30d' | '12m' | 'ytd') => {
    const r = preset(k);
    setRange(r);
    setDraft(r);
    setActive(k);
  };
  const submit = (e: FormEvent) => {
    e.preventDefault();
    if (draft.from && draft.to && draft.from <= draft.to) {
      setRange(draft);
      setActive(null);
    }
  };
  const exp = async (kind: 'businesses' | 'bills' | 'activity') => {
    setBusy(kind);
    try {
      const f = { industry: query.industry, planId: query.planId, status: query.status };
      await downloadCsv(
        `/v1/platform/exports/${kind}.csv`,
        kind === 'businesses' ? `tanco-businesses-${range.to}.csv` : `tanco-${kind}-${range.from}-to-${range.to}.csv`,
        kind === 'businesses' ? f : kind === 'bills' ? query : range,
      );
    } catch {
      toast.show(tb('exportFailed'), 'error');
    } finally {
      setBusy(null);
    }
  };

  const money = (n: number) => formatMoney(n, q.data?.currency ?? 'USD');

  return (
    <>
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mt-1 max-w-2xl text-ink-muted">{t('subtitle')}</p>

      <div className="mt-6 flex flex-wrap items-end gap-3">
        <div role="group" aria-label={t('title')} className="flex gap-1 rounded-xl bg-surface-muted p-1">
          {(['30d', '12m', 'ytd'] as const).map((k) => (
            <button
              key={k}
              type="button"
              aria-pressed={active === k}
              onClick={() => choose(k)}
              className={cn('min-h-10 rounded-lg px-3 text-sm font-medium', active === k ? 'bg-surface shadow-sm' : 'text-ink-muted hover:text-ink')}
            >
              {t(`presets.${k}`)}
            </button>
          ))}
        </div>
        <form onSubmit={submit} className="flex flex-wrap items-end gap-3">
          <Input label={t('from')} type="date" value={draft.from} max={draft.to} onChange={(e) => setDraft({ ...draft, from: e.target.value })} />
          <Input label={t('to')} type="date" value={draft.to} min={draft.from} onChange={(e) => setDraft({ ...draft, to: e.target.value })} />
          <Button type="submit" variant="secondary">
            {t('apply')}
          </Button>
        </form>
      </div>

      <fieldset className="mt-4 flex flex-wrap items-end gap-3 rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
        <legend className="sr-only">{t('filters')}</legend>
        <Select label={t('type')} value={filters.industry} onChange={(e) => setFilters({ ...filters, industry: e.target.value })} wrapperClassName="w-48">
          <option value="">{t('allTypes')}</option>
          {INDUSTRIES.map((i) => (
            <option key={i} value={i}>
              {ti(`${i}.name`)}
            </option>
          ))}
        </Select>
        <Select label={t('plan')} value={filters.planId} onChange={(e) => setFilters({ ...filters, planId: e.target.value })} wrapperClassName="w-56">
          <option value="">{t('allPlans')}</option>
          {plans.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name}
              {p.industry ? ` · ${ti(`${p.industry}.name`)}` : ''}
            </option>
          ))}
        </Select>
        <Select label={t('status')} value={filters.status} onChange={(e) => setFilters({ ...filters, status: e.target.value })} wrapperClassName="w-44">
          <option value="">{t('allStatuses')}</option>
          {(['LIVE', 'DRAFT', 'SUSPENDED'] as const).map((s) => (
            <option key={s} value={s}>
              {tp(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        {applied.length > 0 && (
          <Button variant="ghost" onClick={() => setFilters({ industry: '', planId: '', status: '' })}>
            <X size={16} aria-hidden="true" />
            {t('clear')}
          </Button>
        )}
        {applied.length > 0 && (
          <p className="w-full text-sm text-ink-muted" aria-live="polite">
            {t('filtered', { list: applied.join(' · ') })}
          </p>
        )}
      </fieldset>

      {q.isPending ? (
        <Skeleton className="mt-6 h-96" />
      ) : q.isError ? (
        <ErrorState error={q.error} onRetry={() => q.refetch()} />
      ) : (
        <>
          <dl className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-5">
            {[
              { k: 'revenue', v: money(q.data.totals.revenueMinor) },
              { k: 'discounts', v: money(q.data.totals.discountsMinor) },
              { k: 'bills', v: String(q.data.totals.bills) },
              { k: 'newBusinesses', v: String(q.data.totals.newBusinesses) },
              { k: 'bookings', v: String(q.data.totals.bookings) },
            ].map((x) => (
              <div key={x.k} className="rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
                <dt className="text-sm text-ink-muted">{t(`totals.${x.k}`)}</dt>
                <dd className="mt-1 text-2xl font-semibold tabular">{x.v}</dd>
              </div>
            ))}
          </dl>

          <div className="mt-6 grid gap-6 lg:grid-cols-2">
            <MonthlyBars title={t('revenueChart')} data={q.data.months.map((m) => ({ month: m.month, value: m.revenueMinor, display: money(m.revenueMinor) }))} />
            <MonthlyBars title={t('signupsChart')} data={q.data.months.map((m) => ({ month: m.month, value: m.signups, display: String(m.signups) }))} />
          </div>

          <div className="mt-6 grid gap-6 lg:grid-cols-3">
            <Breakdown
              title={t('byPlan')}
              cols={[t('plan'), t('bills'), t('revenue')]}
              rows={q.data.revenueByPlan.map((r) => [r.plan, String(r.bills), money(r.revenueMinor)])}
              empty={t('none')}
            />
            <Breakdown
              title={t('byIndustry')}
              cols={[t('industry'), t('businesses'), t('revenue')]}
              rows={q.data.revenueByIndustry.map((r) => [ti(`${r.industry}.name`), String(r.businesses), money(r.revenueMinor)])}
              empty={t('none')}
            />
            <Breakdown title={t('bookingsByIndustry')} cols={[t('industry'), t('bookings')]} rows={q.data.bookingsByIndustry.map((r) => [ti(`${r.industry}.name`), String(r.bookings)])} empty={t('none')} />
          </div>
        </>
      )}

      <Card className="mt-8">
        <CardHeader title={t('exports')} description={t('exportsBody')} />
        <CardBody className="flex flex-wrap gap-2">
          <Button variant="secondary" loading={busy === 'businesses'} onClick={() => exp('businesses')}>
            <Download size={16} aria-hidden="true" />
            {t('exportBusinesses')}
          </Button>
          <Button variant="secondary" loading={busy === 'bills'} onClick={() => exp('bills')}>
            <Download size={16} aria-hidden="true" />
            {t('exportBills')}
          </Button>
          {perms.includes('activity.view') && (
            <Button variant="secondary" loading={busy === 'activity'} onClick={() => exp('activity')}>
              <Download size={16} aria-hidden="true" />
              {t('exportActivity')}
            </Button>
          )}
        </CardBody>
      </Card>
    </>
  );
}

function Breakdown({ title, cols, rows, empty }: { title: string; cols: string[]; rows: string[][]; empty: string }) {
  return (
    <Card>
      <CardHeader title={title} />
      {rows.length === 0 ? (
        <CardBody>
          <p className="text-sm text-ink-muted">{empty}</p>
        </CardBody>
      ) : (
        <table className="w-full text-left text-sm">
          <caption className="sr-only">{title}</caption>
          <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
            <tr>
              {cols.map((c, i) => (
                <th key={c} scope="col" className={cn('px-4 py-2.5 font-semibold', i > 0 && 'text-right')}>
                  {c}
                </th>
              ))}
            </tr>
          </thead>
          <tbody className="divide-y divide-line">
            {rows.map((r) => (
              <tr key={r[0]}>
                {r.map((v, i) =>
                  i === 0 ? (
                    <th key={i} scope="row" className="px-4 py-2.5 font-medium">
                      {v}
                    </th>
                  ) : (
                    <td key={i} className="px-4 py-2.5 text-right tabular">
                      {v}
                    </td>
                  ),
                )}
              </tr>
            ))}
          </tbody>
        </table>
      )}
    </Card>
  );
}
