'use client';
import Link from 'next/link';
import { useQuery } from '@tanstack/react-query';
import { AlertTriangle, ArrowRight, Clock, Hourglass } from 'lucide-react';
import { apiFetch } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import { Badge, ErrorState, Skeleton } from '@/components/ui';
import { useDT } from '@/components/dashboard/universal/i18n';
import { MonthlyBars } from './MonthlyBars';
import { usePlatformPerms } from './PlatformShell';

export interface PlatformOverviewData {
  tenants: Partial<Record<'DRAFT' | 'LIVE' | 'SUSPENDED', number>>;
  bookingsLast7Days: number;
  bookingsLast30Days: number;
  businesses: { total: number; newLast30Days: number };
  subscriptions: { currency: string; active: number; trialing: number; ending: number; expiringSoon: number; ended: number; withoutPlan: number; monthlyRevenueMinor: number; collectedLast30DaysMinor: number };
  series: { month: string; signups: number; revenueMinor: number }[];
  attention: {
    expiring: { id: string; name: string; plan: string; periodEnd: string }[];
    ending: { id: string; name: string; plan: string; periodEnd: string }[];
    unpaidDrafts: { id: string; name: string; createdAt: string }[];
  };
  recentSignups: { id: string; name: string; industry: string; status: 'DRAFT' | 'LIVE' | 'SUSPENDED'; createdAt: string; plan: 'ACTIVE' | 'TRIALING' | 'CANCELED' | null }[];
}

export const shortDate = (iso: string) => new Date(iso).toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });

/** Platform home: headline numbers, monthly trends, and the businesses that need attention. */
export function PlatformOverview() {
  const t = useDT('platform.ov');
  const ti = useDT('dashboard.industries');
  const tp = useDT('platform');
  const perms = usePlatformPerms();
  const q = useQuery({ queryKey: ['platform', 'overview'], queryFn: () => apiFetch<PlatformOverviewData>('/v1/platform/overview') });

  if (q.isPending) return <Skeleton className="h-96" />;
  if (q.isError) return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  const o = q.data;
  const money = (n: number) => formatMoney(n, o.subscriptions.currency);
  const tiles = [
    { label: t('kpi.businesses'), value: String(o.businesses.total), hint: t('kpi.businessesHint', { n: o.businesses.newLast30Days }), href: '/platform/businesses' },
    { label: t('kpi.live'), value: String(o.tenants.LIVE ?? 0), href: '/platform/businesses?status=LIVE' },
    { label: t('kpi.mrr'), value: money(o.subscriptions.monthlyRevenueMinor), hint: t('kpi.mrrHint') },
    { label: t('kpi.collected'), value: money(o.subscriptions.collectedLast30DaysMinor) },
    { label: t('kpi.paying'), value: String(o.subscriptions.active), href: '/platform/businesses?plan=active' },
    { label: t('kpi.withoutPlan'), value: String(o.subscriptions.withoutPlan), href: '/platform/businesses?plan=none' },
    { label: t('kpi.bookings'), value: String(o.bookingsLast30Days), hint: t('kpi.bookingsHint', { n: o.bookingsLast7Days }) },
  ];
  const lists = [
    { key: 'expiring', icon: Clock, title: t('expiring'), rows: o.attention.expiring.map((x) => ({ id: x.id, name: x.name, meta: t('endsOn', { plan: x.plan, date: shortDate(x.periodEnd) }) })), more: '/platform/businesses?plan=expiring' },
    { key: 'ending', icon: Hourglass, title: t('ending'), rows: o.attention.ending.map((x) => ({ id: x.id, name: x.name, meta: t('endsOn', { plan: x.plan, date: shortDate(x.periodEnd) }) })), more: '/platform/businesses?plan=ending' },
    { key: 'unpaid', icon: AlertTriangle, title: t('unpaid'), rows: o.attention.unpaidDrafts.map((x) => ({ id: x.id, name: x.name, meta: t('since', { date: shortDate(x.createdAt) }) })), more: '/platform/businesses?plan=none' },
  ];

  return (
    <>
      <h1 className="font-display text-3xl font-semibold tracking-tight">{t('title')}</h1>
      <p className="mt-1 text-ink-muted">{t('subtitle')}</p>

      <ul className="mt-6 grid grid-cols-2 gap-3 md:grid-cols-4">
        {tiles.map((s) => {
          const body = (
            <>
              <span className="block text-sm text-ink-muted">{s.label}</span>
              <span className="mt-1 block text-2xl font-semibold tabular">{s.value}</span>
              {s.hint && <span className="block text-xs text-ink-subtle">{s.hint}</span>}
            </>
          );
          return (
            <li key={s.label}>
              {s.href ? (
                <Link href={s.href} className="block h-full rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)] transition-colors hover:border-brand/50 focus-visible:outline-3">
                  {body}
                </Link>
              ) : (
                <div className="h-full rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">{body}</div>
              )}
            </li>
          );
        })}
      </ul>

      <div className="mt-8 grid gap-6 lg:grid-cols-2">
        <MonthlyBars title={t('revenueChart')} data={o.series.map((s) => ({ month: s.month, value: s.revenueMinor, display: money(s.revenueMinor) }))} />
        <MonthlyBars title={t('signupsChart')} data={o.series.map((s) => ({ month: s.month, value: s.signups, display: String(s.signups) }))} />
      </div>

      <section aria-labelledby="ov-attention" className="mt-10">
        <h2 id="ov-attention" className="text-xl font-semibold">
          {t('attention')}
        </h2>
        <div className="mt-4 grid gap-4 lg:grid-cols-3">
          {lists.map((l) => (
            <div key={l.key} className="flex flex-col rounded-2xl border border-line bg-surface p-4 shadow-[var(--shadow-card)]">
              <h3 className="flex items-center gap-2 font-semibold">
                <l.icon size={18} aria-hidden="true" className="text-ink-muted" />
                {l.title}
              </h3>
              {l.rows.length === 0 ? (
                <p className="mt-3 text-sm text-ink-muted">{t('nothing')}</p>
              ) : (
                <ul className="mt-2 flex-1 divide-y divide-line">
                  {l.rows.map((r) => (
                    <li key={r.id}>
                      <Link href={`/platform/businesses/${r.id}`} className="flex min-h-11 flex-col justify-center py-1.5 hover:underline">
                        <span className="font-medium">{r.name}</span>
                        <span className="text-sm text-ink-muted">{r.meta}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              )}
              {l.rows.length > 0 && (
                <Link href={l.more} className="mt-2 inline-flex min-h-11 items-center gap-1 text-sm font-medium text-brand hover:underline">
                  {perms.includes('billing.manage') ? t('remind') : t('viewAll')}
                  <ArrowRight size={14} aria-hidden="true" />
                </Link>
              )}
            </div>
          ))}
        </div>
      </section>

      <section aria-labelledby="ov-recent" className="mt-10">
        <div className="flex items-center justify-between gap-3">
          <h2 id="ov-recent" className="text-xl font-semibold">
            {t('recent')}
          </h2>
          <Link href="/platform/businesses" className="inline-flex min-h-11 items-center gap-1 text-sm font-medium text-brand hover:underline">
            {t('viewAll')}
            <ArrowRight size={14} aria-hidden="true" />
          </Link>
        </div>
        <ul className="mt-3 divide-y divide-line rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
          {o.recentSignups.map((r) => (
            <li key={r.id}>
              <Link href={`/platform/businesses/${r.id}`} className="flex min-h-14 flex-wrap items-center gap-3 px-4 py-2 hover:bg-surface-muted">
                <span className="min-w-0 flex-1">
                  <span className="block font-medium">{r.name}</span>
                  <span className="block text-sm text-ink-muted">
                    {ti(`${r.industry}.name`)} · {shortDate(r.createdAt)}
                  </span>
                </span>
                <Badge tone={r.status === 'LIVE' ? 'success' : r.status === 'SUSPENDED' ? 'danger' : 'warning'} dot>
                  {tp(`statuses.${r.status}`)}
                </Badge>
                <Badge tone={r.plan === 'ACTIVE' ? 'success' : r.plan ? 'neutral' : 'warning'}>{r.plan ? t(`planStatus.${r.plan}`) : t('noPlan')}</Badge>
              </Link>
            </li>
          ))}
        </ul>
      </section>
    </>
  );
}
