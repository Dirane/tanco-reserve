'use client';
import { useState } from 'react';
import { Hourglass, Send, XCircle } from 'lucide-react';
import { WAITLIST_STATUSES, type WaitlistStatus } from '@tanco/shared';
import { formatDateTime, formatLongDate, hhmmLabel } from '@/lib/format';
import type { WaitlistEntry } from '@/lib/types-admin';
import { Badge, Button, Dialog, EmptyState, ErrorState, Skeleton, cn, useToast, type Tone } from '@/components/ui';
import { asItems, useAdminMutation, useAdminQuery, type ListResponse } from '../hooks';
import { PageHeader } from '../PageHeader';
import { useTenant } from './hooks';
import { useDT } from './i18n';

export const WAITLIST_TONE: Record<WaitlistStatus, Tone> = { WAITING: 'info', OFFERED: 'accent', BOOKED: 'success', EXPIRED: 'neutral', CANCELLED: 'danger' };

export function WaitlistView() {
  const t = useDT('dashboard.waitlist');
  const toast = useToast();
  const tenant = useTenant();
  const zone = tenant.data?.timeZone ?? 'UTC';
  const [status, setStatus] = useState<WaitlistStatus>('WAITING');
  const [cancelling, setCancelling] = useState<WaitlistEntry | null>(null);
  const q = useAdminQuery<ListResponse<WaitlistEntry>>(['waitlist', status], '/v1/admin/waitlist', { status }, { refetchInterval: 30_000 });
  const offer = useAdminMutation<WaitlistEntry>((w) => ({ path: `/v1/admin/waitlist/${w.id}/offer`, method: 'POST' }), { invalidate: [['waitlist'], ['bookings']] });
  const cancel = useAdminMutation<WaitlistEntry>((w) => ({ path: `/v1/admin/waitlist/${w.id}/cancel`, method: 'POST' }), { invalidate: [['waitlist']] });
  const items = asItems(q.data).filter((w) => w.status === status);

  return (
    <>
      <PageHeader title={t('title')} description={t('subtitle')} />
      <div role="tablist" aria-label={t('statusLabel')} className="mb-4 flex gap-1 overflow-x-auto rounded-xl bg-surface-muted p-1 sm:w-fit">
        {WAITLIST_STATUSES.map((s) => (
          <button key={s} role="tab" type="button" aria-selected={status === s} onClick={() => setStatus(s)} className={cn('min-h-11 shrink-0 rounded-lg px-4 text-sm font-medium', status === s ? 'bg-surface shadow-sm' : 'text-ink-muted hover:text-ink')}>
            {t(`statuses.${s}`)}
          </button>
        ))}
      </div>
      <div role="tabpanel">
        {q.isPending ? (
          <Skeleton className="h-64" />
        ) : q.isError ? (
          <ErrorState error={q.error} onRetry={() => q.refetch()} />
        ) : items.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-line-strong bg-surface">
            <EmptyState icon={Hourglass} title={t('emptyTitle')} description={t(`empty.${status}`)} />
          </div>
        ) : (
          <ul className="overflow-hidden rounded-2xl border border-line bg-surface shadow-[var(--shadow-card)]">
            {items.map((w, i) => (
              <li key={w.id} className="flex flex-col gap-3 border-b border-line px-5 py-3 last:border-b-0 md:flex-row md:items-center">
                {status === 'WAITING' && (
                  <span className="tabular flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-surface-muted text-sm font-semibold" aria-label={t('position', { n: w.position ?? i + 1 })}>
                    {w.position ?? i + 1}
                  </span>
                )}
                <div className="min-w-0 flex-1">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">
                    {w.name}
                    <Badge tone={WAITLIST_TONE[w.status]}>{t(`statuses.${w.status}`)}</Badge>
                  </p>
                  <p className="text-sm text-ink-muted">
                    {[w.serviceName, w.sessionStartAt ? formatDateTime(w.sessionStartAt, zone) : formatLongDate(w.date), t('party', { count: w.partySize })].filter(Boolean).join(' · ')}
                    {w.preferredFrom && w.preferredTo ? ` · ${hhmmLabel(w.preferredFrom)}–${hhmmLabel(w.preferredTo)}` : ''}
                  </p>
                  <p className="text-sm text-ink-muted">{[w.email, w.phone].filter(Boolean).join(' · ')}</p>
                  {w.note && <p className="text-sm">{w.note}</p>}
                  {w.status === 'OFFERED' && w.offerExpiresAt && <p className="text-sm text-accent">{t('offerExpires', { when: formatDateTime(w.offerExpiresAt, zone) })}</p>}
                </div>
                {(w.status === 'WAITING' || w.status === 'OFFERED') && (
                  <div className="flex flex-wrap gap-2">
                    {w.status === 'WAITING' && (
                      <Button
                        size="sm"
                        className="min-h-11"
                        loading={offer.isPending && offer.variables?.id === w.id}
                        onClick={async () => {
                          try {
                            await offer.mutateAsync(w);
                            toast.show(t('offered', { name: w.name }));
                          } catch (e) {
                            toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                          }
                        }}
                      >
                        <Send size={15} aria-hidden="true" />
                        {t('offer')}
                        <span className="sr-only"> {w.name}</span>
                      </Button>
                    )}
                    <Button variant="ghost" size="sm" className="min-h-11" onClick={() => setCancelling(w)}>
                      <XCircle size={15} aria-hidden="true" />
                      {t('cancel')}
                      <span className="sr-only"> {w.name}</span>
                    </Button>
                  </div>
                )}
              </li>
            ))}
          </ul>
        )}
      </div>
      <p className="mt-3 text-xs text-ink-subtle">{t('help')}</p>
      <Dialog
        open={!!cancelling}
        onClose={() => setCancelling(null)}
        title={t('cancelTitle', { name: cancelling?.name ?? '' })}
        description={t('cancelBody')}
        footer={
          <>
            <Button variant="ghost" onClick={() => setCancelling(null)}>
              {t('keep')}
            </Button>
            <Button
              variant="danger"
              loading={cancel.isPending}
              onClick={async () => {
                if (!cancelling) return;
                try {
                  await cancel.mutateAsync(cancelling);
                  toast.show(t('cancelled'));
                } catch (e) {
                  toast.show(e instanceof Error ? e.message : t('failed'), 'error');
                }
                setCancelling(null);
              }}
            >
              {t('confirmCancel')}
            </Button>
          </>
        }
      />
    </>
  );
}
