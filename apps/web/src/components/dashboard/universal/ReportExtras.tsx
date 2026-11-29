'use client';
import { formatMoney } from '@/lib/format';
import type { ReportResponse } from '@/lib/types';
import type { ServiceReportRow, UniversalReportExtras } from '@/lib/types-admin';
import { Card, CardHeader } from '@/components/ui';
import { StatCard } from '../PageHeader';
import { useDT } from './i18n';

/** Rates arrive as 0–1 fractions (contract) or percentages; show as "12.5%". */
export function pct(rate: number | undefined | null): string {
  if (rate == null || !Number.isFinite(rate)) return '—';
  return `${(rate <= 1 ? rate * 100 : rate).toFixed(1)}%`;
}

export function leadTime(hours: number | null | undefined, t: (k: string, v?: Record<string, number>) => string): string {
  if (hours == null || !Number.isFinite(hours)) return '—';
  if (hours < 48) return t('leadHours', { n: Math.round(hours) });
  return t('leadDays', { n: Math.round(hours / 24) });
}

export function serviceRate(row: ServiceReportRow, key: 'cancellations' | 'noShows'): number | null {
  return row.bookings > 0 && row[key] != null ? (row[key] as number) / row.bookings : null;
}

type Report = ReportResponse & UniversalReportExtras & { totals: ReportResponse['totals'] & UniversalReportExtras };

/** Phase 2 report additions: cancellation / no-show rates, lead time and the by-service table. */
export function ReportExtras({ report }: { report: Report }) {
  const t = useDT('dashboard.reportsExtra');
  const cancellationRate = report.cancellationRate ?? report.totals.cancellationRate ?? (report.totals.bookings ? report.totals.cancellations / report.totals.bookings : undefined);
  const lead = report.avgLeadTimeHours ?? report.totals.avgLeadTimeHours;
  const rows = report.byService ?? report.totals.byService ?? [];
  const hasExtras = report.cancellationRate != null || report.totals.cancellationRate != null || lead != null || rows.length > 0;
  if (!hasExtras) return null;
  return (
    <>
      <div className="mb-6 grid grid-cols-2 gap-3 md:grid-cols-3">
        <StatCard label={t('cancellationRate')} value={pct(cancellationRate)} />
        <StatCard label={t('noShowRate')} value={pct(report.noShowRate ?? report.totals.noShowRate)} />
        <StatCard label={t('leadTime')} value={leadTime(lead, t)} hint={t('leadTimeHint')} />
      </div>
      {rows.length > 0 && (
        <Card className="mb-6">
          <CardHeader title={t('byServiceTitle')} description={t('byServiceBody')} />
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-left text-sm">
              <caption className="sr-only">{t('byServiceTitle')}</caption>
              <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('service')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('bookings')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('quantity')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('cancellationRate')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('noShowRate')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('revenue')}</th>
                </tr>
              </thead>
              <tbody className="tabular">
                {[...rows]
                  .sort((a, b) => b.bookings - a.bookings)
                  .map((r) => (
                    <tr key={r.serviceId ?? 'none'} className="border-b border-line last:border-b-0">
                      <th scope="row" className="px-4 py-2 font-medium">{r.serviceName ?? t('tables')}</th>
                      <td className="px-4 py-2 text-right">{r.bookings}</td>
                      <td className="px-4 py-2 text-right">{r.quantity ?? r.covers ?? '—'}</td>
                      <td className="px-4 py-2 text-right">{pct(serviceRate(r, 'cancellations'))}</td>
                      <td className="px-4 py-2 text-right">{pct(serviceRate(r, 'noShows'))}</td>
                      <td className="px-4 py-2 text-right">{r.revenueMinor != null && r.currency ? formatMoney(r.revenueMinor, r.currency) : '—'}</td>
                    </tr>
                  ))}
              </tbody>
            </table>
          </div>
        </Card>
      )}
    </>
  );
}
