'use client';
import { useState } from 'react';
import { DateTime } from 'luxon';
import { useTranslations } from 'next-intl';
import { BarChart3, Download } from 'lucide-react';
import { downloadAuthed } from '@/lib/api';
import { addDays, todayIn } from '@/lib/format';
import type { ReportResponse } from '@/lib/types';
import { Button, Card, CardBody, CardHeader, EmptyState, ErrorState, Input, Skeleton, useToast } from '@/components/ui';
import { useAdminQuery, useRestaurant } from './hooks';
import { PageHeader, StatCard } from './PageHeader';
import { ReportExtras } from './universal/ReportExtras';
import type { UniversalReportExtras } from '@/lib/types-admin';

export function ReportsView() {
  const t = useTranslations('dashboard.reports');
  const toast = useToast();
  const restaurant = useRestaurant();
  const zone = restaurant.data?.timeZone ?? 'UTC';
  const today = todayIn(zone);
  const [range, setRange] = useState({ from: addDays(today, -29), to: today });
  const [downloading, setDownloading] = useState(false);
  const report = useAdminQuery<ReportResponse>(['reports', 'bookings'], '/v1/admin/reports/bookings', range, { enabled: range.from <= range.to });

  const presets = [
    { label: t('last7'), from: addDays(today, -6) },
    { label: t('last30'), from: addDays(today, -29) },
    { label: t('last90'), from: addDays(today, -89) },
  ];
  const upcoming = { from: today, to: addDays(today, 29) };

  const exportCsv = async () => {
    setDownloading(true);
    try {
      await downloadAuthed('/v1/admin/reports/bookings', { ...range, format: 'csv' }, `bookings-${range.from}-to-${range.to}.csv`);
    } catch {
      toast.show(t('exportFailed'), 'error');
    } finally {
      setDownloading(false);
    }
  };

  const totals = report.data?.totals;
  return (
    <>
      <PageHeader
        title={t('title')}
        description={t('subtitle')}
        actions={
          <Button variant="secondary" onClick={exportCsv} loading={downloading}>
            {!downloading && <Download size={16} aria-hidden="true" />}
            {t('export')}
          </Button>
        }
      />
      <div className="mb-6 flex flex-wrap items-end gap-3">
        <Input label={t('from')} type="date" value={range.from} max={range.to} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
        <Input label={t('to')} type="date" value={range.to} min={range.from} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        <div className="flex flex-wrap gap-1.5" role="group" aria-label={t('presets')}>
          {presets.map((p) => (
            <Button key={p.label} variant={range.from === p.from && range.to === today ? 'subtle' : 'ghost'} onClick={() => setRange({ from: p.from, to: today })} aria-pressed={range.from === p.from && range.to === today}>
              {p.label}
            </Button>
          ))}
          <Button
            variant={range.from === upcoming.from && range.to === upcoming.to ? 'subtle' : 'ghost'}
            aria-pressed={range.from === upcoming.from && range.to === upcoming.to}
            onClick={() => setRange(upcoming)}
          >
            {t('next30')}
          </Button>
        </div>
      </div>

      {report.isPending ? (
        <div className="grid gap-3 md:grid-cols-3 lg:grid-cols-6">
          {Array.from({ length: 6 }, (_, i) => (
            <Skeleton key={i} className="h-20" />
          ))}
        </div>
      ) : report.isError ? (
        <ErrorState error={report.error} onRetry={() => report.refetch()} />
      ) : (
        <>
          <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3 lg:grid-cols-6">
            <StatCard label={t('bookings')} value={totals!.bookings} />
            <StatCard label={t('covers')} value={totals!.covers} tone="brand" />
            <StatCard label={t('online')} value={totals!.online} hint={totals!.bookings ? t('share', { pct: Math.round((totals!.online / totals!.bookings) * 100) }) : undefined} />
            <StatCard label={t('cancellations')} value={totals!.cancellations} />
            <StatCard label={t('noShows')} value={totals!.noShows} />
            <StatCard label={t('noShowRate')} value={`${(totals!.noShowRate * (totals!.noShowRate <= 1 ? 100 : 1)).toFixed(1)}%`} />
          </div>
          <ReportExtras report={report.data as ReportResponse & UniversalReportExtras} />
          <Card>
            <CardHeader title={t('chartTitle')} description={t('chartSubtitle')} />
            <CardBody>
              {report.data.days.length === 0 || report.data.days.every((d) => d.covers === 0 && d.bookings === 0) ? (
                <EmptyState icon={BarChart3} title={t('emptyTitle')} description={t('emptyBody')} />
              ) : (
                <CoversChart days={report.data.days} />
              )}
            </CardBody>
          </Card>
        </>
      )}
    </>
  );
}

function CoversChart({ days }: { days: ReportResponse['days'] }) {
  const t = useTranslations('dashboard.reports');
  const [showTable, setShowTable] = useState(false);
  const max = Math.max(1, ...days.map((d) => d.covers));
  const niceMax = Math.ceil(max / 5) * 5 || 5;
  const H = 220;
  const ticks = [0, niceMax / 2, niceMax];
  const labelEvery = Math.ceil(days.length / 10);

  return (
    <div>
      <div className="flex gap-2">
        <div className="tabular flex flex-col justify-between pb-6 text-right text-xs text-ink-subtle" style={{ height: H + 24 }} aria-hidden="true">
          {[...ticks].reverse().map((v) => (
            <span key={v}>{v}</span>
          ))}
        </div>
        <div className="relative flex-1">
          <div className="absolute inset-x-0 top-0" style={{ height: H }} aria-hidden="true">
            {ticks.map((v) => (
              <div key={v} className="absolute inset-x-0 border-t border-line" style={{ bottom: (v / niceMax) * H }} />
            ))}
          </div>
          <ul className="relative flex items-end gap-[3px]" style={{ height: H }} role="list" aria-label={t('chartTitle')}>
            {days.map((d) => {
              const h = (d.covers / niceMax) * H;
              const label = DateTime.fromISO(d.day).toFormat('LLL d');
              return (
                <li key={d.day} className="group relative flex h-full flex-1 items-end" aria-label={t('barLabel', { day: label, covers: d.covers, bookings: d.bookings })}>
                  <span className="block w-full rounded-t-[4px] bg-brand transition-opacity group-hover:opacity-80" style={{ height: Math.max(d.covers ? 2 : 0, h) }} />
                  <span className="pointer-events-none absolute bottom-full left-1/2 z-10 mb-1 hidden -translate-x-1/2 whitespace-nowrap rounded-md bg-ink px-2 py-1 text-xs text-white group-hover:block">
                    {label}: {d.covers} · {d.bookings}
                  </span>
                </li>
              );
            })}
          </ul>
          <div className="mt-1 flex gap-[3px] text-[11px] text-ink-subtle" aria-hidden="true">
            {days.map((d, i) => (
              <span key={d.day} className="flex-1 truncate text-center">
                {i % labelEvery === 0 ? DateTime.fromISO(d.day).toFormat('d/L') : ''}
              </span>
            ))}
          </div>
        </div>
      </div>
      <Button variant="ghost" size="sm" className="mt-3" onClick={() => setShowTable((s) => !s)} aria-expanded={showTable}>
        {showTable ? t('hideTable') : t('showTable')}
      </Button>
      {showTable && (
        <div className="mt-2 max-h-80 overflow-auto rounded-xl border border-line">
          <table className="w-full text-sm">
            <thead className="sticky top-0 bg-surface-muted text-left text-xs uppercase text-ink-subtle">
              <tr>
                {(['day', 'bookings', 'covers', 'online', 'cancellations', 'noShows'] as const).map((k) => (
                  <th key={k} scope="col" className="px-3 py-2 font-semibold">
                    {t(k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody className="tabular">
              {days.map((d) => (
                <tr key={d.day} className="border-t border-line">
                  <td className="px-3 py-1.5">{d.day}</td>
                  <td className="px-3 py-1.5">{d.bookings}</td>
                  <td className="px-3 py-1.5">{d.covers}</td>
                  <td className="px-3 py-1.5">{d.online}</td>
                  <td className="px-3 py-1.5">{d.cancellations}</td>
                  <td className="px-3 py-1.5">{d.noShows}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}
