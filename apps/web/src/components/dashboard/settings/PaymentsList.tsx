'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { CreditCard } from 'lucide-react';
import { addDays, formatDateTime, formatMoney, todayIn } from '@/lib/format';
import type { PaymentRow } from '@/lib/types';
import { Badge, Card, EmptyState, ErrorState, Input, Skeleton, type Tone } from '@/components/ui';
import { useAdminQuery, useTenantQuery } from '../hooks';

const TONE: Record<string, Tone> = { SUCCEEDED: 'success', PENDING: 'warning', FAILED: 'danger', EXPIRED: 'neutral', REFUNDED: 'info', PARTIALLY_REFUNDED: 'info' };

export function PaymentsList() {
  const t = useTranslations('dashboard.settings.payments');
  const zone = useTenantQuery().data?.timeZone ?? 'UTC';
  const today = todayIn(zone);
  const [range, setRange] = useState({ from: addDays(today, -30), to: addDays(today, 60) });
  const q = useAdminQuery<{ items: PaymentRow[] }>(['payments'], '/v1/admin/payments', range);
  const items = q.data?.items ?? [];
  const collected = items.filter((p) => p.status === 'SUCCEEDED' || p.status.includes('REFUND')).reduce((n, p) => n + p.amountMinor - (p.refundedMinor ?? 0), 0);

  return (
    <>
      <div className="mb-4 flex flex-wrap items-end gap-3">
        <Input label={t('from')} type="date" value={range.from} onChange={(e) => e.target.value && setRange({ ...range, from: e.target.value })} />
        <Input label={t('to')} type="date" value={range.to} onChange={(e) => e.target.value && setRange({ ...range, to: e.target.value })} />
        {items.length > 0 && (
          <p className="pb-3 text-sm text-ink-muted">
            {t('net', { amount: formatMoney(collected, items[0]!.currency) })}
          </p>
        )}
      </div>
      <Card>
        {q.isPending ? (
          <Skeleton className="m-4 h-48" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <EmptyState icon={CreditCard} title={t('emptyTitle')} description={t('emptyBody')} />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[720px] text-left text-sm">
              <caption className="sr-only">{t('caption')}</caption>
              <thead className="border-b border-line bg-surface-muted text-xs uppercase tracking-wide text-ink-subtle">
                <tr>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('created')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('booking')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('provider')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('amount')}</th>
                  <th scope="col" className="px-4 py-2.5 text-right font-semibold">{t('refunded')}</th>
                  <th scope="col" className="px-4 py-2.5 font-semibold">{t('status')}</th>
                </tr>
              </thead>
              <tbody>
                {items.map((p) => (
                  <tr key={p.id} className="border-b border-line last:border-b-0">
                    <td className="whitespace-nowrap px-4 py-2.5 text-ink-muted">{formatDateTime(p.createdAt, zone)}</td>
                    <td className="px-4 py-2.5">
                      <span className="font-medium">{p.guestName}</span> <span className="font-mono text-xs text-ink-subtle">{p.reference}</span>
                    </td>
                    <td className="px-4 py-2.5">
                      {p.provider}
                      {p.provider === 'simulated' && <Badge tone="warning" className="ml-2">{t('sim')}</Badge>}
                    </td>
                    <td className="tabular px-4 py-2.5 text-right">{formatMoney(p.amountMinor, p.currency)}</td>
                    <td className="tabular px-4 py-2.5 text-right text-ink-muted">{p.refundedMinor ? formatMoney(p.refundedMinor, p.currency) : '—'}</td>
                    <td className="px-4 py-2.5">
                      <Badge tone={TONE[p.status] ?? 'neutral'} dot>
                        {p.status}
                      </Badge>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Card>
    </>
  );
}
