'use client';
import { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { CalendarPlus, CalendarSync, Phone, XCircle } from 'lucide-react';
import { apiFetch, buildUrl, isApiError } from '@/lib/api';
import { formatDateTime } from '@/lib/format';
import type { PublicServiceBooking, ServiceModel, UniversalCatalog } from '@/lib/types-public';
import { Alert, Button, ErrorState, LinkButton, PageSpinner, Textarea } from '@/components/ui';
import { useEmbed } from '../BookingShell';
import { useCatalog } from '../hooks';
import { QuoteBreakdown } from './QuoteSummary';
import { ServiceBookingCard, StatusTimeline } from './ServiceBookingCard';
import { ServicePicker } from './ServicePicker';
import { usePublicT } from './lib/i18n';
import type { Selection } from './lib/selection';

type Mode = 'view' | 'reschedule' | 'cancel';
type Message = { tone: 'success' | 'danger' | 'warning'; title: string; body?: string; phone?: string } | null;

const ACTIVE = ['CONFIRMED', 'PENDING_PAYMENT', 'PENDING_APPROVAL'];

/** Manage page for service bookings: details, status timeline, .ics, cancel (cutoff) and per-model reschedule. */
export function ServiceManage({ token, booking, paid }: { token: string; booking: PublicServiceBooking & { model: ServiceModel }; paid: boolean }) {
  const t = usePublicT('svc.manage');
  const queryClient = useQueryClient();
  const { href } = useEmbed();
  const catalog = useCatalog(booking.restaurant.slug);
  const uc = catalog.data as UniversalCatalog | undefined;
  const service = uc?.services?.find((s) => s.id === booking.service?.id);
  const [mode, setMode] = useState<Mode>('view');
  const [message, setMessage] = useState<Message>(null);
  const [busy, setBusy] = useState(false);
  const [reason, setReason] = useState('');
  const [selection, setSelection] = useState<Selection | null>(null);
  const zone = booking.time_zone;
  const phone = booking.restaurant.phone;
  const active = ACTIVE.includes(booking.status);
  const when = formatDateTime(booking.start, zone);

  const update = (b: PublicServiceBooking) => queryClient.setQueryData(['public-booking', token], b);

  const fail = (e: unknown, fallback: string) => {
    if (isApiError(e, 'POLICY_VIOLATION')) setMessage({ tone: 'warning', title: t('policyTitle'), body: e.message, phone: (e.details.phone as string | undefined) ?? phone ?? undefined });
    else if (isApiError(e, 'SLOT_UNAVAILABLE')) {
      setMessage({ tone: 'danger', title: t('takenTitle'), body: t('takenBody') });
      setSelection(null);
      for (const k of ['service-availability', 'service-sessions', 'stay-calendar', 'stay-quote']) queryClient.invalidateQueries({ queryKey: [k] });
    } else setMessage({ tone: 'danger', title: fallback, body: e instanceof Error ? e.message : undefined });
  };

  const reschedule = async () => {
    if (!selection) return;
    setBusy(true);
    setMessage(null);
    try {
      const b = await apiFetch<PublicServiceBooking>(`/v1/public/bookings/${encodeURIComponent(token)}/reschedule`, { method: 'POST', body: selection.rescheduleBody });
      update(b);
      setMode('view');
      setSelection(null);
      setMessage({ tone: 'success', title: t('rescheduled', { when: formatDateTime(b.start, b.time_zone) }) });
    } catch (e) {
      fail(e, t('rescheduleError'));
    } finally {
      setBusy(false);
    }
  };

  const cancel = async () => {
    setBusy(true);
    setMessage(null);
    try {
      const b = await apiFetch<PublicServiceBooking>(`/v1/public/bookings/${encodeURIComponent(token)}/cancel`, { method: 'POST', body: reason.trim() ? { reason: reason.trim() } : {} });
      update(b);
      setMode('view');
      setMessage({ tone: 'success', title: t('cancelled'), body: b.deposit && b.deposit.status !== 'FAILED' ? t('refundNote') : undefined });
    } catch (e) {
      fail(e, t('cancelError'));
    } finally {
      setBusy(false);
    }
  };

  const changeLabel = booking.model === 'NIGHTLY_STAY' ? t('changeDates') : booking.model === 'CAPACITY_SESSION' ? t('changeClass') : t('changeTime');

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
      {paid && booking.status === 'PENDING_APPROVAL' && (
        <Alert tone="info" title={t('paidApprovalTitle')} live>
          {t('paidApprovalBody')}
        </Alert>
      )}
      {paid && booking.status === 'PENDING_PAYMENT' && (
        <Alert tone="info" title={t('paidPendingTitle')} live>
          {t('paidPendingBody')}
        </Alert>
      )}
      {!paid && booking.status === 'PENDING_APPROVAL' && <Alert tone="info" title={t('approvalTitle')}>{t('approvalBody')}</Alert>}
      {booking.status === 'REJECTED' && (
        <Alert tone="danger" title={t('rejectedTitle')}>
          {booking.reject_reason ? t('rejectedReason', { reason: booking.reject_reason }) : t('rejectedBody')}
        </Alert>
      )}
      {message && (
        <Alert tone={message.tone} title={message.title} live>
          {message.body}
          {message.phone && (
            <a href={`tel:${message.phone.replace(/\s/g, '')}`} className="mt-2 inline-flex min-h-11 items-center gap-1.5 font-medium text-accent underline">
              <Phone size={14} aria-hidden="true" />
              {message.phone}
            </a>
          )}
        </Alert>
      )}

      <ServiceBookingCard booking={booking} />
      <StatusTimeline booking={booking} approval={!!service?.requires_approval} />

      {active && booking.cancel_cutoff_at && <p className="text-sm text-ink-muted">{t('cutoff', { when: formatDateTime(booking.cancel_cutoff_at, zone) })}</p>}

      {mode === 'view' && active && (
        <div className="grid gap-3 sm:grid-cols-3">
          <LinkButton href={buildUrl(`/v1/public/bookings/${encodeURIComponent(token)}/ics`)} variant="secondary" external download>
            <CalendarPlus size={18} aria-hidden="true" />
            {t('addToCalendar')}
          </LinkButton>
          <Button variant="secondary" onClick={() => setMode('reschedule')} disabled={!booking.can_reschedule}>
            <CalendarSync size={18} aria-hidden="true" />
            {changeLabel}
          </Button>
          <Button variant="secondary" className="text-danger" onClick={() => setMode('cancel')} disabled={!booking.can_cancel}>
            <XCircle size={18} aria-hidden="true" />
            {t('cancel')}
          </Button>
        </div>
      )}
      {mode === 'view' && active && (!booking.can_cancel || !booking.can_reschedule) && <p className="text-sm text-ink-muted">{phone ? t('pastCutoff', { phone }) : t('closedOnline')}</p>}

      {mode === 'cancel' && (
        <section aria-labelledby="cancel-heading" className="rounded-2xl border border-danger/30 bg-danger-soft/50 p-5">
          <h2 id="cancel-heading" className="text-lg font-semibold">
            {t('cancelConfirmTitle')}
          </h2>
          <p className="mt-1 text-sm text-ink-muted">{t('cancelConfirmBody', { service: booking.service?.name ?? '', when })}</p>
          {booking.deposit?.status === 'SUCCEEDED' && <p className="mt-2 text-sm text-ink">{t('cancelRefund')}</p>}
          <Textarea wrapperClassName="mt-4" label={t('reason')} optional={t('optional')} value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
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
          <div className="mb-4 flex items-center justify-between gap-3">
            <h2 id="reschedule-heading" className="text-lg font-semibold">
              {changeLabel}
            </h2>
            <Button variant="ghost" size="sm" onClick={() => { setMode('view'); setSelection(null); }} disabled={busy}>
              {t('back')}
            </Button>
          </div>
          <p className="mb-5 text-sm text-ink-muted">{t('currently', { when })}</p>
          {catalog.isPending ? (
            <PageSpinner label={t('loading')} />
          ) : catalog.isError ? (
            <ErrorState error={catalog.error} onRetry={() => catalog.refetch()} />
          ) : !service || !uc ? (
            <Alert tone="warning" title={t('serviceGone')} />
          ) : (
            <div className="flex flex-col gap-5">
              <ServicePicker
                catalog={uc}
                service={service}
                selectedKey={selection?.key ?? null}
                onSelection={setSelection}
                mode="reschedule"
                headingLevel={3}
                initial={{
                  date: booking.local_date,
                  quantity: booking.quantity ?? booking.party_size,
                  durationMinutes: Math.round((new Date(booking.end).getTime() - new Date(booking.start).getTime()) / 60_000),
                  checkIn: booking.check_in,
                  checkOut: booking.check_out,
                }}
              />
              <div className="flex flex-col gap-3 rounded-xl bg-surface-muted p-4" aria-live="polite">
                {selection ? (
                  <>
                    <p className="text-sm">{t('newChoice', { when: selection.when })}</p>
                    {selection.quote && booking.model === 'NIGHTLY_STAY' && <QuoteBreakdown quote={selection.quote} compact />}
                    {selection.quote && booking.quote && selection.quote.total_minor !== booking.quote.total_minor && <p className="text-sm text-ink-muted">{t('priceChange')}</p>}
                  </>
                ) : (
                  <p className="text-sm text-ink-muted">{t('pickNew')}</p>
                )}
                <Button variant="accent" onClick={reschedule} disabled={!selection} loading={busy}>
                  {t('confirmChange')}
                </Button>
              </div>
            </div>
          )}
        </section>
      )}

      {!active && (
        <LinkButton href={href(`/${booking.restaurant.slug}`)} variant="accent" size="lg">
          {t('bookAgain')}
        </LinkButton>
      )}
    </div>
  );
}
