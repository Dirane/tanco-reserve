'use client';
import { useEffect, useState, type FormEvent } from 'react';
import Link from 'next/link';
import { keepPreviousData, useQuery } from '@tanstack/react-query';
import { Download, Mail, Search } from 'lucide-react';
import { BUSINESS_PLAN_FILTERS, INDUSTRIES } from '@tanco/shared';
import { apiFetch } from '@/lib/api';
import { Badge, Button, EmptyState, ErrorState, Input, Select, Skeleton, useToast, type Tone } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { RemindersDialog } from './RemindersDialog';
import { downloadCsv } from './download';
import { shortDate } from './PlatformOverview';
import { usePlatformPerms } from './PlatformShell';
import { PAGE_SIZES, Pagination } from './Pagination';

export interface BusinessRow {
  id: string;
  name: string;
  slug: string;
  industry: string;
  status: 'DRAFT' | 'LIVE' | 'SUSPENDED';
  email: string | null;
  createdAt: string;
  members: number;
  bookingsLast30Days: number;
  subscription: { plan: string; status: 'ACTIVE' | 'TRIALING' | 'CANCELED'; cancelAtPeriodEnd: boolean; periodEnd: string; termMonths: number } | null;
}

export const STATUS_TONE: Record<BusinessRow['status'], Tone> = { LIVE: 'success', DRAFT: 'warning', SUSPENDED: 'danger' };
type Filters = { q: string; status: string; industry: string; plan: string; page: string; size: string };
const KEYS = ['q', 'status', 'industry', 'plan', 'page', 'size'] as const;

/** Plan cell: plan name and state (paying, ending, ended, none). */
export function PlanState({ s }: { s: BusinessRow['subscription'] }) {
  const t = useDT('platform.biz');
  const tov = useDT('platform.ov');
  if (!s) return <Badge tone="warning">{t('noPlan')}</Badge>;
  const ended = s.status === 'CANCELED';
  return (
    <span className="flex flex-col gap-0.5">
      <span className="font-medium">{s.plan}</span>
      <Badge tone={ended ? 'neutral' : s.cancelAtPeriodEnd ? 'warning' : 'success'} className="self-start">
        {ended ? tov('planStatus.CANCELED') : s.cancelAtPeriodEnd ? t('endsBadge', { date: shortDate(s.periodEnd) }) : tov(`planStatus.${s.status}`)}
      </Badge>
    </span>
  );
}

/**
 * Businesses: search and filters (kept in the address, so overview tiles link straight to a filtered list), plan
 * state per row, selection for payment reminders, CSV export.
 */
export function BusinessesList({ defaultPlan, title, subtitle }: { defaultPlan?: string; title?: string; subtitle?: string }) {
  const t = useDT('platform');
  const tb = useDT('platform.biz');
  const ti = useDT('dashboard.industries');
  const toast = useToast();
  const perms = usePlatformPerms();
  const canRemind = perms.includes('billing.manage');
  const canExport = perms.includes('reports.view');
  const [draft, setDraft] = useState('');
  const [f, setF] = useState<Filters>({ q: '', status: '', industry: '', plan: defaultPlan ?? '', page: '', size: '' });
  const page = Math.max(1, Number(f.page) || 1);
  const pageSize = (PAGE_SIZES as readonly number[]).includes(Number(f.size)) ? Number(f.size) : 25;
  const [ready, setReady] = useState(false);
  const [selected, setSelected] = useState<string[]>([]);
  const [reminding, setReminding] = useState(false);
  const [exporting, setExporting] = useState(false);

  useEffect(() => {
    const p = new URLSearchParams(window.location.search);
    const next = { ...f };
    for (const k of KEYS) if (p.get(k)) next[k] = p.get(k)!.slice(0, 100);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- read the filters from the address once
    setF(next);
    setDraft(next.q);
    setReady(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
  /** New filters start again at page 1; paging keeps the selection (so several pages can be reminded at once). */
  const apply = (next: Filters, keepSelection = false) => {
    setF(next);
    if (!keepSelection) setSelected([]);
    const p = new URLSearchParams();
    for (const k of KEYS) if (next[k]) p.set(k, next[k]);
    window.history.replaceState(null, '', `${window.location.pathname}${p.size ? `?${p}` : ''}`);
  };

  const list = useQuery({
    queryKey: ['platform', 'tenants', f],
    enabled: ready,
    placeholderData: keepPreviousData,
    queryFn: () =>
      apiFetch<{ items: BusinessRow[]; page: number; pageSize: number; total: number }>('/v1/platform/tenants', {
        query: { page, limit: pageSize, q: f.q || undefined, status: f.status || undefined, industry: f.industry || undefined, plan: f.plan || undefined },
      }),
  });
  const items = list.data?.items ?? [];
  const allOn = items.length > 0 && items.every((x) => selected.includes(x.id));

  const exportCsv = async () => {
    setExporting(true);
    try {
      await downloadCsv('/v1/platform/exports/businesses.csv', `tanco-businesses-${new Date().toISOString().slice(0, 10)}.csv`);
    } catch {
      toast.show(tb('exportFailed'), 'error');
    } finally {
      setExporting(false);
    }
  };

  return (
    <>
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="font-display text-3xl font-semibold tracking-tight">{title ?? tb('title')}</h1>
          <p className="mt-1 max-w-2xl text-ink-muted">{subtitle ?? tb('subtitle')}</p>
        </div>
        {canExport && (
          <Button variant="secondary" onClick={exportCsv} loading={exporting}>
            <Download size={16} aria-hidden="true" />
            {tb('export')}
          </Button>
        )}
      </div>

      <form
        role="search"
        onSubmit={(e: FormEvent) => {
          e.preventDefault();
          apply({ ...f, q: draft.trim(), page: '' });
        }}
        className="mt-6 flex flex-wrap items-end gap-3"
      >
        <Input label={t('search')} value={draft} onChange={(e) => setDraft(e.target.value)} placeholder={t('searchPlaceholder')} wrapperClassName="w-full sm:w-72" />
        <Select label={t('status')} value={f.status} onChange={(e) => apply({ ...f, status: e.target.value, page: '' })} wrapperClassName="w-40">
          <option value="">{t('allStatuses')}</option>
          {(['LIVE', 'DRAFT', 'SUSPENDED'] as const).map((s) => (
            <option key={s} value={s}>
              {t(`statuses.${s}`)}
            </option>
          ))}
        </Select>
        <Select label={tb('type')} value={f.industry} onChange={(e) => apply({ ...f, industry: e.target.value, page: '' })} wrapperClassName="w-48">
          <option value="">{tb('allTypes')}</option>
          {INDUSTRIES.map((i) => (
            <option key={i} value={i}>
              {ti(`${i}.name`)}
            </option>
          ))}
        </Select>
        <Select label={tb('plan')} value={f.plan} onChange={(e) => apply({ ...f, plan: e.target.value, page: '' })} wrapperClassName="w-52">
          <option value="">{tb('allPlans')}</option>
          {BUSINESS_PLAN_FILTERS.map((p) => (
            <option key={p} value={p}>
              {tb(`planFilters.${p}`)}
            </option>
          ))}
        </Select>
        <Button type="submit" variant="secondary">
          <Search size={16} aria-hidden="true" />
          {t('searchCta')}
        </Button>
      </form>

      {canRemind && selected.length > 0 && (
        <div className="sticky top-16 z-20 mt-4 flex flex-wrap items-center gap-3 rounded-xl border border-brand bg-brand-soft px-4 py-2" role="region" aria-label={tb('selected', { count: selected.length })}>
          <span className="font-medium">{tb('selected', { count: selected.length })}</span>
          <Button size="sm" onClick={() => setReminding(true)}>
            <Mail size={16} aria-hidden="true" />
            {tb('sendReminders')}
          </Button>
        </div>
      )}

      <div className="mt-4 overflow-x-auto rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
        {!ready || list.isPending ? (
          <Skeleton className="m-4 h-48" />
        ) : list.isError ? (
          <ErrorState error={list.error} onRetry={() => list.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState title={t('none')} />
        ) : (
          <table className="w-full min-w-[860px] text-left text-sm">
            <caption className="sr-only">{t('tableCaption')}</caption>
            <thead className="border-b border-line text-xs uppercase tracking-wide text-ink-subtle">
              <tr>
                {canRemind && (
                  <th scope="col" className="w-12 px-4 py-3">
                    <input type="checkbox" aria-label={tb('selectAll')} checked={allOn} onChange={(e) => setSelected(e.target.checked ? items.map((x) => x.id) : [])} className="h-5 w-5 accent-[var(--color-brand)]" />
                  </th>
                )}
                <th scope="col" className="px-4 py-3 font-semibold">{t('business')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{tb('type')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('status')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{tb('planCol')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{tb('periodEnd')}</th>
                <th scope="col" className="px-4 py-3 text-right font-semibold">{t('bookings30d')}</th>
                <th scope="col" className="px-4 py-3 font-semibold">{t('created')}</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-line">
              {items.map((x) => (
                <tr key={x.id} className={selected.includes(x.id) ? 'bg-brand-soft/40' : undefined}>
                  {canRemind && (
                    <td className="px-4 py-3">
                      <input
                        type="checkbox"
                        aria-label={tb('select', { name: x.name })}
                        checked={selected.includes(x.id)}
                        onChange={(e) => setSelected((s) => (e.target.checked ? [...s, x.id] : s.filter((y) => y !== x.id)))}
                        className="h-5 w-5 accent-[var(--color-brand)]"
                      />
                    </td>
                  )}
                  <td className="px-4 py-3">
                    <Link href={`/platform/businesses/${x.id}`} className="inline-flex min-h-11 flex-col justify-center font-semibold underline-offset-2 hover:underline">
                      {x.name}
                      <span className="text-xs font-normal text-ink-muted">/{x.slug}</span>
                    </Link>
                  </td>
                  <td className="px-4 py-3">{ti(`${x.industry}.name`)}</td>
                  <td className="px-4 py-3">
                    <Badge tone={STATUS_TONE[x.status]} dot>{t(`statuses.${x.status}`)}</Badge>
                  </td>
                  <td className="px-4 py-3">
                    <PlanState s={x.subscription} />
                  </td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{x.subscription ? shortDate(x.subscription.periodEnd) : '—'}</td>
                  <td className="px-4 py-3 text-right tabular">{x.bookingsLast30Days}</td>
                  <td className="whitespace-nowrap px-4 py-3 text-ink-muted">{shortDate(x.createdAt)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </div>
      {list.data && (
        <Pagination
          page={page}
          pageSize={pageSize}
          total={list.data.total}
          onPage={(n) => {
            apply({ ...f, page: String(n) }, true);
            window.scrollTo({ top: 0, behavior: 'smooth' });
          }}
          onPageSize={(n) => apply({ ...f, size: String(n), page: '' }, true)}
        />
      )}
      {reminding && <RemindersDialog ids={selected} onClose={() => setReminding(false)} onSent={() => setSelected([])} />}
    </>
  );
}
