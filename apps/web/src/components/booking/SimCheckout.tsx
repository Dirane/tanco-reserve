'use client';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQuery } from '@tanstack/react-query';
import { CreditCard, Lock } from 'lucide-react';
import { apiFetch, isApiError } from '@/lib/api';
import { formatMoney } from '@/lib/format';
import type { SimCheckoutSession } from '@/lib/types';
import { Alert, Button, EmptyState, ErrorState, PageSpinner, SimulatedBadge } from '@/components/ui';

export function SimCheckout({ sessionId }: { sessionId: string }) {
  const t = useTranslations('checkout');
  const [busy, setBusy] = useState<'pay' | 'decline' | null>(null);
  const [error, setError] = useState<string | null>(null);
  const q = useQuery({
    queryKey: ['sim-checkout', sessionId],
    queryFn: ({ signal }) => apiFetch<SimCheckoutSession>(`/v1/dev/sim/checkout/${encodeURIComponent(sessionId)}`, { signal }),
  });

  const act = async (action: 'pay' | 'decline') => {
    setBusy(action);
    setError(null);
    try {
      const res = await apiFetch<{ status: string; redirect_url: string }>(
        `/v1/dev/sim/checkout/${encodeURIComponent(sessionId)}/${action}`,
        { method: 'POST' },
      );
      window.location.assign(res.redirect_url);
    } catch (e) {
      setBusy(null);
      setError(e instanceof Error ? e.message : t('error'));
    }
  };

  return (
    <div className="flex min-h-dvh items-start justify-center bg-[#eef0f4] px-4 py-10 sm:items-center">
      <div className="w-full max-w-md">
        <div className="mb-4 flex justify-center">
          <SimulatedBadge large />
        </div>
        <div className="overflow-hidden rounded-2xl border border-[#dfe3ea] bg-white shadow-[var(--shadow-pop)]">
          {q.isPending ? (
            <PageSpinner label={t('loading')} />
          ) : q.isError ? (
            isApiError(q.error, 'NOT_FOUND') ? (
              <EmptyState title={t('notFound')} description={t('notFoundBody')} />
            ) : (
              <ErrorState error={q.error} onRetry={() => q.refetch()} />
            )
          ) : (
            <>
              <div className="border-b border-[#e8ebf0] bg-[#f8f9fb] px-6 py-5">
                <p className="text-sm text-ink-muted">{q.data.restaurant_name}</p>
                <p className="tabular mt-1 text-4xl font-semibold tracking-tight">{formatMoney(q.data.amount_minor, q.data.currency)}</p>
                <p className="mt-1 text-sm text-ink-muted">{q.data.description}</p>
              </div>
              <div className="flex flex-col gap-4 px-6 py-6">
                <Alert tone="warning">{t('explain')}</Alert>
                <div className="rounded-xl border border-[#dfe3ea] p-4">
                  <p className="mb-2 text-xs font-semibold uppercase tracking-wide text-ink-subtle">{t('card')}</p>
                  <div className="flex items-center gap-3 text-[15px]">
                    <CreditCard size={20} aria-hidden="true" className="text-ink-muted" />
                    <span className="tabular font-mono">4242 4242 4242 4242</span>
                    <span className="ml-auto text-ink-muted">12/34</span>
                  </div>
                </div>
                {['PAID', 'DECLINED', 'EXPIRED', 'COMPLETE', 'COMPLETED'].includes(q.data.status.toUpperCase()) && (
                  <Alert tone="info">{t('alreadyStatus', { status: q.data.status })}</Alert>
                )}
                {error && (
                  <Alert tone="danger" live>
                    {error}
                  </Alert>
                )}
                <Button size="lg" block loading={busy === 'pay'} disabled={!!busy} onClick={() => act('pay')}>
                  <Lock size={16} aria-hidden="true" />
                  {t('pay', { amount: formatMoney(q.data.amount_minor, q.data.currency) })}
                </Button>
                <Button size="lg" variant="secondary" block loading={busy === 'decline'} disabled={!!busy} onClick={() => act('decline')}>
                  {t('decline')}
                </Button>
              </div>
            </>
          )}
        </div>
        <p className="mt-4 text-center text-xs text-ink-muted">{t('footer')}</p>
      </div>
    </div>
  );
}
