'use client';
import { BusinessUnavailable, isBusinessUnavailable } from './BusinessUnavailable';
import { useState } from 'react';
import { useTranslations } from 'next-intl';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, CalendarSync, Phone, XCircle } from 'lucide-react';
import { apiFetch, buildUrl, isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { PublicBooking, Slot } from '@/lib/types';
import { isServiceBooking } from '@/lib/types-public';
import { Alert, Button, EmptyState, ErrorState, LinkButton, PageSpinner, Textarea } from '@/components/ui';
import { BookingSummaryCard } from './Confirmation';
import { useCatalog, usePublicBooking } from './hooks';
import { SlotPicker, type SlotQuery } from './SlotPicker';
import { ServiceManage } from './universal/ServiceManage';

type Mode = 'view' | 'reschedule' | 'cancel';

export function ManageBooking({ token, paid }: { token: string; paid: boolean }) {
  const t = useTranslations('manage');
  const q = usePublicBooking(token, { pollWhilePending: paid });

  if (q.isPending) return <PageSpinner label={t('loading')} />;
  if (q.isError) {
    if (isBusinessUnavailable(q.error)) return <BusinessUnavailable />;
    if (isApiError(q.error, 'NOT_FOUND')) return <EmptyState title={t('notFoundTitle')} description={t('notFoundBody')} />;
    return <ErrorState error={q.error} onRetry={() => q.refetch()} />;
  }
  if (isServiceBooking(q.data)) return <ServiceManage token={token} booking={q.data} paid={paid} />;
  return <Manage token={token} booking={q.data} paid={paid} />;
}

function Manage({ token, booking, paid }: { token: string; booking: PublicBooking; paid: boolean }) {
  const t = useTranslations('manage');
  const queryClient = useQueryClient();
  const catalog = useCatalog(booking.restaurant.slug);
  const [mode, setMode] = useState<Mode>('view');
  const [message, setMessage] = useState<{ tone: 'success' | 'danger' | 'warning'; title: string; body?: string; phone?: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [query, setQuery] = useState<SlotQuery>({ partySize: booking.party_size, date: booking.local_date, areaId: '' });

  const active = booking.status === 'CONFIRMED' || booking.status === 'PENDING_PAYMENT';
  const phone = booking.restaurant.phone;

  const update = (b: PublicBooking) => queryClient.setQueryData(['public-booking', token], b);

  const policyMessage = (e: unknown, fallbackTitle: string) => {
    if (isApiError(e, 'POLICY_VIOLATION')) {
      setMessage({ tone: 'warning', title: t('policyTitle'), body: e.message, phone: (e.details.phone as string | undefined) ?? phone ?? undefined });
    } else if (isApiError(e, 'SLOT_UNAVAILABLE')) {
      setMessage({ tone: 'danger', title: t('takenTitle'), body: t('takenBody') });
      queryClient.invalidateQueries({ queryKey: ['availability'] });
    } else {
      setMessage({ tone: 'danger', title: fallbackTitle, body: e instanceof Error ? e.message : undefined });
    }
  };

  const reschedule = async (slot: Slot) => {
    setBusy(true);
    setMessage(null);
    try {
      const b = await apiFetch<PublicBooking>(`/v1/public/bookings/${encodeURIComponent(token)}/reschedule`, {
        method: 'POST',
        body: { start: slot.start, party_size: query.partySize },
      });
      update(b);
      setMode('view');
      setMessage({ tone: 'success', title: t('rescheduled', { when: formatDateTime(b.start, b.time_zone) }) });
    } catch (e) {
      policyMessage(e, t('rescheduleError'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const b = await apiFetch<PublicBooking>(`/v1/public/bookings/${encodeURIComponent(token)}/cancel`, {
        method: 'POST',
        body: reason.trim() ? { reason: reason.trim() } : {},
      });
      update(b);
      setMode('view');
      setMessage({ tone: 'success', title: t('cancelled'), body: b.deposit && b.deposit.status !== 'FAILED' ? t('refundNote') : undefined });
    } catch (e) {
      policyMessage(e, t('cancelError'));
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="flex flex-col gap-6">
      <div>
        <p className="text-sm font-medium text-accent">{t('eyebrow')}</p>
        <h1 className="font-display text-3xl font-semibold">{t('title')}</h1>
      </div>

      {paid && booking.status === 'CONFIRMED' && (
        <Alert tone="success" title={t('paidTitle')} live>
          {t('paidBody')}
        </Alert>
      )}
      {paid && booking.status === 'PENDING_PAYMENT' && (
        <Alert tone="info" title={t('paidPendingTitle')} live>
          {t('paidPendingBody')}
        </Alert>
      )}
      {message && (
        <Alert tone={message.tone} title={message.title} live>
          {message.body}
          {message.phone && (
            <a href={`tel:${message.phone.replace(/\s/g, '')}`} className="mt-2 inline-flex items-center gap-1.5 font-medium text-accent underline">
              <Phone size={14} aria-hidden="true" />
              {message.phone}
            </a>
          )}
        </Alert>
      )}

      <BookingSummaryCard booking={booking} />

      {active && booking.cancel_cutoff_at && (
        <p className="text-sm text-ink-muted">{t('cutoff', { when: formatDateTime(booking.cancel_cutoff_at, booking.time_zone) })}</p>
      )}

      {mode === 'view' && active && (
        <div className="grid gap-3 sm:grid-cols-3">
          <LinkButton href={buildUrl(`/v1/public/bookings/${encodeURIComponent(token)}/ics`)} variant="secondary" external download>
            <CalendarPlus size={18} aria-hidden="true" />
            {t('addToCalendar')}
          </LinkButton>
          <Button variant="secondary" onClick={() => setMode('reschedule')} disabled={!booking.can_reschedule}>
            <CalendarSync size={18} aria-hidden="true" />
            {t('changeTime')}
          </Button>
          <Button variant="secondary" className="text-danger" onClick={() => setMode('cancel')} disabled={!booking.can_cancel}>
            <XCircle size={18} aria-hidden="true" />
            {t('cancel')}
          </Button>
        </div>
      )}
      {mode === 'view' && active && (!booking.can_cancel || !booking.can_reschedule) && (
        <p className="text-sm text-ink-muted">{phone ? t('pastCutoff', { phone }) : t('closedOnline')}</p>
      )}

      {mode === 'cancel' && (
        <section aria-labelledby="cancel-heading" className="rounded-2xl border border-danger/30 bg-danger-soft/50 p-5">
          <h2 id="cancel-heading" className="text-lg font-semibold">
            {t('cancelConfirmTitle')}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">
            {t('cancelConfirmBody', { when: `${formatDateTime(booking.start, booking.time_zone)}` })}
          </p>
          {booking.deposit?.status === 'SUCCEEDED' && <p className="mt-2 text-sm text-ink">{t('cancelRefund')}</p>}
          <Textarea
            wrapperClassName="mt-4"
            label={t('reason')}
            optional={t('optional')}
            value={reason}
            maxLength={300}
            onChange={(e) => setReason(e.target.value)}
          />
          <div className="mt-4 flex flex-wrap gap-2">
            <Button variant="danger" loading={busy} onClick={cancel}>
              {t('cancelConfirm')}
            </Button>
            <Button variant="ghost" onClick={() => setMode('view')} disabled={busy}>
              {t('keep')}
            </Button>
          </div>
        </section>
      )}

      {mode === 'reschedule' && (
        <section aria-labelledby="reschedule-heading" className="rounded-2xl border border-line bg-surface p-5 shadow-[var(--shadow-card)]">
          <div className="mb-5 flex items-center justify-between gap-3">
            <h2 id="reschedule-heading" className="text-lg font-semibold">
              {t('rescheduleTitle')}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => setMode('view')} disabled={busy}>
              {t('back')}
            </Button>
          </div>
          <p className="mb-5 text-sm text-ink-muted">
            {t('currently', { when: `${formatDateTime(booking.start, booking.time_zone)}` })}
          </p>
          {catalog.isPending ? (
            <PageSpinner label={t('loading')} />
          ) : catalog.isError ? (
            <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
          ) : (
            <SlotPicker catalog={catalog.data} value={query} onChange={setQuery} onSelect={reschedule} selectedStart={booking.start} busyStart={busy ? 'busy' : null} showArea={false} headingLevel={3} />
          )}
        </section>
      )}

      {!active && (
        <LinkButton href={`/${booking.restaurant.slug}`} variant="accent" size="lg">
          {t('bookAgain')}
        </LinkButton>
      )}
    </div>
  );
}
